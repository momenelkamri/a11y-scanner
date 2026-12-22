import AxeBuilder from "@axe-core/playwright";
import type { AxeResults, Result } from "axe-core";
import type { Page } from "playwright";
import type { Finding, Norm, Outcome, WcagCriterion } from "./scan-model.js";

const WCAG_21_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];
const WCAG_22_TAGS = ["wcag22a", "wcag22aa"];
const BEST_PRACTICE_TAG = "best-practice";

export interface AxeFindings {
  findings: Finding[];
  passedRuleIds: string[];
}

export async function runAxe(page: Page): Promise<AxeFindings> {
  const results = await new AxeBuilder({ page })
    .options({
      runOnly: { type: "tag", values: [...WCAG_21_TAGS, ...WCAG_22_TAGS, BEST_PRACTICE_TAG] },
      // The only WCAG 2.2 rule in axe is switched off by default.
      rules: { "target-size": { enabled: true } },
      resultTypes: ["violations", "incomplete"],
    })
    .analyze();
  return classifyAxeResults(results);
}

export function classifyAxeResults(
  results: Pick<AxeResults, "violations" | "incomplete" | "passes">,
): AxeFindings {
  return {
    findings: [
      ...results.violations.map((result) => toFinding(result, "fail")),
      ...results.incomplete.map((result) => toFinding(result, "review")),
    ],
    passedRuleIds: results.passes.map(({ id }) => id).sort(),
  };
}

function toFinding(result: Result, outcome: Outcome): Finding {
  return {
    ruleId: result.id,
    source: "axe",
    norm: normFor(result.tags),
    outcome,
    impact: result.impact ?? null,
    criteria: criteriaFromTags(result.tags),
    tags: result.tags,
    help: result.help,
    description: result.description,
    helpUrl: result.helpUrl,
    nodes: result.nodes.map(({ target, html, failureSummary }) => ({
      target: target as Finding["nodes"][number]["target"],
      html,
      summary: failureSummary ?? "",
    })),
  };
}

function normFor(tags: string[]): Norm {
  if (tags.includes(BEST_PRACTICE_TAG)) {
    return "best-practice";
  }
  if (tags.some((tag) => WCAG_21_TAGS.includes(tag))) {
    return "wcag21";
  }
  if (tags.some((tag) => WCAG_22_TAGS.includes(tag))) {
    return "wcag22";
  }
  // Never let an unknown rule count as a WCAG failure.
  return "best-practice";
}

/** Reads criteria such as 1.4.3 (AA) from the tags "wcag143" and "wcag2aa". */
export function criteriaFromTags(tags: string[]): WcagCriterion[] {
  const levelTag = tags.find((tag) => WCAG_21_TAGS.includes(tag) || WCAG_22_TAGS.includes(tag));
  if (levelTag === undefined) {
    return [];
  }
  const level = levelTag.endsWith("aa") ? "AA" : "A";
  return tags.flatMap((tag) => {
    const match = /^wcag(\d)(\d)(\d{1,2})$/.exec(tag);
    return match === null ? [] : [{ id: `${match[1]}.${match[2]}.${match[3]}`, level }];
  });
}
