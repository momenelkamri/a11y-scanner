#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { parseArgs } from "node:util";
import { isCliEntry } from "./cli-entry.js";
import { normalizePageUrl, pageKey } from "./crawler.js";
import { templateTarget } from "./issues.js";
import { REPORT_TEXTS } from "./report-texts.js";
import { ruleText } from "./rule-texts.js";
import { isFlowState, parseSiteScan, type Issue, type PageRun, type SiteScan } from "./scan-model.js";
import { InvalidInputError } from "./schema-errors.js";

const USAGE = "Gebruik: npm run compare -- <oud.json> <nieuw.json>";
const LISTED_PAGES = 4;

type Occurrence = Issue["occurrences"][number];

/** Why a place cannot tell whether a problem is still there. */
export type UncheckedReason = "missing" | "unreliable" | "other-page" | "cookie-banner" | "keyboard";

export interface OpenIssue {
  issue: Issue;
  /** The earlier outcome, when a failure became a doubt or the other way around. */
  previousOutcome?: Issue["outcome"];
  /** Earlier places that were scanned again and no longer have the problem. */
  resolvedPlaces: number;
  uncheckedPlaces: number;
}

export interface UncheckedIssue {
  issue: Issue;
  reasons: UncheckedReason[];
  /** Earlier places that were scanned again and no longer have the problem. */
  resolvedPlaces: number;
  totalPlaces: number;
}

export interface Comparison {
  resolved: Issue[];
  open: OpenIssue[];
  unchecked: UncheckedIssue[];
  added: Issue[];
  /** Found only in places that the earlier scan did not cover, so perhaps not new. */
  firstChecked: Issue[];
}

function addressKey(address: string): string {
  return pageKey(normalizePageUrl(address) ?? new URL(address));
}

/**
 * One page, viewport and state. A flow step is recognised by its own id alone,
 * because checkout addresses often contain a code that differs every time.
 */
function placeKey(pageUrl: string, viewportId: string, stateId: string): string {
  return [isFlowState(stateId) ? "" : addressKey(pageUrl), viewportId, stateId].join("\n");
}

function occurrenceKey({ pageUrl, viewportId, stateId }: Occurrence): string {
  return placeKey(pageUrl, viewportId, stateId);
}

function placesOf(issue: Issue): Map<string, Occurrence> {
  return new Map(issue.occurrences.map((occurrence) => [occurrenceKey(occurrence), occurrence]));
}

function runsByPlace(scan: SiteScan): Map<string, PageRun> {
  return new Map(scan.pages.flatMap(({ url, runs }) =>
    runs.map((run): [string, PageRun] => [placeKey(url, run.viewport.id, run.state.id), run])));
}

/** The same problem on the same element, whether established or in doubt. */
export function problemKey({ ruleId, occurrences }: Issue): string {
  return `${ruleId}\n${templateTarget(occurrences[0].node.target)}`;
}

/**
 * Why `run` cannot show whether the issue is there; undefined when it can.
 * `reference` is the run in the other scan in which the issue was found.
 */
function uncheckedReason(issue: Issue, place: string, run: PageRun | undefined, reference: PageRun | undefined): UncheckedReason | undefined {
  if (run === undefined) {
    return "missing";
  }
  if (run.status === "unreliable") {
    return "unreliable";
  }
  // A product that is gone often redirects to the home page: scanned, but not the same page.
  const isFlow = place.startsWith("\n");
  if (!isFlow && run.finalUrl !== null && typeof reference?.finalUrl === "string" &&
    addressKey(run.finalUrl) !== addressKey(reference.finalUrl)) {
    return "other-page";
  }
  if (run.cookieBanner === "not-accepted" && reference?.cookieBanner !== "not-accepted") {
    return "cookie-banner";
  }
  if (issue.source === "keyboard") {
    const element = templateTarget(issue.occurrences[0].node.target);
    // Only a walk to the end of the page, or past this element, says something.
    const isReached = run.keyboard !== undefined &&
      (run.keyboard.ending === "end" || run.keyboard.stops.some(({ target }) => templateTarget(target) === element));
    return isReached ? undefined : "keyboard";
  }
  return undefined;
}

/** Compares two scans of the same site. Nothing counts as resolved without proof. */
export function compareScans(before: SiteScan, after: SiteScan): Comparison {
  const host = ({ startUrl }: SiteScan): string => new URL(startUrl).hostname.toLowerCase().replace(/^www\./, "");
  if (host(before) !== host(after)) {
    throw new InvalidInputError(`Deze scans zijn van verschillende sites: ${host(before)} en ${host(after)}.`);
  }
  if (Date.parse(before.startedAt) > Date.parse(after.startedAt)) {
    throw new InvalidInputError("De eerste scan is nieuwer dan de tweede. Geef eerst de oude en dan de nieuwe scan op.");
  }

  const [runsBefore, runsAfter] = [runsByPlace(before), runsByPlace(after)];
  const idsBefore = new Set(before.issues.map(({ id }) => id));
  const byId = new Map(after.issues.map((issue) => [issue.id, issue]));
  const byProblem = new Map(after.issues.map((issue) => [problemKey(issue), issue]));
  const result: Comparison = { resolved: [], open: [], unchecked: [], added: [], firstChecked: [] };
  /** New ids that continue an earlier issue with another outcome. */
  const continued = new Set<string>();

  for (const issue of before.issues) {
    const current = byId.get(issue.id) ?? byProblem.get(problemKey(issue));
    const remaining = current === undefined ? new Map<string, Occurrence>() : placesOf(current);
    const places = [...placesOf(issue).keys()];
    const reasons = places.filter((place) => !remaining.has(place)).flatMap((place) =>
      uncheckedReason(issue, place, runsAfter.get(place), runsBefore.get(place)) ?? []);
    const stillThere = places.filter((place) => remaining.has(place)).length;
    const resolvedPlaces = places.length - stillThere - reasons.length;

    if (current !== undefined) {
      continued.add(current.id);
      result.open.push({
        issue: current,
        ...(current.outcome === issue.outcome ? {} : { previousOutcome: issue.outcome }),
        resolvedPlaces,
        uncheckedPlaces: reasons.length,
      });
    } else if (reasons.length === 0) {
      result.resolved.push(issue);
    } else {
      result.unchecked.push({ issue, reasons: [...new Set(reasons)], resolvedPlaces, totalPlaces: places.length });
    }
  }

  for (const issue of after.issues) {
    if (idsBefore.has(issue.id) || continued.has(issue.id)) {
      continue;
    }
    const wasChecked = [...placesOf(issue).keys()].some((place) =>
      uncheckedReason(issue, place, runsBefore.get(place), runsAfter.get(place)) === undefined);
    (wasChecked ? result.added : result.firstChecked).push(issue);
  }
  return result;
}

const REASONS: Record<UncheckedReason, string> = {
  missing: "niet in de nieuwe scan",
  unreliable: "niet betrouwbaar gescand",
  "other-page": "het adres opende een andere pagina",
  "cookie-banner": "de cookiebanner bleef staan",
  keyboard: "de toetsenbordcheck kwam niet zo ver",
};

/** Scan files hold text from websites, which must not control the terminal. */
function printable(text: string): string {
  return text.replace(/[\p{Cc}\p{Cf}]+/gu, " ");
}

function kindOf({ norm, outcome }: Pick<Issue, "norm" | "outcome">): string {
  const doubt = outcome === "review" ? "twijfelgeval" : "";
  if (norm === "wcag21") {
    return doubt || "WCAG 2.1-fout";
  }
  return [norm === "wcag22" ? "vooruitblik WCAG 2.2" : "best practice", doubt].filter(Boolean).join(", ");
}

function describeIssue(issue: Issue, notes: string[] = []): string {
  const t = REPORT_TEXTS.nl;
  const pages = [...new Set(issue.occurrences.map(({ pageUrl }) => {
    const { pathname, search } = new URL(pageUrl);
    return pathname + search;
  }))];
  const rest = pages.length - LISTED_PAGES;
  return [
    `- ${ruleText(issue.ruleId, "nl")?.title ?? issue.ruleId} [${kindOf(issue)}, ernst: ${t.impact[issue.impact ?? "unknown"].toLowerCase()}]`,
    `  ${issue.occurrences[0].node.target.flat().join(" ")}`,
    `  Op ${pages.slice(0, LISTED_PAGES).join(", ")}${rest > 0 ? ` en nog ${rest}` : ""} (${issue.id})`,
    ...notes.map((note) => `  ${note}`),
  ].map(printable).join("\n");
}

function places(count: number): string {
  return count === 1 ? "1 plek" : `${count} plekken`;
}

function openNotes({ issue, previousOutcome, resolvedPlaces, uncheckedPlaces }: OpenIssue): string[] {
  const parts = [
    ...(resolvedPlaces > 0 ? [`weg op ${places(resolvedPlaces)}`] : []),
    ...(uncheckedPlaces > 0 ? [`niet opnieuw gecontroleerd op ${places(uncheckedPlaces)}`] : []),
  ];
  return [
    ...(previousOutcome === undefined
      ? []
      : [`Was ${kindOf({ norm: issue.norm, outcome: previousOutcome })}, nu ${kindOf(issue)}.`]),
    ...(parts.length > 0 ? [`Op de eerdere plekken: ${parts.join(", ")}.`] : []),
  ];
}

export function describeComparison(before: SiteScan, after: SiteScan, comparison: Comparison): string {
  const { resolved, open, unchecked, added, firstChecked } = comparison;
  const failures = (issues: Issue[]): number =>
    issues.filter(({ norm, outcome }) => norm === "wcag21" && outcome === "fail").length;
  const sections: { title: string; issues: Issue[]; lines: string[]; explanation?: string }[] = [
    { title: "Opgelost", issues: resolved, lines: resolved.map((issue) => describeIssue(issue)) },
    { title: "Nieuw", issues: added, lines: added.map((issue) => describeIssue(issue)) },
    { title: "Nog open", issues: open.map(({ issue }) => issue), lines: open.map((entry) => describeIssue(entry.issue, openNotes(entry))) },
    {
      title: "Niet opnieuw gecontroleerd",
      issues: unchecked.map(({ issue }) => issue),
      explanation: "Deze problemen zijn niet teruggevonden, maar niet elke plek is opnieuw met succes gescand.",
      lines: unchecked.map(({ issue, reasons, resolvedPlaces, totalPlaces }) => describeIssue(issue, [
        `Reden: ${reasons.map((reason) => REASONS[reason]).join("; ")}. Weg op ${resolvedPlaces} van ${places(totalPlaces)}.`,
      ])),
    },
    {
      title: "Voor het eerst gecontroleerd",
      issues: firstChecked,
      explanation: "Gevonden op plekken die de oude scan niet had bekeken. Deze problemen hoeven dus niet nieuw te zijn.",
      lines: firstChecked.map((issue) => describeIssue(issue)),
    },
  ];
  const notes = [
    ...(before.tool.axeVersion === after.tool.axeVersion
      ? []
      : [`Let op: de scans gebruikten verschillende versies van axe-core (${before.tool.axeVersion} en ${after.tool.axeVersion}). Verschillen kunnen daardoor komen.`]),
  ];
  const width = Math.max(...sections.map(({ title }) => title.length)) + 1;
  return [
    printable(`Vergelijking van ${new URL(after.startUrl).host}: ${before.startedAt.slice(0, 10)} en ${after.startedAt.slice(0, 10)}`),
    "",
    ...sections.map(({ title, issues }) =>
      `${`${title}:`.padEnd(width)} ${String(issues.length).padStart(3)}  (WCAG 2.1-fouten: ${failures(issues)})`),
    "",
    "Een plek is een pagina op één schermformaat, in één toestand.",
    ...notes.map(printable),
    ...sections.filter(({ lines }) => lines.length > 0).flatMap(({ title, lines, explanation }) =>
      ["", `${title} (${lines.length})`, ...(explanation === undefined ? [] : [explanation]), ...lines]),
  ].join("\n");
}

async function readScan(path: string): Promise<SiteScan> {
  let content: string;
  try {
    content = await readFile(path, "utf8");
  } catch (error) {
    throw new InvalidInputError(`Scanbestand ${path} kan niet worden gelezen (${(error as NodeJS.ErrnoException).code ?? "onbekende fout"}).`);
  }
  return parseSiteScan(content, `Scanbestand ${path}`);
}

export async function main(args: string[]): Promise<void> {
  let parsed;
  try {
    parsed = parseArgs({ args, allowPositionals: true, options: { help: { type: "boolean", default: false } } });
  } catch (error) {
    throw new InvalidInputError(`${(error as Error).message}\n\n${USAGE}`);
  }
  const { values, positionals } = parsed;
  if (values.help) {
    console.log(USAGE);
    return;
  }
  if (positionals.length !== 2) {
    throw new InvalidInputError(`Geef precies twee scanbestanden op: eerst de oude scan, dan de nieuwe.\n\n${USAGE}`);
  }
  const [before, after] = [await readScan(positionals[0]), await readScan(positionals[1])];
  console.log(describeComparison(before, after, compareScans(before, after)));
}

if (isCliEntry(import.meta.url, process.argv[1])) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(`Vergelijken mislukt (${basename(process.argv[1])}): ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
