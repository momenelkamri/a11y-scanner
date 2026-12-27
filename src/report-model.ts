import type { ManualCheck } from "./manual-check.js";
import { failureText, ruleText, type CodeExample, type Effort, type Language, type RuleText } from "./rule-texts.js";
import type { Finding, Impact, Issue, PageRun, SiteScan, WcagCriterion } from "./scan-model.js";

/** All issues of one rule: one explanation, with every element it applies to. */
export interface RuleGroup {
  ruleId: string;
  outcome: Issue["outcome"];
  text: RuleText;
  effort: Effort | null;
  example?: CodeExample;
  /** The rule has no text of its own, so the report shows a general one. */
  isFallback: boolean;
  impact: Impact | null;
  criteria: WcagCriterion[];
  helpUrl: string | undefined;
  issues: Issue[];
  pageUrls: string[];
}

/** When to repair a kind of problem. */
export type Phase = "now" | "next" | "later";

export interface UnreliableRun {
  pageUrl: string;
  run: Extract<PageRun, { status: "unreliable" }>;
}

export interface ReportModel {
  scan: SiteScan;
  language: Language;
  /** Established WCAG 2.1 failures; the only findings in the counts of the conclusion. */
  failures: RuleGroup[];
  reviews: RuleGroup[];
  bestPractices: RuleGroup[];
  wcag22: RuleGroup[];
  /** Pages with at least one successful run. */
  scannedPages: number;
  unreliableRuns: UnreliableRun[];
  missingTexts: string[];
  /** Issues left out because the reviewer found they are not a problem. */
  dismissed: number;
  /** What the reviewer wrote about an issue, by issue id. */
  notes: ReadonlyMap<string, string>;
}

export const IMPACTS: Impact[] = ["critical", "serious", "moderate", "minor"];
const EFFORTS: Effort[] = ["small", "medium", "large"];

const FALLBACK: Record<Language, (help: string) => RuleText> = {
  nl: (help) => ({
    title: `Technisch aandachtspunt: ${help}`,
    explanation: "Een automatische regel vond hier een mogelijke drempel voor mensen die hulpsoftware gebruiken. Voor deze regel is nog geen uitleg in gewone taal beschikbaar.",
    fix: "Bekijk de technische uitleg via de link hieronder en laat een ontwikkelaar dit beoordelen.",
  }),
  en: (help) => ({
    title: `Technical point of attention: ${help}`,
    explanation: "An automated rule found a possible barrier for people who use assistive technology. No plain explanation is available for this rule yet.",
    fix: "See the technical explanation through the link below and have a developer assess it.",
  }),
};

const POSSIBLE: Record<Language, (title: string) => string> = {
  nl: (title) => `Mogelijk: ${lowerFirst(title)}`,
  en: (title) => `Possible: ${lowerFirst(title)}`,
};

function lowerFirst(title: string): string {
  // Leave abbreviations such as "SVG" alone.
  return /^[A-Z][a-z]/.test(title) ? title[0].toLowerCase() + title.slice(1) : title;
}

function impactRank(impact: Impact | null): number {
  return impact === null ? IMPACTS.length : IMPACTS.indexOf(impact);
}

function effortRank(effort: Effort | null): number {
  return effort === null ? EFFORTS.length : EFFORTS.indexOf(effort);
}

/** Most serious first, then most widespread, then easiest to repair. */
function byPriority(a: RuleGroup, b: RuleGroup): number {
  return impactRank(a.impact) - impactRank(b.impact) ||
    b.pageUrls.length - a.pageUrls.length ||
    effortRank(a.effort) - effortRank(b.effort) ||
    a.ruleId.localeCompare(b.ruleId);
}

function groupIssues(issues: Issue[], findings: ReadonlyMap<string, Finding>, language: Language): RuleGroup[] {
  const groups = new Map<string, Issue[]>();
  for (const issue of issues) {
    const key = `${issue.ruleId}\n${issue.outcome}`;
    groups.set(key, [...(groups.get(key) ?? []), issue]);
  }
  return [...groups.values()].map((members): RuleGroup => {
    const [first] = members;
    const finding = findings.get(first.ruleId);
    const known = ruleText(first.ruleId, language);
    const text = first.outcome === "fail" ? failureText(first.ruleId, language) : known;
    const { title, explanation, fix } = text ?? FALLBACK[language](finding?.help ?? first.ruleId);
    // A rule that could not decide must not read as an established failure.
    const isDoubt = first.outcome === "review" && first.source === "axe";
    const helpUrl = finding?.helpUrl;
    return {
      ruleId: first.ruleId,
      outcome: first.outcome,
      text: { title: isDoubt ? POSSIBLE[language](title) : title, explanation, fix },
      effort: known?.effort ?? null,
      example: known?.example,
      isFallback: known === undefined,
      impact: members.map(({ impact }) => impact).sort((a, b) => impactRank(a) - impactRank(b))[0],
      criteria: first.criteria,
      // The scan file may come from elsewhere: never link to another scheme.
      helpUrl: helpUrl !== undefined && /^https:\/\//.test(helpUrl) ? helpUrl : undefined,
      issues: members,
      pageUrls: [...new Set(members.flatMap(({ occurrences }) => occurrences.map(({ pageUrl }) => pageUrl)))],
    };
  }).sort(byPriority);
}

/** Kinds of problems per impact. An unknown impact is only listed if it occurs. */
export function countByImpact(failures: RuleGroup[]): { impact: Impact | null; count: number }[] {
  return [...IMPACTS, null]
    .map((impact) => ({ impact, count: failures.filter((group) => group.impact === impact).length }))
    .filter(({ impact, count }) => impact !== null || count > 0);
}

/** Critical problems come first, together with serious ones that take little work. */
export function planRepairs(failures: RuleGroup[]): Record<Phase, RuleGroup[]> {
  const phaseOf = ({ impact, effort }: RuleGroup): Phase =>
    impact === "critical" || (impact === "serious" && effort === "small") ? "now" : impact === "serious" ? "next" : "later";
  const select = (phase: Phase): RuleGroup[] => failures.filter((group) => phaseOf(group) === phase);
  return { now: select("now"), next: select("next"), later: select("later") };
}

/**
 * Applies the judgement of the reviewer: a dismissed issue disappears, and a
 * confirmed one is no longer in doubt.
 */
export function applyVerdicts(issues: Issue[], verdicts: ManualCheck["findings"]): Issue[] {
  const byId = new Map(verdicts.map(({ id, verdict }) => [id, verdict]));
  return issues.flatMap((issue) => {
    const verdict = byId.get(issue.id);
    return verdict === "dismissed" ? [] : [verdict === "confirmed" ? { ...issue, outcome: "fail" as const } : issue];
  });
}

export function buildReportModel(
  scan: SiteScan,
  language: Language,
  verdicts: ManualCheck["findings"] = [],
): ReportModel {
  const issues = applyVerdicts(scan.issues, verdicts);
  const findings = new Map<string, Finding>();
  const unreliableRuns: UnreliableRun[] = [];
  for (const page of scan.pages) {
    for (const run of page.runs) {
      if (run.status === "unreliable") {
        unreliableRuns.push({ pageUrl: page.url, run });
        continue;
      }
      for (const finding of run.findings) {
        findings.set(finding.ruleId, finding);
      }
    }
  }
  const select = (test: (issue: Issue) => boolean): RuleGroup[] =>
    groupIssues(issues.filter(test), findings, language);
  const failures = select(({ norm, outcome }) => norm === "wcag21" && outcome === "fail");
  const reviews = select(({ norm, outcome }) => norm === "wcag21" && outcome === "review");
  const bestPractices = select(({ norm }) => norm === "best-practice");
  const wcag22 = select(({ norm }) => norm === "wcag22");
  const scannedPages = scan.pages.filter(({ runs }) => runs.some(({ status }) => status === "ok")).length;
  return {
    scan,
    language,
    failures,
    reviews,
    bestPractices,
    wcag22,
    scannedPages,
    unreliableRuns,
    missingTexts: [...new Set([...failures, ...reviews, ...bestPractices, ...wcag22]
      .filter(({ isFallback }) => isFallback)
      .map(({ ruleId }) => ruleId))].sort(),
    dismissed: scan.issues.length - issues.length,
    notes: new Map(verdicts.filter(({ notes }) => notes !== "").map(({ id, notes }) => [id, notes])),
  };
}

/** Reads the measured colours from axe's English message, if they are there. */
export function readContrast(
  summary: string,
): { ratio: string; expected: string; foreground: string; background: string } | undefined {
  const match = /contrast of ([\d.]+) \(foreground color: (#[0-9a-f]{3,8}), background color: (#[0-9a-f]{3,8}),[\s\S]*?Expected contrast ratio of ([\d.]+):1/i
    .exec(summary);
  return match === null
    ? undefined
    : { ratio: match[1], foreground: match[2], background: match[3], expected: match[4] };
}

export type ContrastObstacle = "gradient" | "image" | "overlap";

/** Why axe could not measure the contrast, for the most common reasons. */
export function readContrastObstacle(summary: string): ContrastObstacle | undefined {
  return /background gradient/i.test(summary)
    ? "gradient"
    : /background image/i.test(summary)
      ? "image"
      : /overlap|obscured/i.test(summary) ? "overlap" : undefined;
}
