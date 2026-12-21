#!/usr/bin/env node

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, extname, resolve } from "node:path";
import { isCliEntry } from "./cli-entry.js";
import {
  accessibilityIssueAnalysisSchema,
  flagUnsupportedMappingForManualReview,
  readSourceAccessibilityReport,
  sameSelector,
  validateWcagMapping,
  type AccessibilityIssueAnalysis,
  type SourceAccessibilityReport,
  type SourceViolation,
} from "./a11y-analysis.js";

const SEVERITY_ORDER = ["critical", "serious", "moderate", "minor", "unknown"] as const;
type Severity = (typeof SEVERITY_ORDER)[number];

interface AnalysisData {
  issues: Map<string, AccessibilityIssueAnalysis>;
  status: "available" | "missing" | "invalid";
  droppedEntries?: number;
}

export interface ReportSummary {
  violations: number;
  affectedElements: number;
  severity: Record<Severity, number>;
}

function escapeHtml(value: unknown): string {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function severityFor(impact: string | null | undefined): Severity {
  return impact !== null && impact !== undefined && SEVERITY_ORDER.includes(impact as Severity)
    ? (impact as Severity)
    : "unknown";
}

export function summarizeAccessibilityReport(
  report: SourceAccessibilityReport,
): ReportSummary {
  const severity: ReportSummary["severity"] = {
    critical: 0,
    serious: 0,
    moderate: 0,
    minor: 0,
    unknown: 0,
  };

  let affectedElements = 0;
  for (const violation of report.results.violations) {
    severity[severityFor(violation.impact)] += 1;
    affectedElements += violation.nodes.length;
  }

  return {
    violations: report.results.violations.length,
    affectedElements,
    severity,
  };
}

function issueHasSourceEvidence(
  issue: AccessibilityIssueAnalysis,
  violation: SourceViolation,
): boolean {
  return issue.evidenceReferences.every((reference) => {
    const node = violation.nodes[reference.nodeIndex];
    return (
      node !== undefined &&
      sameSelector(node.target, reference.selector)
    );
  });
}

function parseAnalysis(value: unknown, report: SourceAccessibilityReport): AnalysisData {
  if (typeof value !== "object" || value === null || !Array.isArray((value as { issues?: unknown }).issues)) {
    return { issues: new Map(), status: "invalid", droppedEntries: 0 };
  }

  const sourceByRuleId = new Map(
    report.results.violations.map((violation) => [violation.id, violation]),
  );
  const issues = new Map<string, AccessibilityIssueAnalysis>();
  let droppedEntries = 0;
  for (const rawIssue of (value as { issues: unknown[] }).issues) {
    const parsed = accessibilityIssueAnalysisSchema.safeParse(rawIssue);
    if (!parsed.success) {
      droppedEntries += 1;
      continue;
    }
    const issue = parsed.data;
    const source = sourceByRuleId.get(issue.ruleId);
    if (source === undefined || !issueHasSourceEvidence(issue, source) || issues.has(issue.ruleId)) {
      droppedEntries += 1;
      continue;
    }
    issues.set(
      issue.ruleId,
      flagUnsupportedMappingForManualReview(issue, source.tags ?? []),
    );
  }

  const status = issues.size === 0 && report.results.violations.length > 0
    ? "invalid"
    : issues.size === 0 && droppedEntries > 0
      ? "invalid"
      : "available";
  return { issues, status, droppedEntries };
}

function filterMatchingAnalyses(
  report: SourceAccessibilityReport,
  candidates: Map<string, AccessibilityIssueAnalysis>,
): Map<string, AccessibilityIssueAnalysis> {
  const sourceByRuleId = new Map(
    report.results.violations.map((violation) => [violation.id, violation]),
  );
  const matching = new Map<string, AccessibilityIssueAnalysis>();
  for (const [ruleId, candidate] of candidates) {
    const parsed = accessibilityIssueAnalysisSchema.safeParse(candidate);
    const source = sourceByRuleId.get(ruleId);
    if (
      parsed.success &&
      parsed.data.ruleId === ruleId &&
      source !== undefined &&
      issueHasSourceEvidence(parsed.data, source)
    ) {
      matching.set(
        ruleId,
        flagUnsupportedMappingForManualReview(parsed.data, source.tags ?? []),
      );
    }
  }
  return matching;
}

async function loadAnalysis(
  path: string | undefined,
  report: SourceAccessibilityReport,
  required = false,
): Promise<AnalysisData> {
  if (path === undefined) {
    return { issues: new Map(), status: "missing", droppedEntries: 0 };
  }

  let content: string;
  try {
    content = await readFile(path, "utf8");
  } catch {
    if (required) {
      throw new Error(`The requested AI analysis file could not be read: ${path}`);
    }
    return { issues: new Map(), status: "missing", droppedEntries: 0 };
  }

  try {
    return parseAnalysis(JSON.parse(content) as unknown, report);
  } catch {
    return { issues: new Map(), status: "invalid", droppedEntries: 0 };
  }
}

function safeHttpUrl(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? value : undefined;
  } catch {
    return undefined;
  }
}

function priorityRank(priority: AccessibilityIssueAnalysis["priority"]): number {
  return { critical: 0, high: 1, medium: 2, low: 3 }[priority];
}

function sortViolations(
  violations: SourceViolation[],
  analyses: Map<string, AccessibilityIssueAnalysis>,
): SourceViolation[] {
  return [...violations].sort((left, right) => {
    const severityDifference =
      SEVERITY_ORDER.indexOf(severityFor(left.impact)) -
      SEVERITY_ORDER.indexOf(severityFor(right.impact));
    if (severityDifference !== 0) {
      return severityDifference;
    }
    const leftPriority = analyses.get(left.id)?.priority;
    const rightPriority = analyses.get(right.id)?.priority;
    return (
      (leftPriority === undefined ? 4 : priorityRank(leftPriority)) -
      (rightPriority === undefined ? 4 : priorityRank(rightPriority))
    );
  });
}

function sortedViolations(
  report: SourceAccessibilityReport,
  analyses: Map<string, AccessibilityIssueAnalysis>,
): SourceViolation[] {
  return sortViolations(report.results.violations, analyses);
}

function severityLabel(severity: Severity): string {
  return severity === "unknown" ? "Unclassified" : severity[0].toUpperCase() + severity.slice(1);
}

function renderSeverityCounts(summary: ReportSummary): string {
  return SEVERITY_ORDER.map(
    (severity) => `<li><span>${severityLabel(severity)}</span><strong>${summary.severity[severity]}</strong></li>`,
  ).join("\n");
}

function renderPriorityFindings(violations: SourceViolation[], analyses: Map<string, AccessibilityIssueAnalysis>): string {
  const priorityViolations = violations.filter(
    ({ impact }) => impact === "critical" || impact === "serious",
  );
  if (priorityViolations.length === 0) {
    return `<p>No critical or serious axe-core violations were recorded in this scan.</p>`;
  }

  return `<ol class="priority-list">${priorityViolations
    .map((violation) => {
      const issue = analyses.get(violation.id);
      const title = issue?.title ?? violation.help ?? violation.id;
      const explanation = issue?.explanation ?? violation.description ?? "No additional explanation was supplied.";
      const explanationLabel = issue === undefined ? "Axe description" : "AI interpretation";
      return `<li><a href="#finding-${violations.indexOf(violation)}">${escapeHtml(title)}</a><span class="badge severity-${severityFor(violation.impact)}">${escapeHtml(severityLabel(severityFor(violation.impact)))}</span><p><strong>${explanationLabel}:</strong> ${escapeHtml(explanation)}</p></li>`;
    })
    .join("\n")}</ol>`;
}

function renderNode(node: SourceViolation["nodes"][number], index: number): string {
  const selector = node.target.length === 0
    ? "Selector not provided"
    : node.target.map((part) => Array.isArray(part) ? part.join(" → ") : part).join(" → ");
  return `<li class="element-item">
    <h4>Affected element ${index + 1}</h4>
    <p><strong>Selector:</strong> <code>${escapeHtml(selector)}</code></p>
    ${node.html === undefined ? "" : `<p><strong>HTML snippet:</strong></p><pre><code>${escapeHtml(node.html)}</code></pre>`}
    ${node.failureSummary == null ? "" : `<p><strong>Axe failure summary:</strong> ${escapeHtml(node.failureSummary)}</p>`}
  </li>`;
}

function renderFinding(
  violation: SourceViolation,
  index: number,
  analysis: AccessibilityIssueAnalysis | undefined,
): string {
  const severity = severityFor(violation.impact);
  const title = analysis?.title ?? violation.help ?? violation.id;
  const description = violation.description ?? "No axe-core description was supplied.";
  const criterion = analysis?.wcagMapping.criterion;
  const mappingValidation = analysis === undefined
    ? undefined
    : validateWcagMapping(analysis.wcagMapping, violation.tags ?? []);
  const criterionText = analysis === undefined
    ? "No WCAG criterion or mapping confidence supplied by the AI analysis"
    : criterion === null
      ? `No WCAG criterion identified (${analysis.wcagMapping.confidence} confidence)`
      : `${criterion} (${analysis.wcagMapping.confidence} confidence)`;
  const mappingExplanation = analysis?.wcagMapping.explanation;
  const mappingReviewText = mappingValidation === undefined
    ? undefined
    : mappingValidation.status === "source_tag_match"
      ? `Axe source tag match: ${mappingValidation.matchingTags.join(", ")}. This does not establish that the criterion applies to the page.`
      : mappingValidation.status === "unmapped"
        ? "No WCAG criterion was identified; manual review is required."
        : "This WCAG mapping is not corroborated by the source axe tags; manual review is required.";
  const impactText = analysis?.potentialUserImpact ?? "Not provided in the AI analysis; assess the impact in context.";
  const remediation = analysis?.suggestedRemediation ?? "No AI-generated remediation suggestion is available; review the axe-core rule guidance.";
  const interpretation = analysis?.explanation;
  const helpUrl = safeHttpUrl(violation.helpUrl);

  return `<article class="finding" id="finding-${index}">
    <header class="finding-header">
      <div><p class="eyebrow">${escapeHtml(violation.id)}</p><h3>${escapeHtml(title)}</h3></div>
      <span class="badge severity-${severity}">${escapeHtml(severityLabel(severity))}</span>
    </header>
    <dl class="finding-facts">
      <div><dt>Axe description</dt><dd>${escapeHtml(description)}</dd></div>
      <div><dt>${analysis === undefined ? "Potential user impact" : "Potential user impact (AI interpretation)"}</dt><dd>${escapeHtml(impactText)}</dd></div>
      <div><dt>${analysis === undefined ? "WCAG mapping" : "WCAG mapping (AI interpretation)"}</dt><dd>${escapeHtml(criterionText)}${mappingExplanation === undefined ? "" : `<p class="supporting-text">${escapeHtml(mappingExplanation)}</p>`}</dd></div>
      ${analysis === undefined ? "" : `<div><dt>AI-assigned priority</dt><dd>${escapeHtml(analysis.priority)}</dd></div>`}
      ${mappingReviewText === undefined ? "" : `<div><dt>WCAG mapping validation</dt><dd>${escapeHtml(mappingReviewText)}</dd></div>`}
      ${analysis === undefined ? "" : `<div><dt>Verification</dt><dd>${escapeHtml(analysis.verification.status === "needs_manual_review" ? "Manual review required" : "AI marked automatically detected")}: ${escapeHtml(analysis.verification.reason)}</dd></div>`}
      <div><dt>${analysis === undefined ? "Suggested remediation" : "Suggested remediation (AI interpretation)"}</dt><dd>${escapeHtml(remediation)}</dd></div>
      ${violation.help === undefined ? "" : `<div><dt>Axe rule guidance</dt><dd>${escapeHtml(violation.help)}</dd></div>`}
      ${interpretation === undefined ? "" : `<div class="ai-interpretation"><dt>AI interpretation</dt><dd>${escapeHtml(interpretation)}</dd></div>`}
    </dl>
    <section class="elements"><h4>Affected elements <span>(${violation.nodes.length})</span></h4>
      ${violation.nodes.length === 0 ? "<p>No element evidence was supplied.</p>" : `<ol>${violation.nodes.map(renderNode).join("\n")}</ol>`}
    </section>
    ${helpUrl === undefined ? "" : `<p class="rule-link"><a href="${escapeHtml(helpUrl)}" rel="noreferrer">Axe rule guidance</a></p>`}
  </article>`;
}

function renderAiOverview(
  violations: SourceViolation[],
  analyses: Map<string, AccessibilityIssueAnalysis>,
  status: AnalysisData["status"],
): string {
  const ordered = sortViolations(violations, analyses);
  const featured = ordered
    .map((violation) => analyses.get(violation.id))
    .find((issue): issue is AccessibilityIssueAnalysis => issue !== undefined);

  if (featured === undefined) {
    const reason = status === "missing"
      ? "No AI analysis file was available."
      : "No usable AI analyses were available.";
    return `<p>${escapeHtml(reason)} The detailed findings below are based on axe-core scan data.</p>`;
  }

  const manualReview = [...analyses.values()].filter(
    (issue) => issue.verification.status === "needs_manual_review",
  ).length;
  const reviewFindingPhrase = manualReview === 1
    ? "1 interpreted finding requires manual review"
    : `${manualReview} interpreted findings require manual review`;
  return `<p>AI-generated interpretations cover ${analyses.size} of ${violations.length} axe-core violations. The highest-ranked available interpretation is: “${escapeHtml(featured.explanation)}” ${reviewFindingPhrase}.</p>`;
}

function renderRecommendations(summary: ReportSummary): string {
  const urgent = summary.severity.critical + summary.severity.serious;
  const next = summary.severity.moderate + summary.severity.minor;
  return `<ol class="recommendations-list">
    <li><strong>Address the highest impact findings first.</strong> ${urgent} critical or serious finding${urgent === 1 ? "" : "s"} ${urgent === 1 ? "is" : "are"} recorded. Review each suggested remediation with the people responsible for the affected code.</li>
    <li><strong>Plan the remaining fixes.</strong> ${next} moderate or minor finding${next === 1 ? "" : "s"} ${next === 1 ? "is" : "are"} recorded. Estimate implementation effort in the context of the site; effort estimates are not available in the scan data.</li>
    <li><strong>Verify fixes with people and tools.</strong> Manually check the affected page, including keyboard and assistive technology use where relevant, then run a fresh automated scan.</li>
  </ol>`;
}

/** Builds a self-contained HTML document from the existing scan and optional AI analysis data. */
export function createAccessibilityHtmlReport(
  report: SourceAccessibilityReport,
  analysis: AnalysisData,
  generatedAt = new Date().toISOString(),
): string {
  const summary = summarizeAccessibilityReport(report);
  const matchingAnalyses = filterMatchingAnalyses(report, analysis.issues);
  const ordered = sortedViolations(report, matchingAnalyses);
  const findings = ordered.length === 0
    ? "<p>No axe-core violations were recorded for this scan.</p>"
    : ordered.map((violation, index) => renderFinding(violation, index, matchingAnalyses.get(violation.id))).join("\n");
  const scanDate = escapeHtml(report.metadata.scannedAt);
  const scanUrl = escapeHtml(report.metadata.finalUrl);
  const safeScanUrl = safeHttpUrl(report.metadata.finalUrl);
  const scanUrlDisplay = safeScanUrl === undefined
    ? scanUrl
    : `<a href="${escapeHtml(safeScanUrl)}" rel="noreferrer">${scanUrl}</a>`;
  const targetUrl = escapeHtml(report.metadata.targetUrl);
  const scanWarnings = report.metadata.warnings ?? [];
  const warningSection = scanWarnings.length === 0
    ? ""
    : `<section class="report-section" aria-labelledby="warnings-title"><h2 id="warnings-title">Request warnings</h2><p>Some page requests were blocked or could not be completed. Review these warnings when interpreting the scan.</p><ul>${scanWarnings.map((warning) => `<li>${escapeHtml(warning)}</li>`).join("\n")}</ul></section>`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Accessibility findings — ${scanUrl}</title>
  <style>
    :root { color-scheme: light; --ink: #17212b; --muted: #526170; --line: #d7dfe7; --paper: #fff; --wash: #f3f6f9; --navy: #14324b; --critical: #8f1838; --serious: #a53d12; --moderate: #775600; --minor: #325d78; }
    * { box-sizing: border-box; }
    body { margin: 0; background: var(--wash); color: var(--ink); font: 16px/1.55 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    main { max-width: 1080px; margin: 0 auto; padding: 2.5rem 1.25rem 4rem; }
    h1, h2, h3, h4, p { margin-top: 0; }
    h1 { font-size: clamp(2rem, 5vw, 3rem); line-height: 1.1; margin-bottom: .75rem; }
    h2 { color: var(--navy); font-size: 1.5rem; margin-bottom: 1rem; }
    h3 { font-size: 1.25rem; margin-bottom: 0; overflow-wrap: anywhere; }
    a { color: #075a8c; text-underline-offset: .15em; }
    .report-header { background: var(--navy); color: #fff; border-radius: 1rem; padding: clamp(1.5rem, 5vw, 3rem); margin-bottom: 1.5rem; }
    .report-header h1 { color: #fff; }
    .report-header a { color: #c9e8ff; overflow-wrap: anywhere; }
    .report-header p { margin-bottom: .4rem; }
    .eyebrow { color: var(--muted); font-size: .78rem; font-weight: 750; letter-spacing: .08em; margin-bottom: .35rem; text-transform: uppercase; }
    .report-header .eyebrow { color: #c9d8e6; }
    .report-section, .finding { background: var(--paper); border: 1px solid var(--line); border-radius: .75rem; padding: clamp(1.1rem, 3vw, 1.6rem); margin-bottom: 1.25rem; }
    .metrics { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: .75rem; margin: 1rem 0 1.25rem; }
    .metric { background: var(--wash); border-radius: .6rem; padding: 1rem; }
    .metric span, .metric strong { display: block; }
    .metric span { color: var(--muted); font-size: .88rem; }
    .metric strong { font-size: 1.7rem; }
    .severity-counts { display: grid; grid-template-columns: repeat(auto-fit, minmax(125px, 1fr)); gap: .5rem; list-style: none; margin: 0; padding: 0; }
    .severity-counts li { display: flex; justify-content: space-between; gap: .5rem; background: var(--wash); padding: .55rem .7rem; border-radius: .4rem; }
    .priority-list { padding-left: 1.4rem; }
    .priority-list li { margin: .9rem 0; padding-left: .2rem; }
    .priority-list li p { margin: .4rem 0 0; }
    .badge { display: inline-block; border-radius: 999px; padding: .2rem .65rem; font-size: .78rem; font-weight: 750; white-space: nowrap; }
    .severity-critical { color: #fff; background: var(--critical); }
    .severity-serious { color: #fff; background: var(--serious); }
    .severity-moderate { color: #fff; background: var(--moderate); }
    .severity-minor { color: #fff; background: var(--minor); }
    .severity-unknown { color: var(--ink); background: #e2e8ee; }
    .finding-header { display: flex; justify-content: space-between; align-items: flex-start; gap: 1rem; border-bottom: 1px solid var(--line); padding-bottom: 1rem; margin-bottom: 1rem; }
    .finding-facts { margin: 0; }
    .finding-facts > div { padding: .75rem 0; border-bottom: 1px solid #e8edf2; }
    .finding-facts dt { color: var(--muted); font-size: .86rem; font-weight: 700; margin-bottom: .2rem; }
    .finding-facts dd { margin: 0; overflow-wrap: anywhere; }
    .supporting-text { color: var(--muted); margin: .35rem 0 0; font-size: .92rem; }
    .ai-interpretation { background: #f3f7fc; padding-left: .8rem !important; border-left: 3px solid #6386a5; }
    .elements { margin-top: 1.25rem; }
    .elements h4 { margin-bottom: .5rem; }
    .elements ol { padding-left: 1.25rem; margin-bottom: 0; }
    .element-item { padding: .75rem 0; border-top: 1px solid #e8edf2; }
    .element-item h4 { font-size: 1rem; }
    code, pre { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
    code { overflow-wrap: anywhere; }
    pre { max-width: 100%; overflow-x: auto; white-space: pre-wrap; overflow-wrap: anywhere; background: #f1f4f7; border-radius: .4rem; padding: .75rem; font-size: .86rem; }
    .recommendations-list li { margin: .8rem 0; }
    .limitations { border-left: 4px solid #657687; }
    .report-footer { color: var(--muted); font-size: .9rem; padding: .5rem .25rem; }
    @media (max-width: 560px) { main { padding: 1rem .7rem 2rem; } .finding-header { flex-direction: column; } .finding-header .badge { align-self: flex-start; } }
    @media print { body { background: #fff; font-size: 11pt; } main { max-width: none; padding: 0; } .report-header, .report-section, .finding { box-shadow: none; break-inside: avoid; } .report-header { background: #fff; color: var(--ink); border: 2px solid var(--navy); } .report-header h1 { color: var(--navy); } .report-header .eyebrow { color: var(--muted); } a { color: inherit; text-decoration: none; } a[href]::after { content: " (" attr(href) ")"; font-size: .8em; overflow-wrap: anywhere; } .finding { break-inside: auto; } .element-item, .finding-facts > div { break-inside: avoid; } }
  </style>
</head>
<body>
  <main>
    <header class="report-header">
      <p class="eyebrow">Accessibility scan report</p>
      <h1>Accessibility findings</h1>
      <p><strong>Scanned website:</strong> ${scanUrlDisplay}</p>
      <p><strong>Requested URL:</strong> ${targetUrl}</p>
      <p><strong>Scan date and time:</strong> <time datetime="${scanDate}">${scanDate}</time></p>
      <p><strong>Report generated:</strong> <time datetime="${escapeHtml(generatedAt)}">${escapeHtml(generatedAt)}</time></p>
      <p><strong>Scanner:</strong> ${escapeHtml(report.metadata.tool)} ${escapeHtml(report.metadata.toolVersion)} · <strong>axe-core:</strong> ${escapeHtml(report.metadata.axeVersion)}</p>
    </header>

    <section class="report-section" aria-labelledby="summary-title">
      <h2 id="summary-title">Executive summary</h2>
      <div class="metrics">
        <div class="metric"><span>Total violations</span><strong>${summary.violations}</strong></div>
        <div class="metric"><span>Affected element instances</span><strong>${summary.affectedElements}</strong></div>
      </div>
      <h3>Violations by axe-core severity</h3>
      <ul class="severity-counts">${renderSeverityCounts(summary)}</ul>
      <h3 style="margin-top:1.4rem">AI-generated overview</h3>
      ${renderAiOverview(report.results.violations, matchingAnalyses, analysis.status)}
    </section>

    <section class="report-section" aria-labelledby="priority-title">
      <h2 id="priority-title">Priority findings</h2>
      <p>Critical and serious axe-core findings are listed first. Severity reflects the automated rule impact reported by axe-core.</p>
      ${renderPriorityFindings(ordered, matchingAnalyses)}
    </section>

    <section aria-labelledby="details-title">
      <h2 id="details-title">Detailed findings</h2>
      ${findings}
    </section>

    ${warningSection}

    <section class="report-section" aria-labelledby="recommendations-title">
      <h2 id="recommendations-title">Recommendations</h2>
      ${renderRecommendations(summary)}
    </section>

    <section class="report-section limitations" aria-labelledby="limitations-title">
      <h2 id="limitations-title">Limitations and verification</h2>
      <ul>
        <li>Automated axe-core testing can identify only some accessibility issues and cannot determine whether a page is accessible in every context.</li>
        <li>Axe descriptions, impact levels, selectors, and HTML snippets are automated scan data. AI-generated explanations, user impact, priority, WCAG mappings, and remediation suggestions are interpretations of that data and may be incomplete or incorrect.</li>
        <li>Manual verification is required. Review the page with relevant people, assistive technologies, and interaction methods before making accessibility or conformance claims.</li>
        <li>This report records findings from a scan and does not establish or claim WCAG conformance.</li>
      </ul>
    </section>

    <footer class="report-footer">Generated from existing scanner and optional AI analysis JSON files. This standalone report requires no external assets.</footer>
  </main>
</body>
</html>
`;
}

export function defaultAccessibilityHtmlReportPath(scanPath: string): string {
  const resolvedPath = resolve(scanPath);
  const extension = extname(resolvedPath);
  const basePath = extension === "" ? resolvedPath : resolvedPath.slice(0, -extension.length);
  return `${basePath}-accessibility-report.html`;
}

export async function writeAccessibilityHtmlReport(path: string, html: string): Promise<string> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, html, { encoding: "utf8", flag: "wx" });
  return path;
}

function parseArguments(args: string[]): { scanPath: string; analysisPath?: string; outputPath?: string } {
  let scanPath: string | undefined;
  let analysisPath: string | undefined;
  let outputPath: string | undefined;

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--analysis" || argument === "--output") {
      const value = args[index + 1];
      if (value === undefined || value.startsWith("--")) {
        throw new Error(`Missing value for ${argument}.`);
      }
      if (argument === "--analysis") {
        analysisPath = value;
      } else {
        outputPath = value;
      }
      index += 1;
    } else if (argument.startsWith("--")) {
      throw new Error(`Unknown option: ${argument}`);
    } else if (scanPath === undefined) {
      scanPath = argument;
    } else {
      throw new Error("Only one scan JSON path may be provided.");
    }
  }

  if (scanPath === undefined) {
    throw new Error("Usage: npm run report:a11y -- <scan.json> [--analysis <analysis.json>] [--output <report.html>]");
  }
  return { scanPath, analysisPath, outputPath };
}

export interface AccessibilityReportRunResult {
  outputPath: string;
  violations: number;
  analyzedViolations: number;
}

/** Generates HTML only. It never launches a browser, calls an AI provider, or changes the JSON inputs. */
export async function runAccessibilityReport(args: string[]): Promise<AccessibilityReportRunResult> {
  const options = parseArguments(args);
  const scanPath = resolve(options.scanPath);
  const source = await readSourceAccessibilityReport(scanPath);
  const analysisPath = options.analysisPath === undefined
    ? defaultAnalysisPath(scanPath)
    : resolve(options.analysisPath);
  const outputPath = resolve(options.outputPath ?? defaultAccessibilityHtmlReportPath(scanPath));
  if (outputPath === scanPath || outputPath === analysisPath) {
    throw new Error("HTML output path must differ from the scan and analysis JSON paths.");
  }

  const analysis = await loadAnalysis(analysisPath, source, options.analysisPath !== undefined);
  const html = createAccessibilityHtmlReport(source, analysis);
  await writeAccessibilityHtmlReport(outputPath, html);

  if (analysis.status === "missing") {
    console.warn(`AI analysis was not found or could not be read at ${analysisPath}; generating a report from scan data only.`);
  } else if (analysis.status === "invalid") {
    console.warn(`AI analysis at ${analysisPath} is invalid; generating a report from scan data and any valid analysis entries.`);
  }
  if ((analysis.droppedEntries ?? 0) > 0) {
    console.warn(`Ignored ${analysis.droppedEntries} invalid or unmatched AI analysis entr${analysis.droppedEntries === 1 ? "y" : "ies"}.`);
  }
  const result = {
    outputPath,
    violations: source.results.violations.length,
    analyzedViolations: analysis.issues.size,
  };
  console.log(`Accessibility HTML report generated: ${result.outputPath}`);
  console.log(`Violations: ${result.violations}; AI analyses included: ${result.analyzedViolations}`);
  return result;
}

function defaultAnalysisPath(scanPath: string): string {
  const extension = extname(scanPath);
  const basePath = extension === ".json" ? scanPath.slice(0, -extension.length) : scanPath;
  return `${basePath}-analysis.json`;
}

if (isCliEntry(import.meta.url, process.argv[1])) {
  runAccessibilityReport(process.argv.slice(2)).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Accessibility report generation failed: ${message}`);
    process.exitCode = 1;
  });
}
