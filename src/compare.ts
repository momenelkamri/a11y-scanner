import { templateTarget } from "./issues.js";
import type { ManualCheck } from "./manual-check.js";
import { applyVerdicts } from "./report-model.js";
import type { Issue, SiteScan } from "./scan-model.js";

export interface ReviewedScan {
  scan: SiteScan;
  verdicts: ManualCheck["findings"];
}

/** Established WCAG 2.1 failures, before and after. */
export interface ScanComparison {
  /** Start of the earlier scan. */
  previousDate: string;
  /** Whether both scans used the same version of axe. */
  sameRules: boolean;
  /** Found before, and not now, although every place was scanned again. */
  resolved: Issue[];
  open: Issue[];
  added: Issue[];
  /** Found before, but this scan cannot tell whether it still exists. */
  uncertain: Issue[];
}

/** Unlike the issue id this ignores the outcome, so a failure that turns into a doubt is recognized. */
function issueKey(issue: Issue): string {
  return `${issue.ruleId}\n${templateTarget(issue.occurrences[0].node.target)}`;
}

function byKey(issues: Issue[]): Map<string, Issue> {
  return new Map(issues.map((issue) => [issueKey(issue), issue]));
}

function isFailure({ norm, outcome }: Issue): boolean {
  return norm === "wcag21" && outcome === "fail";
}

function placeKey(pageUrl: string, viewportId: string, stateId: string): string {
  return [pageUrl, viewportId, stateId].join("\n");
}

/** Every place that was scanned reliably, per kind of check. */
function scannedPlaces(scan: SiteScan): Record<Issue["source"], Set<string>> {
  const places = { axe: new Set<string>(), keyboard: new Set<string>() };
  for (const { url, runs } of scan.pages) {
    for (const run of runs) {
      if (run.status === "ok") {
        const key = placeKey(url, run.viewport.id, run.state.id);
        places.axe.add(key);
        if (run.keyboard !== undefined) {
          places.keyboard.add(key);
        }
      }
    }
  }
  return places;
}

/**
 * Compares two scans of the same site. An issue only counts as resolved when
 * every place where it was found has been scanned reliably again.
 */
export function compareScans(previous: ReviewedScan, current: ReviewedScan): ScanComparison {
  const before = byKey(applyVerdicts(previous.scan.issues, previous.verdicts).filter(isFailure));
  const remaining = applyVerdicts(current.scan.issues, current.verdicts);
  const after = byKey(remaining.filter(isFailure));
  const doubts = byKey(remaining.filter((issue) => !isFailure(issue)));
  const all = byKey(current.scan.issues);
  const places = scannedPlaces(current.scan);

  const comparison: ScanComparison = {
    previousDate: previous.scan.startedAt,
    sameRules: previous.scan.tool.axeVersion === current.scan.tool.axeVersion,
    resolved: [],
    open: [],
    added: [...after].filter(([key]) => !before.has(key)).map(([, issue]) => issue),
    uncertain: [],
  };
  for (const [key, issue] of before) {
    const now = after.get(key);
    if (now !== undefined) {
      comparison.open.push(now);
    } else if (doubts.has(key)) {
      comparison.uncertain.push(issue);
    } else if (all.has(key)) {
      // Still found, but dismissed by the reviewer: neither repaired nor open.
      continue;
    } else if (issue.occurrences.every(({ pageUrl, viewportId, stateId }) =>
      places[issue.source].has(placeKey(pageUrl, viewportId, stateId)))) {
      comparison.resolved.push(issue);
    } else {
      comparison.uncertain.push(issue);
    }
  }
  return comparison;
}
