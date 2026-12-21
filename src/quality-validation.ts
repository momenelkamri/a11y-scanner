import type { AxeResults } from "axe-core";
import { chromium } from "playwright";
import {
  AnalysisResponseValidationError,
  SourceReportValidationError,
  createAccessibilityAnalysisReport,
  extractAnalysisInput,
  parseSourceAccessibilityReport,
  validateIssueAnalyses,
  validateWcagMapping,
  type AccessibilityIssueAnalysis,
  type AnalysisInputViolation,
  type SourceAccessibilityReport,
} from "./a11y-analysis.js";
import {
  createAccessibilityReport,
  scanAccessibilityPage,
} from "./index.js";
import {
  createAccessibilityHtmlReport,
  summarizeAccessibilityReport,
} from "./report.js";

export interface ExpectedFixtureViolation {
  ruleId: string;
  selector: string;
}

export interface ValidationFixtureDefinition {
  fileName: string;
  expectedViolations: ExpectedFixtureViolation[];
}

export const VALIDATION_FIXTURES: ValidationFixtureDefinition[] = [
  {
    fileName: "accessibility-violations.html",
    expectedViolations: [
      { ruleId: "image-alt", selector: "#image-without-alternative-text" },
      { ruleId: "label", selector: "#input-without-accessible-name" },
      { ruleId: "button-name", selector: "#button-without-accessible-name" },
      { ruleId: "color-contrast", selector: "#low-contrast-text" },
      { ruleId: "aria-valid-attr", selector: "#element-with-invalid-aria-attribute" },
    ],
  },
  {
    fileName: "accessibility-clean.html",
    expectedViolations: [],
  },
];

export interface FixtureValidationResult {
  fixture: string;
  expectedViolations: ExpectedFixtureViolation[];
  detectedViolations: string[];
  missingExpectedViolations: string[];
  unexpectedViolations: string[];
  expectedViolationCount: number;
  detectedViolationCount: number;
  violationCountMatches: boolean;
  selectorsPreserved: boolean;
  selectorsMissing: string[];
  nodeEvidencePreserved: boolean;
}

export interface QualityValidationSummary {
  generatedAt: string;
  automated: {
    status: "passed" | "failed";
    fixtures: FixtureValidationResult[];
    scanDataSafety: {
      incompleteResultsPreserved: boolean;
      summaryCountMismatchRejected: boolean;
      malformedViolationRejected: boolean;
    };
    aiAnalysisValidation: {
      provider: "local-mock";
      realApiCalls: 0;
      sourceViolations: number;
      analyzedViolations: number;
      ruleIdsMatchSource: boolean;
      explanationsIncludeSourceDetails: boolean;
      recommendationsReferenceRuleGuidance: boolean;
      evidenceReferencesTraceable: boolean;
      inventedEvidenceRejected: boolean;
    };
    wcagMappingValidation: {
      mappingCount: number;
      sourceTagMatches: number;
      unmatchedMappingsFlaggedForManualReview: boolean;
      criterionApplicabilityRequiresManualReview: true;
    };
    reportConsistency: {
      sourceViolations: number;
      renderedFindings: number;
      allSourceFindingsRepresented: boolean;
      severityCountsMatch: boolean;
      selectorsAndNodesPreserved: boolean;
      wcagMappingsRepresented: boolean;
      unmatchedMappingMarkedForReview: boolean;
      missingAiAnalysisHandled: boolean;
      untrustedHtmlEscaped: boolean;
    };
  };
  manualReview: {
    status: "required";
    items: string[];
  };
}

function includesExpectedRules(
  actualRules: string[],
  expectedRules: string[],
): { missing: string[]; unexpected: string[] } {
  const actualSet = new Set(actualRules);
  const expectedSet = new Set(expectedRules);
  return {
    missing: expectedRules.filter((ruleId) => !actualSet.has(ruleId)),
    unexpected: actualRules.filter((ruleId) => !expectedSet.has(ruleId)),
  };
}

function validateFixtureResults(
  fixture: ValidationFixtureDefinition,
  results: AxeResults,
): FixtureValidationResult {
  const expectedRules = fixture.expectedViolations.map(({ ruleId }) => ruleId);
  const violations = results.violations;
  const detectedRules = violations.map(({ id }) => id);
  const { missing, unexpected } = includesExpectedRules(detectedRules, expectedRules);
  const selectorsMissing: string[] = [];

  for (const expected of fixture.expectedViolations) {
    const violation = violations.find(({ id }) => id === expected.ruleId);
    if (!violation?.nodes.some(({ target }) => target.includes(expected.selector))) {
      selectorsMissing.push(expected.selector);
    }
  }

  return {
    fixture: fixture.fileName,
    expectedViolations: fixture.expectedViolations,
    detectedViolations: detectedRules,
    missingExpectedViolations: missing,
    unexpectedViolations: unexpected,
    expectedViolationCount: expectedRules.length,
    detectedViolationCount: violations.length,
    violationCountMatches:
      violations.length === expectedRules.length && missing.length === 0 && unexpected.length === 0,
    selectorsPreserved: selectorsMissing.length === 0,
    selectorsMissing,
    nodeEvidencePreserved: fixture.expectedViolations.every((expected) => {
      const violation = violations.find(({ id }) => id === expected.ruleId);
      const node = violation?.nodes.find(({ target }) => target.includes(expected.selector));
      return node !== undefined && node.html.length > 0 && node.failureSummary !== undefined;
    }),
  };
}

function criterionFromTags(tags: string[]): { criterion: string; tag: string } | undefined {
  const tag = tags.find((value) => /^wcag\d{3,4}$/i.test(value));
  if (tag === undefined) {
    return undefined;
  }
  const digits = tag.slice(4);
  const criterionId = `${digits[0]}.${digits[1]}.${digits.slice(2)}`;
  return { criterion: `SC ${criterionId}`, tag };
}

function mockIssueFor(source: AnalysisInputViolation): AccessibilityIssueAnalysis {
  const sourceMapping = criterionFromTags(source.wcagTags);
  const ruleLabel = source.help ?? source.ruleId;
  return {
    ruleId: source.ruleId,
    title: ruleLabel,
    explanation: `Axe reported the ${source.ruleId} rule${source.description === undefined ? "." : `: ${source.description}`}`,
    potentialUserImpact: "The possible effect on users needs review in the context of this page.",
    suggestedRemediation: `Review the axe rule guidance for ${ruleLabel} and choose a correction that fits the page context.`,
    wcagMapping: {
      criterion: sourceMapping?.criterion ?? null,
      confidence: sourceMapping === undefined ? "low" : "medium",
      explanation: sourceMapping === undefined
        ? "No criterion identifier could be derived from the source axe tags."
        : `The identifier matches the source ${sourceMapping.tag} axe tag; that tag alone does not confirm criterion applicability.`,
    },
    priority: "medium",
    verification: {
      status: "needs_manual_review",
      reason: "The page context, user impact, and proposed correction need human review.",
    },
    evidenceReferences: source.nodes.slice(0, 1).map((node) => ({
      nodeIndex: node.nodeIndex,
      selector: node.selector,
    })),
  };
}

function rejectedBy<T extends Error>(action: () => unknown, ErrorType: new (message: string) => T): boolean {
  try {
    action();
    return false;
  } catch (error) {
    return error instanceof ErrorType;
  }
}

function htmlSeverityCountsMatch(
  html: string,
  severity: Record<string, number>,
): boolean {
  const labels: Record<string, string> = {
    critical: "Critical",
    serious: "Serious",
    moderate: "Moderate",
    minor: "Minor",
    unknown: "Unclassified",
  };
  return Object.entries(labels).every(([key, label]) =>
    html.includes(`<span>${label}</span><strong>${severity[key]}</strong>`),
  );
}

function reportHasAllEvidence(report: SourceAccessibilityReport, html: string): boolean {
  return report.results.violations.every((violation) =>
    html.includes(`<p class="eyebrow">${violation.id}</p>`) &&
      violation.nodes.every((node) => {
        const selector = node.target
          .map((part) => Array.isArray(part) ? part.join(" → ") : part)
          .join(" → ");
        return (selector.length === 0 || html.includes(selector)) &&
          (node.html === undefined || html.includes(escapeHtml(node.html))) &&
          (node.failureSummary == null || html.includes(escapeHtml(node.failureSummary)));
      }),
  );
}

function reportHasMappingEvidence(
  report: SourceAccessibilityReport,
  issues: AccessibilityIssueAnalysis[],
  html: string,
): boolean {
  return issues.every((issue) => {
    const source = report.results.violations.find(({ id }) => id === issue.ruleId);
    if (source === undefined) {
      return false;
    }
    const mapping = validateWcagMapping(issue.wcagMapping, source.tags ?? []);
    if (mapping.status === "source_tag_match") {
      return issue.wcagMapping.criterion !== null &&
        html.includes(issue.wcagMapping.criterion) &&
        mapping.matchingTags.some((tag) => html.includes(`Axe source tag match: ${tag}`));
    }
    return mapping.status === "unmapped" &&
      html.includes("No WCAG criterion was identified; manual review is required.");
  });
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function makeEscapedReport(source: SourceAccessibilityReport): string {
  const firstViolation = source.results.violations[0];
  if (firstViolation === undefined) {
    return "";
  }
  const unsafeSource = parseSourceAccessibilityReport({
    ...source,
    summary: { ...source.summary, violations: 1 },
    results: {
      ...source.results,
      violations: [{
        ...firstViolation,
        description: '<script>alert("validation")</script>',
        nodes: firstViolation.nodes.map((node) => ({
          ...node,
          html: '<img src=x onerror="alert(1)">',
        })),
      }],
    },
  });
  const html = createAccessibilityHtmlReport(
    unsafeSource,
    { issues: new Map(), status: "missing" },
    "2026-12-18T00:00:00.000Z",
  );
  return html.includes('&lt;script&gt;alert(&quot;validation&quot;)&lt;/script&gt;') &&
    html.includes('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;') &&
    !html.includes('<script>alert("validation")</script>')
    ? "escaped"
    : "unsafe";
}

/** Runs local fixture, mock-analysis, and report checks without external API calls. */
export async function runQualityValidation(
  generatedAt = new Date().toISOString(),
): Promise<QualityValidationSummary> {
  const browser = await chromium.launch();
  const resultsByFixture = new Map<string, AxeResults>();
  const fixtureResults: FixtureValidationResult[] = [];

  try {
    const context = await browser.newContext();
    try {
      for (const fixture of VALIDATION_FIXTURES) {
        const fixtureUrl = new URL(`./fixtures/${fixture.fileName}`, import.meta.url);
        const page = await context.newPage();
        try {
          await page.goto(fixtureUrl.toString(), { waitUntil: "domcontentloaded" });
          const results = await scanAccessibilityPage(page);
          resultsByFixture.set(fixture.fileName, results);
          fixtureResults.push(validateFixtureResults(fixture, results));
        } finally {
          await page.close();
        }
      }
    } finally {
      await context.close();
    }
  } finally {
    await browser.close();
  }

  const violationFixture = VALIDATION_FIXTURES[0];
  const violationResults = resultsByFixture.get(violationFixture.fileName);
  if (violationResults === undefined) {
    throw new Error("The violation fixture was not scanned.");
  }
  const rawSource = createAccessibilityReport(
    "file:///controlled-fixture/accessibility-violations.html",
    "file:///controlled-fixture/accessibility-violations.html",
    Date.now(),
    violationResults,
  );
  const source = parseSourceAccessibilityReport(rawSource);
  const sourceViolations = extractAnalysisInput(source);
  const mockResponses = sourceViolations.map(mockIssueFor);
  const validatedIssues = validateIssueAnalyses(mockResponses, sourceViolations);

  const explanationsIncludeSourceDetails = validatedIssues.every((issue) => {
    const original = sourceViolations.find(({ ruleId }) => ruleId === issue.ruleId);
    return original !== undefined &&
      issue.explanation.includes(original.ruleId) &&
      (original.description === undefined || issue.explanation.includes(original.description));
  });
  const recommendationsReferenceRuleGuidance = validatedIssues.every((issue) => {
    const original = sourceViolations.find(({ ruleId }) => ruleId === issue.ruleId);
    return original !== undefined && issue.suggestedRemediation.length > 0 &&
      /review.*axe rule guidance/i.test(issue.suggestedRemediation) &&
      issue.suggestedRemediation.includes(original.help ?? original.ruleId);
  });
  const evidenceReferencesTraceable = validatedIssues.every((issue) => {
    const original = sourceViolations.find(({ ruleId }) => ruleId === issue.ruleId);
    return original !== undefined && issue.evidenceReferences.every((reference) => {
      const node = original.nodes[reference.nodeIndex];
      return node !== undefined &&
        node.selector.length === reference.selector.length &&
        node.selector.every((part, index) => JSON.stringify(part) === JSON.stringify(reference.selector[index]));
    });
  });

  const inventedEvidence = structuredClone(mockResponses);
  if (inventedEvidence[0]?.evidenceReferences[0] !== undefined) {
    inventedEvidence[0].evidenceReferences[0].selector = ["#invented-validation-element"];
  }
  const inventedEvidenceRejected = rejectedBy(
    () => validateIssueAnalyses(inventedEvidence, sourceViolations),
    AnalysisResponseValidationError,
  );

  const unsupportedResponses = structuredClone(mockResponses);
  if (unsupportedResponses[0] !== undefined) {
    unsupportedResponses[0].wcagMapping.criterion = "WCAG 2.2 SC 9.9.9";
    unsupportedResponses[0].verification.status = "automatically_detected";
  }
  const unsupportedIssues = validateIssueAnalyses(unsupportedResponses, sourceViolations);
  const unmatchedMappingsFlaggedForManualReview = unsupportedIssues[0]?.verification.status === "needs_manual_review" &&
    /not corroborated by the source axe tags/i.test(unsupportedIssues[0].verification.reason);
  const sourceTagMatches = validatedIssues.filter((issue) => {
    const original = sourceViolations.find(({ ruleId }) => ruleId === issue.ruleId);
    return original !== undefined && validateWcagMapping(issue.wcagMapping, original.tags).status === "source_tag_match";
  }).length;

  const analysisSummary = createAccessibilityAnalysisReport(
    "controlled-fixture/accessibility-violations.json",
    "local-mock",
    "phase-5-validation",
    sourceViolations,
    validatedIssues,
  );
  const reportHtml = createAccessibilityHtmlReport(
    source,
    { issues: new Map(validatedIssues.map((issue) => [issue.ruleId, issue])), status: "available" },
    generatedAt,
  );
  const reportSummary = summarizeAccessibilityReport(source);
  const renderedFindings = reportHtml.match(/<article class="finding"/g)?.length ?? 0;
  const missingAnalysisHtml = createAccessibilityHtmlReport(
    source,
    { issues: new Map(), status: "missing" },
    generatedAt,
  );
  const unsupportedReportHtml = createAccessibilityHtmlReport(
    source,
    { issues: new Map(unsupportedIssues.map((issue) => [issue.ruleId, issue])), status: "available" },
    generatedAt,
  );

  const incompleteResultsPreserved =
    source.summary.incomplete === source.results.incomplete.length &&
    source.summary.inapplicable === source.results.inapplicable.length;
  const countMismatchInput = {
    ...rawSource,
    summary: { ...rawSource.summary, violations: rawSource.summary.violations + 1 },
  };
  const malformedViolationInput = {
    ...rawSource,
    summary: { ...rawSource.summary, violations: 1 },
    results: { ...rawSource.results, violations: [{ id: "malformed", nodes: [] }] },
  };
  const summaryCountMismatchRejected = rejectedBy(
    () => parseSourceAccessibilityReport(countMismatchInput),
    SourceReportValidationError,
  );
  const malformedViolationRejected = rejectedBy(
    () => parseSourceAccessibilityReport(malformedViolationInput),
    SourceReportValidationError,
  );

  const mappingRepresented = reportHasMappingEvidence(source, validatedIssues, reportHtml);
  const reportConsistency = {
    sourceViolations: source.results.violations.length,
    renderedFindings,
    allSourceFindingsRepresented: renderedFindings === source.results.violations.length &&
      reportHasAllEvidence(source, reportHtml),
    severityCountsMatch: reportSummary.violations === source.summary.violations &&
      htmlSeverityCountsMatch(reportHtml, reportSummary.severity),
    selectorsAndNodesPreserved: reportHasAllEvidence(source, reportHtml),
    wcagMappingsRepresented: mappingRepresented,
    unmatchedMappingMarkedForReview: unsupportedReportHtml.includes(
      "This WCAG mapping is not corroborated by the source axe tags; manual review is required.",
    ),
    missingAiAnalysisHandled: missingAnalysisHtml.includes("No AI analysis file was available.") &&
      reportHasAllEvidence(source, missingAnalysisHtml),
    untrustedHtmlEscaped: makeEscapedReport(source) === "escaped",
  };

  const aiAnalysisValidation = {
    provider: "local-mock" as const,
    realApiCalls: 0 as const,
    sourceViolations: sourceViolations.length,
    analyzedViolations: analysisSummary.summary.analyzedViolations,
    ruleIdsMatchSource: analysisSummary.issues.length === sourceViolations.length &&
      analysisSummary.issues.every((issue, index) => issue.ruleId === sourceViolations[index]?.ruleId),
    explanationsIncludeSourceDetails,
    recommendationsReferenceRuleGuidance,
    evidenceReferencesTraceable,
    inventedEvidenceRejected,
  };
  const wcagMappingValidation = {
    mappingCount: validatedIssues.filter((issue) => issue.wcagMapping.criterion !== null).length,
    sourceTagMatches,
    unmatchedMappingsFlaggedForManualReview,
    criterionApplicabilityRequiresManualReview: true as const,
  };

  const checks = [
    ...fixtureResults.flatMap((result) => [
      result.violationCountMatches,
      result.selectorsPreserved,
      result.nodeEvidencePreserved,
    ]),
    incompleteResultsPreserved,
    summaryCountMismatchRejected,
    malformedViolationRejected,
    aiAnalysisValidation.ruleIdsMatchSource,
    aiAnalysisValidation.explanationsIncludeSourceDetails,
    aiAnalysisValidation.recommendationsReferenceRuleGuidance,
    aiAnalysisValidation.evidenceReferencesTraceable,
    aiAnalysisValidation.inventedEvidenceRejected,
    wcagMappingValidation.unmatchedMappingsFlaggedForManualReview,
    reportConsistency.allSourceFindingsRepresented,
    reportConsistency.severityCountsMatch,
    reportConsistency.selectorsAndNodesPreserved,
    reportConsistency.wcagMappingsRepresented,
    reportConsistency.unmatchedMappingMarkedForReview,
    reportConsistency.missingAiAnalysisHandled,
    reportConsistency.untrustedHtmlEscaped,
  ];

  return {
    generatedAt,
    automated: {
      status: checks.every(Boolean) ? "passed" : "failed",
      fixtures: fixtureResults,
      scanDataSafety: {
        incompleteResultsPreserved,
        summaryCountMismatchRejected,
        malformedViolationRejected,
      },
      aiAnalysisValidation,
      wcagMappingValidation,
      reportConsistency,
    },
    manualReview: {
      status: "required",
      items: [
        "Check whether AI explanations accurately describe the actual user impact and page context; automated checks verify source rule references and evidence links, not semantic truth.",
        "Review every WCAG criterion against the full success criterion and page behavior; an axe tag match does not establish that the criterion applies or that the page fails it.",
        "Judge whether remediation suggestions are technically appropriate and usable with the page's design, content, and assistive technology support.",
        "Review axe incomplete results and test meaningful alternative text, keyboard interaction, focus behavior, and assistive technology workflows.",
      ],
    },
  };
}
