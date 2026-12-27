import { createHash } from "node:crypto";
import type { Finding, FindingNode, Impact, Issue, ScannedPage } from "./scan-model.js";

/** Attribute values that say what kind of element it is, rather than which one. */
const KEPT_ATTRIBUTE_VALUES = new Set(["type", "role"]);

/**
 * Turns a selector for one element into a selector for its template, so the
 * same element on other pages, or the third card of a list instead of the
 * first, gets the same fingerprint: positions, numbers in names and attribute
 * values such as alt texts are left out.
 */
export function templateSelector(selector: string): string {
  return selector
    .replace(/:nth-(?:last-)?(?:child|of-type)\([^)]*\)/g, "")
    .replace(/\[([\w:-]+)\s*([~|^$*]?=)\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^\]]*)\]/g,
      (match, name: string) => KEPT_ATTRIBUTE_VALUES.has(name.toLowerCase()) ? match : `[${name}]`)
    // "#product-123" and ".css-1a2b3c" become "#product-*" and ".css-*".
    .replace(/([#.])((?:\\.|[\w-])+)/g, (_match, sign: string, name: string) =>
      sign + name.split(/([-_])/).map((part) => /\d/.test(part) ? "*" : part).join(""))
    .replace(/\s+/g, " ")
    .trim();
}

/** The template of an element, also inside frames and shadow roots. */
export function templateTarget(target: FindingNode["target"]): string {
  return target
    .map((entry) => (Array.isArray(entry) ? entry : [entry]).map(templateSelector).join(" >>> "))
    .join(" >>> frame >>> ");
}

/**
 * A fingerprint that stays the same across pages, viewports, states and
 * later scans, as long as the rule, the outcome and the template of the
 * element stay the same. Readable at the front, unique at the back.
 */
export function issueId(finding: Pick<Finding, "ruleId" | "outcome">, node: Pick<FindingNode, "target">): string {
  const hash = createHash("sha256")
    .update([finding.ruleId, finding.outcome, templateTarget(node.target)].join("\n"))
    .digest("hex")
    .slice(0, 10);
  return `${finding.ruleId}-${hash}`;
}

const IMPACT_ORDER: Impact[] = ["critical", "serious", "moderate", "minor"];
const NORM_ORDER: Issue["norm"][] = ["wcag21", "wcag22", "best-practice"];

function impactRank(impact: Impact | null): number {
  return impact === null ? IMPACT_ORDER.length : IMPACT_ORDER.indexOf(impact);
}

/**
 * Combines every finding of every successful run into issues: one per rule,
 * outcome and template element, with each place it was found. Screenshots
 * are looked up by issue id.
 */
export function buildIssues(pages: ScannedPage[], screenshots: ReadonlyMap<string, string> = new Map()): Issue[] {
  const issues = new Map<string, Issue>();
  for (const page of pages) {
    for (const run of page.runs) {
      if (run.status !== "ok") {
        continue;
      }
      for (const finding of run.findings) {
        for (const node of finding.nodes) {
          const id = issueId(finding, node);
          let issue = issues.get(id);
          if (issue === undefined) {
            issue = {
              id,
              ruleId: finding.ruleId,
              source: finding.source,
              norm: finding.norm,
              outcome: finding.outcome,
              impact: finding.impact,
              criteria: finding.criteria,
              occurrences: [],
              screenshot: screenshots.get(id) ?? null,
            };
            issues.set(id, issue);
          }
          if (impactRank(finding.impact) < impactRank(issue.impact)) {
            issue.impact = finding.impact;
          }
          issue.occurrences.push({ pageUrl: page.url, viewportId: run.viewport.id, stateId: run.state.id, node });
        }
      }
    }
  }

  const pageCount = (issue: Issue): number => new Set(issue.occurrences.map(({ pageUrl }) => pageUrl)).size;
  return [...issues.values()].sort((a, b) =>
    NORM_ORDER.indexOf(a.norm) - NORM_ORDER.indexOf(b.norm) ||
    Number(a.outcome === "review") - Number(b.outcome === "review") ||
    impactRank(a.impact) - impactRank(b.impact) ||
    pageCount(b) - pageCount(a) ||
    a.id.localeCompare(b.id));
}
