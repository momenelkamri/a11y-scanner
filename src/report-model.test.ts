import assert from "node:assert/strict";
import test from "node:test";
import { finding, okRun, siteScan, unreliableRun } from "./fixtures/scan-data.js";
import { buildReportModel, readContrast, readContrastObstacle } from "./report-model.js";

const node = (selector: string) => ({ target: [selector], html: "<p>", summary: "" });

test("scores kinds of problems, not elements, and weighs widespread ones heavier", () => {
  const many = finding({ nodes: ["#a", "#b", "#c", "#d"].map(node) });
  const contrast = finding({ ruleId: "color-contrast", impact: "serious" });
  const model = buildReportModel(siteScan({
    "/": [okRun([many, contrast])],
    "/b": [okRun([contrast])],
    "/c": [okRun([])],
  }), "nl");
  assert.deepEqual(model.score.deductions.map(({ group, widespread, points }) => [group.ruleId, widespread, points]), [
    ["image-alt", false, 10],
    ["color-contrast", true, 10.5],
  ]);
  assert.equal(model.score.value, 79);
  assert.equal(model.failures[0].issues.length, 4);
});

test("only counts established WCAG 2.1 failures", () => {
  const model = buildReportModel(siteScan({ "/": [okRun([
    finding({ outcome: "review" }),
    finding({ ruleId: "region", norm: "best-practice" }),
    finding({ ruleId: "target-size", norm: "wcag22" }),
  ])] }), "nl");
  assert.equal(model.score.value, 100);
  assert.deepEqual(
    [model.failures, model.reviews, model.bestPractices, model.wcag22].map((groups) => groups.map(({ ruleId }) => ruleId)),
    [[], ["image-alt"], ["region"], ["target-size"]],
  );
  assert.equal(model.reviews[0].text.title, "Mogelijk: afbeeldingen zonder beschrijving");
});

test("gives no score without a reliable page, and never counts one as scanned", () => {
  const empty = buildReportModel(siteScan({ "/": [unreliableRun()] }), "nl");
  assert.equal(empty.score.value, null);
  const partly = buildReportModel(siteScan({ "/": [okRun([finding()])], "/leeg": [unreliableRun()] }), "nl");
  assert.equal(partly.scannedPages, 1);
  assert.deepEqual(partly.unreliableRuns.map(({ pageUrl }) => pageUrl), ["https://shop.example/leeg"]);
  // One scanned page is not "more than half of the pages".
  assert.equal(partly.score.value, 90);
});

test("never goes below zero", () => {
  const rules = ["label", "link-name", "button-name", "select-name", "image-alt", "aria-roles", "list", "html-has-lang", "document-title", "bypass", "frame-title"];
  assert.equal(buildReportModel(siteScan({ "/": [okRun(rules.map((ruleId) => finding({ ruleId })))] }), "nl").score.value, 0);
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
