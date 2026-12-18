import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { chromium } from "playwright";
import {
  accessibilityReportPath,
  createAccessibilityReport,
  scanAccessibilityPage,
  writeAccessibilityReport,
} from "./index.js";

const fixtureUrl = new URL("./fixtures/accessibility-violations.html", import.meta.url);
const axeResultCategories = ["violations", "passes", "incomplete", "inapplicable"] as const;

const expectedViolations = new Map([
  ["image-alt", "#image-without-alternative-text"],
  ["label", "#input-without-accessible-name"],
  ["button-name", "#button-without-accessible-name"],
  ["color-contrast", "#low-contrast-text"],
  ["aria-valid-attr", "#element-with-invalid-aria-attribute"],
]);

test("scans the controlled fixture and writes a complete axe JSON report", async () => {
  const browser = await chromium.launch();
  const reportDirectory = await mkdtemp(join(tmpdir(), "a11y-scanner-test-"));

  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(fixtureUrl.toString(), { waitUntil: "domcontentloaded" });

    const startedAt = Date.now();
    const results = await scanAccessibilityPage(page);
    const violationIds = new Set(results.violations.map(({ id }) => id));

    assert.deepEqual(violationIds, new Set(expectedViolations.keys()));

    for (const [ruleId, selector] of expectedViolations) {
      const violation = results.violations.find(({ id }) => id === ruleId);
      assert.ok(violation, `Expected axe to report ${ruleId}.`);
      assert.ok(violation.impact, `${ruleId} should include an impact.`);
      assert.ok(violation.description, `${ruleId} should include a description.`);
      assert.ok(violation.helpUrl, `${ruleId} should include a help URL.`);
      assert.ok(violation.nodes.length > 0, `${ruleId} should include affected elements.`);

      const node = violation.nodes.find(({ target }) => target.includes(selector));
      assert.ok(node, `${ruleId} should identify ${selector}.`);
      assert.ok(node.html, `${ruleId} should include the affected element HTML.`);
      assert.ok(node.failureSummary, `${ruleId} should include a failure summary.`);
    }

    const report = createAccessibilityReport(
      fixtureUrl.toString(),
      fixtureUrl.toString(),
      startedAt,
      results,
    );
    const reportPath = join(reportDirectory, "accessibility-report.json");
    assert.equal(await writeAccessibilityReport(report, reportPath), reportPath);

    await assert.rejects(
      writeAccessibilityReport(report, reportPath),
      (error: NodeJS.ErrnoException) => error.code === "EEXIST",
      "An existing report must not be overwritten.",
    );

    const firstScanPath = accessibilityReportPath(report, "first-scan");
    const secondScanPath = accessibilityReportPath(report, "second-scan");
    assert.notEqual(firstScanPath, secondScanPath);
    assert.equal(dirname(firstScanPath), dirname(secondScanPath));
    assert.match(firstScanPath, /\/reports\//);

    const serializedReport = JSON.parse(await readFile(reportPath, "utf8")) as {
      results: Record<string, unknown>;
      summary: Record<string, number>;
    };

    for (const category of axeResultCategories) {
      assert.ok(category in serializedReport.results, `Report should preserve ${category}.`);
      assert.equal(serializedReport.summary[category], results[category].length);
    }

    for (const absentRule of ["document-title", "html-has-lang", "link-name", "select-name"]) {
      assert.ok(!violationIds.has(absentRule), `Fixture should not report ${absentRule}.`);
    }
  } finally {
    await browser.close();
    await rm(reportDirectory, { recursive: true, force: true });
  }
});
