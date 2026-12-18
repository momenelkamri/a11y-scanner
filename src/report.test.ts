import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  SourceReportValidationError,
  parseSourceAccessibilityReport,
  type AccessibilityIssueAnalysis,
} from "./a11y-analysis.js";
import {
  createAccessibilityHtmlReport,
  runAccessibilityReport,
  summarizeAccessibilityReport,
} from "./report.js";

function violation(id = "image-alt", impact: string | null = "critical"): Record<string, unknown> {
  return {
    id,
    impact,
    description: "Ensure images have alternative text",
    help: "Images must have alternative text",
    helpUrl: "https://dequeuniversity.com/rules/axe/4.11/image-alt",
    tags: ["cat.text-alternatives", "wcag2a", "wcag111"],
    nodes: [
      {
        target: ["#missing-alt"],
        html: '<img id="missing-alt" src="photo.png">',
        failureSummary: "Element does not have an alt attribute",
      },
    ],
  };
}

function scanReport(violations: Record<string, unknown>[]): ReturnType<typeof parseSourceAccessibilityReport> {
  return parseSourceAccessibilityReport({
    metadata: {
      targetUrl: "https://example.test/start",
      finalUrl: "https://example.test/page",
      scannedAt: "2026-11-06T08:20:40.420Z",
      tool: "accessibility-scanner",
      toolVersion: "0.1.0",
      axeVersion: "4.14.0",
      durationMs: 1200,
    },
    summary: { violations: violations.length, passes: 0, incomplete: 0, inapplicable: 0 },
    results: { violations, passes: [], incomplete: [], inapplicable: [] },
  });
}

function analysisFor(ruleId = "image-alt"): AccessibilityIssueAnalysis {
  return {
    ruleId,
    title: "Images need equivalent text",
    explanation: "A person who cannot see the image may miss its information.",
    potentialUserImpact: "Screen reader users may not receive the image's information.",
    suggestedRemediation: "Provide concise alternative text that serves the image's purpose.",
    wcagMapping: {
      criterion: "WCAG 2.1 SC 1.1.1 Non-text Content",
      confidence: "high",
      explanation: "The axe rule maps to the non-text content requirement.",
    },
    priority: "critical",
    verification: {
      status: "needs_manual_review",
      reason: "Confirm the appropriate alternative text in context.",
    },
    evidenceReferences: [{ nodeIndex: 0, selector: ["#missing-alt"] }],
  };
}

function render(
  scan = scanReport([violation()]),
  issues: AccessibilityIssueAnalysis[] = [],
  status: "available" | "missing" | "invalid" = "available",
): string {
  return createAccessibilityHtmlReport(
    scan,
    { issues: new Map(issues.map((issue) => [issue.ruleId, issue])), status },
    "2026-12-16T10:00:00.000Z",
  );
}

test("generates a report from valid scan and analysis JSON without an API key", async () => {
  const directory = await mkdtemp(join(tmpdir(), "a11y-report-valid-"));
  const previousApiKey = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  try {
    const scanPath = join(directory, "scan.json");
    const analysisPath = join(directory, "scan-analysis.json");
    const outputPath = join(directory, "client-report.html");
    const scan = scanReport([violation()]);
    const analysis = { metadata: { provider: "test", model: "test" }, issues: [analysisFor()] };
    const scanJson = `${JSON.stringify(scan, null, 2)}\n`;
    const analysisJson = `${JSON.stringify(analysis, null, 2)}\n`;
    await writeFile(scanPath, scanJson, "utf8");
    await writeFile(analysisPath, analysisJson, "utf8");

    const result = await runAccessibilityReport([
      scanPath,
      "--analysis",
      analysisPath,
      "--output",
      outputPath,
    ]);
    const html = await readFile(outputPath, "utf8");

    assert.equal(result.violations, 1);
    assert.equal(result.analyzedViolations, 1);
    assert.match(html, /Accessibility findings/);
    assert.match(html, /AI-generated overview/);
    assert.match(html, /Images need equivalent text/);
    assert.match(html, /WCAG 2\.1 SC 1\.1\.1 Non-text Content \(high confidence\)/);
    assert.match(html, /axe-core:<\/strong> 4\.14\.0/);
    assert.match(html, /@media print/);
    assert.equal(await readFile(scanPath, "utf8"), scanJson);
    assert.equal(await readFile(analysisPath, "utf8"), analysisJson);
  } finally {
    if (previousApiKey === undefined) {
      delete process.env.OPENAI_API_KEY;
    } else {
      process.env.OPENAI_API_KEY = previousApiKey;
    }
    await rm(directory, { recursive: true, force: true });
  }
});

test("generates a useful scan-only report when AI analysis is missing", async () => {
  const directory = await mkdtemp(join(tmpdir(), "a11y-report-missing-analysis-"));
  try {
    const scanPath = join(directory, "scan.json");
    const outputPath = join(directory, "report.html");
    await writeFile(scanPath, JSON.stringify(scanReport([violation()])), "utf8");
    const result = await runAccessibilityReport([scanPath, "--output", outputPath]);
    const html = await readFile(outputPath, "utf8");
    assert.equal(result.analyzedViolations, 0);
    assert.match(html, /No AI analysis file was available/);
    assert.match(html, /Images must have alternative text/);
    assert.match(html, /Not provided in the AI analysis/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("generates an empty report when the scan has no violations", () => {
  const scan = scanReport([]);
  const html = render(scan, []);
  assert.deepEqual(summarizeAccessibilityReport(scan), {
    violations: 0,
    affectedElements: 0,
    severity: { critical: 0, serious: 0, moderate: 0, minor: 0, unknown: 0 },
  });
  assert.match(html, /No axe-core violations were recorded/);
  assert.match(html, /Total violations<\/span><strong>0/);
});

test("uses partial AI analysis only for matching source violations", async () => {
  const directory = await mkdtemp(join(tmpdir(), "a11y-report-partial-analysis-"));
  try {
    const scanPath = join(directory, "scan.json");
    const analysisPath = join(directory, "analysis.json");
    const outputPath = join(directory, "report.html");
    await writeFile(
      scanPath,
      JSON.stringify(scanReport([violation("image-alt"), violation("label", "serious")])),
      "utf8",
    );
    await writeFile(analysisPath, JSON.stringify({ issues: [analysisFor()] }), "utf8");

    const result = await runAccessibilityReport([
      scanPath,
      "--analysis",
      analysisPath,
      "--output",
      outputPath,
    ]);
    const html = await readFile(outputPath, "utf8");
    assert.equal(result.violations, 2);
    assert.equal(result.analyzedViolations, 1);
    assert.match(html, /AI-generated interpretations cover 1 of 2 axe-core violations/);
    assert.match(html, /<p class="eyebrow">label<\/p>/);
    assert.match(html, /No WCAG criterion or mapping confidence supplied by the AI analysis/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("rejects invalid scan JSON and does not create an output file", async () => {
  const directory = await mkdtemp(join(tmpdir(), "a11y-report-invalid-"));
  try {
    const inputPath = join(directory, "invalid.json");
    const outputPath = join(directory, "report.html");
    await writeFile(inputPath, "{ this is not JSON", "utf8");
    await assert.rejects(runAccessibilityReport([inputPath, "--output", outputPath]), SourceReportValidationError);
    await assert.rejects(readFile(outputPath, "utf8"), (error: NodeJS.ErrnoException) => error.code === "ENOENT");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("escapes untrusted scan and AI text and rejects unsafe link protocols", () => {
  const maliciousViolation = violation();
  maliciousViolation.description = '<script>alert("scan")</script>';
  maliciousViolation.helpUrl = "javascript:alert(1)";
  const node = (maliciousViolation.nodes as Array<Record<string, unknown>>)[0];
  node.html = '<img src=x onerror="alert(1)">';
  node.target = ['#x"><script>alert(2)</script>'];
  const maliciousAnalysis = analysisFor();
  maliciousAnalysis.title = '<svg onload="alert(3)">title</svg>';
  maliciousAnalysis.explanation = "</p><script>alert('ai')</script>";
  maliciousAnalysis.evidenceReferences[0].selector = [...(node.target as string[])];

  const html = render(scanReport([maliciousViolation]), [maliciousAnalysis]);
  assert.match(html, /&lt;script&gt;alert\(&quot;scan&quot;\)&lt;\/script&gt;/);
  assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
  assert.match(html, /&lt;svg onload=&quot;alert\(3\)&quot;&gt;title&lt;\/svg&gt;/);
  assert.match(html, /&lt;\/p&gt;&lt;script&gt;alert\(&#39;ai&#39;\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>|<svg|href="javascript:/i);
});

test("counts violations by axe severity and affected nodes", () => {
  const scan = scanReport([
    violation("critical-rule", "critical"),
    violation("serious-rule", "serious"),
    violation("moderate-rule", "moderate"),
    violation("minor-rule", "minor"),
    violation("unknown-rule", null),
  ]);
  const summary = summarizeAccessibilityReport(scan);
  assert.deepEqual(summary, {
    violations: 5,
    affectedElements: 5,
    severity: { critical: 1, serious: 1, moderate: 1, minor: 1, unknown: 1 },
  });
  const html = render(scan, []);
  assert.match(html, /Critical<\/span><strong>1/);
  assert.match(html, /Serious<\/span><strong>1/);
  assert.match(html, /Moderate<\/span><strong>1/);
  assert.match(html, /Minor<\/span><strong>1/);
  assert.match(html, /Unclassified<\/span><strong>1/);
});

test("preserves WCAG criterion and mapping confidence from the matching analysis", () => {
  const html = render(scanReport([violation()]), [analysisFor()]);
  assert.match(html, /WCAG 2\.1 SC 1\.1\.1 Non-text Content/);
  assert.match(html, /high confidence/);
  assert.match(html, /The axe rule maps to the non-text content requirement\./);
});

test("ignores incomplete and stale analyses while retaining valid matching issues", () => {
  const scan = scanReport([violation()]);
  const stale = analysisFor("not-a-source-rule");
  const wrongEvidence = analysisFor();
  wrongEvidence.evidenceReferences[0].selector = ["#invented"];
  const html = render(scan, [stale, wrongEvidence]);
  assert.match(html, /No usable AI analyses were available/);
  assert.doesNotMatch(html, /Images need equivalent text/);
});
