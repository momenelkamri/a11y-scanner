import assert from "node:assert/strict";
import test from "node:test";
import { runQualityValidation } from "./quality-validation.js";

test("runs scanner, mocked AI, WCAG tag, and HTML report validation", async () => {
  const summary = await runQualityValidation("2026-12-18T00:00:00.000Z");

  assert.equal(summary.automated.status, "passed");
  assert.deepEqual(
    summary.automated.fixtures.map(({ fixture, expectedViolations, detectedViolations }) => ({
      fixture,
      expected: expectedViolations.map(({ ruleId }) => ruleId).sort(),
      detected: [...detectedViolations].sort(),
    })),
    [
      {
        fixture: "accessibility-violations.html",
        expected: ["aria-valid-attr", "button-name", "color-contrast", "image-alt", "label"],
        detected: ["aria-valid-attr", "button-name", "color-contrast", "image-alt", "label"],
      },
      { fixture: "accessibility-clean.html", expected: [], detected: [] },
    ],
  );

  assert.deepEqual(summary.automated.scanDataSafety, {
    incompleteResultsPreserved: true,
    summaryCountMismatchRejected: true,
    malformedViolationRejected: true,
  });
  assert.equal(summary.automated.aiAnalysisValidation.provider, "local-mock");
  assert.equal(summary.automated.aiAnalysisValidation.realApiCalls, 0);
  assert.equal(summary.automated.aiAnalysisValidation.ruleIdsMatchSource, true);
  assert.equal(summary.automated.aiAnalysisValidation.explanationsIncludeSourceDetails, true);
  assert.equal(summary.automated.aiAnalysisValidation.recommendationsReferenceRuleGuidance, true);
  assert.equal(summary.automated.aiAnalysisValidation.evidenceReferencesTraceable, true);
  assert.equal(summary.automated.aiAnalysisValidation.inventedEvidenceRejected, true);
  assert.equal(summary.automated.wcagMappingValidation.unmatchedMappingsFlaggedForManualReview, true);
  assert.equal(summary.automated.reportConsistency.allSourceFindingsRepresented, true);
  assert.equal(summary.automated.reportConsistency.severityCountsMatch, true);
  assert.equal(summary.automated.reportConsistency.untrustedHtmlEscaped, true);
  assert.equal(summary.manualReview.status, "required");
  assert.ok(summary.manualReview.items.length > 0);
});
