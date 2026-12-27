import assert from "node:assert/strict";
import test from "node:test";
import { finding, okRun, siteScan, unreliableRun } from "./fixtures/scan-data.js";
import { compareFailures } from "./report-comparison.js";
import type { Finding, Issue, KeyboardLog, PageRun, SiteScan } from "./scan-model.js";

const on = (selector: string, values: Partial<Finding> = {}): Finding =>
  finding({ ...values, nodes: [{ target: [selector], html: "<img>", summary: "" }] });
const selectors = (issues: Issue[]): string[] => issues.map(({ occurrences }) => String(occurrences[0].node.target[0])).sort();
const summary = (before: SiteScan, after: SiteScan, dismissed: string[] = []) => {
  const result = compareFailures(
    { scan: before, verdicts: [] },
    { scan: after, verdicts: dismissed.map((id) => ({ id, verdict: "dismissed" as const, notes: "" })) },
  );
  return {
    resolved: selectors(result.resolved), open: selectors(result.open),
    added: selectors(result.added), firstChecked: selectors(result.firstChecked), uncertain: selectors(result.uncertain),
  };
};

test("tells repaired, open and new failures apart", () => {
  assert.deepEqual(summary(
    siteScan({ "/": [okRun([on("#a"), on("#b")])] }),
    siteScan({ "/": [okRun([on("#b"), on("#c"), on("#tip", { norm: "best-practice" })])] }),
  ), { resolved: ["#a"], open: ["#b"], added: ["#c"], firstChecked: [], uncertain: [] });
});

test("never calls a failure repaired when it could not be checked again", () => {
  const before = siteScan({ "/": [okRun([on("#a")])], "/weg": [okRun([on("#b")])], "/stuk": [okRun([on("#c")])] });
  const after = siteScan({ "/": [okRun([on("#a", { outcome: "review" })])], "/stuk": [unreliableRun()] });
  assert.deepEqual(summary(before, after), { resolved: [], open: [], added: [], firstChecked: [], uncertain: ["#a", "#b", "#c"] });
});

test("needs a finished keyboard check to call a confirmed keyboard problem repaired", () => {
  const before = siteScan({ "/": [okRun([on("#a", { source: "keyboard", outcome: "review" })])] });
  const verdicts = [{ id: before.issues[0].id, verdict: "confirmed" as const, notes: "" }];
  const keyboard: KeyboardLog = { stops: [], ending: "end" };
  const compare = (run: PageRun) => compareFailures({ scan: before, verdicts }, { scan: siteScan({ "/": [run] }), verdicts: [] });
  assert.equal(compare(okRun([])).uncertain.length, 1);
  assert.equal(compare({ ...okRun([]), keyboard } as PageRun).resolved.length, 1);
});

test("leaves out what the reviewer dismissed", () => {
  const scan = siteScan({ "/": [okRun([on("#a"), on("#b")])] });
  const id = scan.issues.find((issue) => selectors([issue])[0] === "#a")?.id ?? "";
  assert.deepEqual(summary(scan, scan, [id]), { resolved: [], open: ["#b"], added: [], firstChecked: [], uncertain: [] });
});

test("does not call a failure on a page that was not covered before new", () => {
  assert.deepEqual(summary(
    siteScan({ "/": [okRun([])] }),
    siteScan({ "/": [okRun([])], "/extra": [okRun([on("#a")])] }),
  ), { resolved: [], open: [], added: [], firstChecked: ["#a"], uncertain: [] });
});

test("counts a doubt that is now established as new", () => {
  assert.deepEqual(summary(
    siteScan({ "/": [okRun([on("#a", { outcome: "review" })])] }),
    siteScan({ "/": [okRun([on("#a")])] }),
  ), { resolved: [], open: [], added: ["#a"], firstChecked: [], uncertain: [] });
});
