import { compareScans, problemKey } from "./compare.js";
import type { ManualCheck } from "./manual-check.js";
import { applyVerdicts } from "./report-model.js";
import type { Issue, SiteScan } from "./scan-model.js";

export interface ReviewedScan {
  scan: SiteScan;
  verdicts: ManualCheck["findings"];
}

/** What changed for the client: only established WCAG 2.1 failures. */
export interface FailureComparison {
  /** Start of the earlier scan. */
  previousDate: string;
  /** Whether both scans used the same version of axe. */
  sameRules: boolean;
  resolved: Issue[];
  open: Issue[];
  added: Issue[];
  /** Found only in places that the earlier scan did not cover. */
  firstChecked: Issue[];
  /** Found before, but this scan cannot tell whether it still exists. */
  uncertain: Issue[];
}

function isFailure({ norm, outcome }: Pick<Issue, "norm" | "outcome">): boolean {
  return norm === "wcag21" && outcome === "fail";
}

/** Compares two scans after applying the judgement of the reviewer. */
export function compareFailures(previous: ReviewedScan, current: ReviewedScan): FailureComparison {
  const after = applyVerdicts(current.scan.issues, current.verdicts);
  const remaining = new Set(after.map(problemKey));
  // Still found but dismissed now: neither repaired nor open, so left out on both sides.
  const dismissed = new Set(current.scan.issues.map(problemKey).filter((key) => !remaining.has(key)));
  const before = applyVerdicts(previous.scan.issues, previous.verdicts)
    .filter((issue) => !dismissed.has(problemKey(issue)));

  const { resolved, open, unchecked, added, firstChecked } = compareScans(
    { ...previous.scan, issues: before },
    { ...current.scan, issues: after },
  );
  const wasFailure = ({ issue, previousOutcome }: (typeof open)[number]): boolean =>
    isFailure({ norm: issue.norm, outcome: previousOutcome ?? issue.outcome });
  return {
    previousDate: previous.scan.startedAt,
    sameRules: previous.scan.tool.axeVersion === current.scan.tool.axeVersion,
    resolved: resolved.filter(isFailure),
    open: open.filter((entry) => wasFailure(entry) && isFailure(entry.issue)).map(({ issue }) => issue),
    // An earlier doubt that is now established is new to the client.
    added: [...added.filter(isFailure), ...open.filter((entry) => !wasFailure(entry) && isFailure(entry.issue)).map(({ issue }) => issue)],
    firstChecked: firstChecked.filter(isFailure),
    uncertain: [
      ...unchecked.map(({ issue }) => issue).filter(isFailure),
      ...open.filter((entry) => wasFailure(entry) && !isFailure(entry.issue)).map(({ issue }) => issue),
    ],
  };
}
