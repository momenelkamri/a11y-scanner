import assert from "node:assert/strict";
import test from "node:test";
import { finding, okRun, siteScan, unreliableRun } from "./fixtures/scan-data.js";
import { buildReportModel, countByImpact, planRepairs, readContrast, readContrastObstacle } from "./report-model.js";

const node = (selector: string) => ({ target: [selector], html: "<p>", summary: "" });

test("counts kinds of problems per impact, not elements", () => {
  const many = finding({ nodes: ["#a", "#b", "#c", "#d"].map(node) });
  const model = buildReportModel(siteScan({
    "/": [okRun([many, finding({ ruleId: "color-contrast", impact: "serious" })])],
    "/b": [okRun([finding({ ruleId: "color-contrast", impact: "serious" })])],
  }), "nl");
  assert.equal(model.failures[0].issues.length, 4);
  assert.deepEqual(countByImpact(model.failures).map(({ impact, count }) => [impact, count]),
    [["critical", 1], ["serious", 1], ["moderate", 0], ["minor", 0]]);
  const unknown = buildReportModel(siteScan({ "/": [okRun([finding({ impact: null })])] }), "nl");
  assert.deepEqual(countByImpact(unknown.failures).at(-1), { impact: null, count: 1 });
});

test("plans every problem once: critical and quick serious repairs first", () => {
  const { failures } = buildReportModel(siteScan({ "/": [okRun([
    finding(), finding({ ruleId: "color-contrast", impact: "serious" }), finding({ ruleId: "list", impact: "moderate" }), finding({ ruleId: "onbekend", impact: null }),
  ])] }), "nl");
  const withEffort = failures.map((group) => ({ ...group, effort: "medium" as const }));
  const ids = (groups: typeof failures): string[] => groups.map(({ ruleId }) => ruleId);
  const plan = planRepairs(withEffort);
  assert.deepEqual([ids(plan.now), ids(plan.next), ids(plan.later)], [["image-alt"], ["color-contrast"], ["list", "onbekend"]]);
  assert.deepEqual(ids(planRepairs(withEffort.map((group) => ({ ...group, effort: "small" as const }))).now), ["image-alt", "color-contrast"]);
});

test("only counts established WCAG 2.1 failures", () => {
  const model = buildReportModel(siteScan({ "/": [okRun([
    finding({ outcome: "review" }),
    finding({ ruleId: "region", norm: "best-practice" }),
    finding({ ruleId: "target-size", norm: "wcag22" }),
  ])] }), "nl");
  assert.deepEqual(
    [model.failures, model.reviews, model.bestPractices, model.wcag22].map((groups) => groups.map(({ ruleId }) => ruleId)),
    [[], ["image-alt"], ["region"], ["target-size"]],
  );
  assert.equal(model.reviews[0].text.title, "Mogelijk: afbeeldingen zonder beschrijving");
});

test("never counts an unreliable page as scanned", () => {
  const empty = buildReportModel(siteScan({ "/": [unreliableRun()] }), "nl");
  assert.equal(empty.scannedPages, 0);
  const partly = buildReportModel(siteScan({ "/": [okRun([finding()])], "/leeg": [unreliableRun()] }), "nl");
  assert.equal(partly.scannedPages, 1);
  assert.deepEqual(partly.unreliableRuns.map(({ pageUrl }) => pageUrl), ["https://shop.example/leeg"]);
});

test("falls back to a general text and reports the missing one", () => {
  const model = buildReportModel(siteScan({ "/": [okRun([
    finding({ ruleId: "nieuwe-regel", help: "New rule", helpUrl: "javascript:alert(1)" }),
  ])] }), "nl");
  assert.deepEqual(model.missingTexts, ["nieuwe-regel"]);
  assert.equal(model.failures[0].text.title, "Technisch aandachtspunt: New rule");
  assert.equal(model.failures[0].effort, null);
  assert.equal(model.failures[0].helpUrl, undefined);
});

test("reads what axe measured", () => {
  assert.deepEqual(readContrast("Fix any of the following:\n  Element has insufficient color contrast of 2.84 (foreground color: #999999, background color: #ffffff, font size: 12.0pt (16px), font weight: normal). Expected contrast ratio of 4.5:1"), {
    ratio: "2.84", expected: "4.5", foreground: "#999999", background: "#ffffff",
  });
  assert.equal(readContrast("Something else"), undefined);
  assert.equal(readContrastObstacle("Element's background color could not be determined due to a background gradient"), "gradient");
  assert.equal(readContrastObstacle("Something else"), undefined);
});
