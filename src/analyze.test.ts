import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { chromium } from "playwright";
import {
  AnalysisResponseValidationError,
  SourceReportValidationError,
  extractAnalysisInput,
  parseSourceAccessibilityReport,
  readSourceAccessibilityReport,
  validateIssueAnalyses,
  type AccessibilityIssueAnalysis,
  type AnalysisInputViolation,
} from "./a11y-analysis.js";
import { runAccessibilityAnalysis } from "./analyze.js";
import { createAccessibilityReport, scanAccessibilityPage } from "./index.js";
import {
  OpenAiAccessibilityAnalysisProvider,
  OpenAiConfigurationError,
  OpenAiRequestError,
  type AccessibilityAnalysisProvider,
} from "./openai-analysis-provider.js";

function sourceReport(violations: unknown[]): unknown {
  return {
    metadata: {
      targetUrl: "https://example.test",
      finalUrl: "https://example.test",
      scannedAt: "2025-01-01T00:00:00.000Z",
      tool: "accessibility-scanner",
      toolVersion: "0.1.0",
      axeVersion: "4.11.0",
      durationMs: 1,
    },
    summary: { violations: violations.length, passes: 0, incomplete: 0, inapplicable: 0 },
    results: { violations, passes: [], incomplete: [], inapplicable: [] },
  };
}

function sourceViolation(id = "image-alt", selector = "#missing-alt"): unknown {
  return {
    id,
    description: "Ensure images have alternative text",
    help: "Images must have alternative text",
    helpUrl: "https://dequeuniversity.com/rules/axe/4.11/image-alt",
    impact: "critical",
    tags: ["cat.text-alternatives", "wcag2a", "wcag111"],
    nodes: [
      {
        target: [selector],
        html: `<img id="${selector.slice(1)}" src="photo.png">`,
        failureSummary: "Fix any of the following: Element does not have an alt attribute",
      },
    ],
  };
}

function issueFor(source: AnalysisInputViolation): AccessibilityIssueAnalysis {
  return {
    ruleId: source.ruleId,
    title: `Interpretation of ${source.ruleId}`,
    explanation: "The scanner found the supplied rule violation.",
    potentialUserImpact: "Some users may be unable to access equivalent information.",
    suggestedRemediation: "Apply the rule guidance to the affected element and test the change.",
    wcagMapping: {
      criterion: null,
      confidence: "low",
      explanation: "The scanner evidence alone needs a human WCAG assessment.",
    },
    priority: "high",
    verification: {
      status: "needs_manual_review",
      reason: "A person must verify the context and the proposed remediation.",
    },
    evidenceReferences: source.nodes.slice(0, 1).map((node) => ({
      nodeIndex: node.nodeIndex,
      selector: node.selector,
    })),
  };
}

function mockProvider(
  analyze: (violations: AnalysisInputViolation[]) => Promise<AccessibilityIssueAnalysis[]>,
): AccessibilityAnalysisProvider {
  return { provider: "test", model: "test-model", analyze };
}

test("validates source reports and extracts only violation evidence", () => {
  const report = parseSourceAccessibilityReport(sourceReport([sourceViolation()]));
  const input = extractAnalysisInput(report);

  assert.equal(input.length, 1);
  assert.equal(input[0].ruleId, "image-alt");
  assert.deepEqual(input[0].wcagTags, ["wcag2a", "wcag111"]);
  assert.deepEqual(input[0].nodes[0].selector, ["#missing-alt"]);
  assert.match(input[0].nodes[0].html ?? "", /img/);
  assert.match(input[0].nodes[0].failureSummary ?? "", /alt attribute/);
});

test("rejects malformed report structures and invalid evidence references", () => {
  assert.throws(
    () => parseSourceAccessibilityReport({ results: { violations: [] } }),
    SourceReportValidationError,
  );

  const input = extractAnalysisInput(
    parseSourceAccessibilityReport(sourceReport([sourceViolation()])),
  );
  const invalidIssue = issueFor(input[0]);
  invalidIssue.evidenceReferences[0].selector = ["#invented-selector"];
  assert.throws(
    () => validateIssueAnalyses([invalidIssue], input),
    AnalysisResponseValidationError,
  );

  const unknownRule = issueFor(input[0]);
  unknownRule.ruleId = "invented-rule";
  assert.throws(
    () => validateIssueAnalyses([unknownRule], input),
    AnalysisResponseValidationError,
  );

  assert.throws(
    () => validateIssueAnalyses([{ ruleId: "image-alt" }], input),
    AnalysisResponseValidationError,
  );
});

test("reports missing files and invalid JSON before attempting an analysis", async () => {
  const directory = await mkdtemp(join(tmpdir(), "a11y-analysis-input-"));
  try {
    await assert.rejects(
      readSourceAccessibilityReport(join(directory, "missing.json")),
      SourceReportValidationError,
    );
    const invalidPath = join(directory, "invalid.json");
    await writeFile(invalidPath, "{ not JSON", "utf8");
    await assert.rejects(readSourceAccessibilityReport(invalidPath), SourceReportValidationError);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("writes an empty analysis without constructing or calling an AI provider", async () => {
  const directory = await mkdtemp(join(tmpdir(), "a11y-analysis-empty-"));
  try {
    const inputPath = join(directory, "scan.json");
    const outputPath = join(directory, "analysis.json");
    await writeFile(inputPath, JSON.stringify(sourceReport([])), "utf8");
    let providerCreated = false;

    const result = await runAccessibilityAnalysis([inputPath, "--output", outputPath], {
      createProvider: () => {
        providerCreated = true;
        throw new Error("The provider must not be created for an empty report.");
      },
    });

    assert.equal(providerCreated, false);
    assert.equal(result.analyzedViolations, 0);
    const output = JSON.parse(await readFile(outputPath, "utf8")) as {
      summary: Record<string, number>;
      issues: unknown[];
    };
    assert.deepEqual(output.summary, {
      sourceViolations: 0,
      analyzedViolations: 0,
      requiresManualReview: 0,
    });
    assert.deepEqual(output.issues, []);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("analyses are batched, validated, persisted separately, and preserve the source report", async () => {
  const directory = await mkdtemp(join(tmpdir(), "a11y-analysis-multiple-"));
  const previousBatchSize = process.env.A11Y_ANALYSIS_BATCH_SIZE;
  process.env.A11Y_ANALYSIS_BATCH_SIZE = "1";
  try {
    const inputPath = join(directory, "scan.json");
    const outputPath = join(directory, "custom-analysis.json");
    const source = sourceReport([
      sourceViolation("image-alt", "#missing-alt"),
      sourceViolation("label", "#unnamed-input"),
    ]);
    await writeFile(inputPath, JSON.stringify(source, null, 2), "utf8");
    const originalSource = await readFile(inputPath, "utf8");
    const requests: string[][] = [];

    const result = await runAccessibilityAnalysis([inputPath, "--output", outputPath], {
      createProvider: () =>
        mockProvider(async (violations) => {
          requests.push(violations.map((violation) => violation.ruleId));
          return violations.map(issueFor);
        }),
    });

    assert.deepEqual(requests, [["image-alt"], ["label"]]);
    assert.equal(result.sourceViolations, 2);
    assert.equal(result.analyzedViolations, 2);
    assert.equal(result.requiresManualReview, 2);
    assert.equal(await readFile(inputPath, "utf8"), originalSource);

    const output = JSON.parse(await readFile(outputPath, "utf8")) as {
      metadata: { sourceReport: string; provider: string; model: string };
      summary: Record<string, number>;
      issues: AccessibilityIssueAnalysis[];
    };
    assert.equal(output.metadata.sourceReport, inputPath);
    assert.equal(output.metadata.provider, "test");
    assert.equal(output.metadata.model, "test-model");
    assert.deepEqual(output.summary, {
      sourceViolations: 2,
      analyzedViolations: 2,
      requiresManualReview: 2,
    });
    assert.deepEqual(
      output.issues.map((issue) => issue.ruleId),
      ["image-alt", "label"],
    );
  } finally {
    if (previousBatchSize === undefined) {
      delete process.env.A11Y_ANALYSIS_BATCH_SIZE;
    } else {
      process.env.A11Y_ANALYSIS_BATCH_SIZE = previousBatchSize;
    }
    await rm(directory, { recursive: true, force: true });
  }
});

test("requires an API key only after a non-empty source report has validated", async () => {
  const directory = await mkdtemp(join(tmpdir(), "a11y-analysis-key-"));
  const previousApiKey = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  try {
    const inputPath = join(directory, "scan.json");
    await writeFile(inputPath, JSON.stringify(sourceReport([sourceViolation()])), "utf8");
    await assert.rejects(
      runAccessibilityAnalysis([inputPath]),
      (error: unknown) =>
        error instanceof OpenAiConfigurationError && /OPENAI_API_KEY/.test(error.message),
    );
  } finally {
    if (previousApiKey === undefined) {
      delete process.env.OPENAI_API_KEY;
    } else {
      process.env.OPENAI_API_KEY = previousApiKey;
    }
    await rm(directory, { recursive: true, force: true });
  }
});

test("the OpenAI provider uses structured output and turns API failures into safe errors", async () => {
  const input = extractAnalysisInput(
    parseSourceAccessibilityReport(sourceReport([sourceViolation()])),
  );
  const calls: unknown[] = [];
  const successClient = {
    responses: {
      parse: async (request: unknown) => {
        calls.push(request);
        return { output_parsed: { issues: [issueFor(input[0])] } };
      },
    },
  };
  const provider = new OpenAiAccessibilityAnalysisProvider(
    successClient as ConstructorParameters<typeof OpenAiAccessibilityAnalysisProvider>[0],
    "configured-test-model",
  );
  assert.deepEqual(await provider.analyze(input), [issueFor(input[0])]);
  assert.equal(calls.length, 1);

  const rateLimitedClient = {
    responses: {
      parse: async () => Promise.reject({ status: 429 }),
    },
  };
  const failingProvider = new OpenAiAccessibilityAnalysisProvider(
    rateLimitedClient as unknown as ConstructorParameters<typeof OpenAiAccessibilityAnalysisProvider>[0],
    "configured-test-model",
  );
  await assert.rejects(
    failingProvider.analyze(input),
    (error: unknown) => error instanceof OpenAiRequestError && /rate limit/i.test(error.message),
  );

  const invalidOutputClient = {
    responses: {
      parse: async () => ({ output_parsed: { issues: [{ ruleId: "image-alt" }] } }),
    },
  };
  const invalidOutputProvider = new OpenAiAccessibilityAnalysisProvider(
    invalidOutputClient as unknown as ConstructorParameters<typeof OpenAiAccessibilityAnalysisProvider>[0],
    "configured-test-model",
  );
  await assert.rejects(invalidOutputProvider.analyze(input), AnalysisResponseValidationError);
});

test("analyses an actual axe report from the controlled fixture without an external API", async () => {
  const browser = await chromium.launch();
  const directory = await mkdtemp(join(tmpdir(), "a11y-analysis-fixture-"));
  const fixtureUrl = new URL("./fixtures/accessibility-violations.html", import.meta.url);
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(fixtureUrl.toString(), { waitUntil: "domcontentloaded" });
    const results = await scanAccessibilityPage(page);
    const report = createAccessibilityReport(
      fixtureUrl.toString(),
      fixtureUrl.toString(),
      Date.now(),
      results,
    );
    const inputPath = join(directory, "accessibility-report.json");
    const outputPath = join(directory, "accessibility-analysis.json");
    await writeFile(inputPath, JSON.stringify(report, null, 2), "utf8");
    const originalSource = await readFile(inputPath, "utf8");
    let submitted: AnalysisInputViolation[] = [];

    const result = await runAccessibilityAnalysis([inputPath, "--output", outputPath], {
      createProvider: () =>
        mockProvider(async (violations) => {
          submitted = violations;
          return violations.map(issueFor);
        }),
    });

    const expectedRuleIds = new Set([
      "image-alt",
      "label",
      "button-name",
      "color-contrast",
      "aria-valid-attr",
    ]);
    assert.deepEqual(new Set(submitted.map((violation) => violation.ruleId)), expectedRuleIds);
    assert.equal(result.analyzedViolations, expectedRuleIds.size);
    assert.ok(submitted.every((violation) => violation.nodes.length > 0));
    assert.equal(await readFile(inputPath, "utf8"), originalSource);
    await context.close();
  } finally {
    await browser.close();
    await rm(directory, { recursive: true, force: true });
  }
});
