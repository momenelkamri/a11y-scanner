import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, extname, resolve } from "node:path";
import { z } from "zod";

const evidenceNodeSchema = z
  .object({
    target: z.array(z.union([z.string(), z.array(z.string())])),
    html: z.string().optional(),
    failureSummary: z.string().nullable().optional(),
  })
  .passthrough();

const sourceViolationSchema = z
  .object({
    id: z.string().min(1),
    description: z.string().optional(),
    help: z.string().optional(),
    helpUrl: z.string().optional(),
    impact: z.string().nullable().optional(),
    tags: z.array(z.string()).optional(),
    nodes: z.array(evidenceNodeSchema).min(1),
  })
  .passthrough();

/** The persisted Phase 2 report shape required by the analysis command. */
export const sourceAccessibilityReportSchema = z
  .object({
    metadata: z
      .object({
        targetUrl: z.string().min(1),
        finalUrl: z.string().min(1),
        scannedAt: z.string().min(1),
        tool: z.literal("accessibility-scanner"),
        toolVersion: z.string().min(1),
        axeVersion: z.string().min(1),
        durationMs: z.number().nonnegative(),
        warnings: z.array(z.string()).optional(),
      })
      .passthrough(),
    summary: z
      .object({
        violations: z.number().int().nonnegative(),
        passes: z.number().int().nonnegative(),
        incomplete: z.number().int().nonnegative(),
        inapplicable: z.number().int().nonnegative(),
      })
      .passthrough(),
    results: z
      .object({
        violations: z.array(sourceViolationSchema),
        passes: z.array(z.unknown()),
        incomplete: z.array(z.unknown()),
        inapplicable: z.array(z.unknown()),
      })
      .passthrough(),
  })
  .passthrough();

export type SourceAccessibilityReport = z.infer<typeof sourceAccessibilityReportSchema>;
export type SourceViolation = z.infer<typeof sourceViolationSchema>;
export type SelectorPart = string | string[];

export interface AnalysisEvidenceNode {
  nodeIndex: number;
  selector: SelectorPart[];
  html?: string;
  failureSummary?: string | null;
}

/** The intentionally small evidence payload supplied to an analysis provider. */
export interface AnalysisInputViolation {
  ruleId: string;
  description?: string;
  help?: string;
  helpUrl?: string;
  impact?: string | null;
  tags: string[];
  wcagTags: string[];
  nodes: AnalysisEvidenceNode[];
}

export const accessibilityIssueAnalysisSchema = z.object({
  ruleId: z.string().min(1),
  title: z.string().min(1),
  explanation: z.string().min(1),
  potentialUserImpact: z.string().min(1),
  suggestedRemediation: z.string().min(1),
  wcagMapping: z.object({
    criterion: z.string().min(1).nullable(),
    confidence: z.enum(["high", "medium", "low"]),
    explanation: z.string().min(1),
  }),
  priority: z.enum(["critical", "high", "medium", "low"]),
  verification: z.object({
    status: z.enum(["automatically_detected", "needs_manual_review"]),
    reason: z.string().min(1),
  }),
  evidenceReferences: z
    .array(
      z.object({
        nodeIndex: z.number().int().nonnegative(),
        selector: z.array(z.union([z.string(), z.array(z.string())])),
      }),
    )
    .min(1),
});

export type AccessibilityIssueAnalysis = z.infer<typeof accessibilityIssueAnalysisSchema>;

export const accessibilityAnalysisBatchSchema = z.object({
  issues: z.array(accessibilityIssueAnalysisSchema),
});

export interface AccessibilityAnalysisReport {
  metadata: {
    sourceReport: string;
    analyzedAt: string;
    provider: string;
    model: string;
  };
  summary: {
    sourceViolations: number;
    analyzedViolations: number;
    requiresManualReview: number;
  };
  issues: AccessibilityIssueAnalysis[];
}

export class SourceReportValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceReportValidationError";
  }
}

export class AnalysisResponseValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AnalysisResponseValidationError";
  }
}

function formatZodIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.length === 0 ? "report" : issue.path.join(".")}: ${issue.message}`)
    .join("; ");
}

/** Validates a Phase 2 report without modifying the parsed source object. */
export function parseSourceAccessibilityReport(value: unknown): SourceAccessibilityReport {
  const parsed = sourceAccessibilityReportSchema.safeParse(value);
  if (!parsed.success) {
    throw new SourceReportValidationError(
      `Input report does not match the accessibility scanner format: ${formatZodIssues(parsed.error)}`,
    );
  }

  const report = parsed.data;
  for (const category of ["violations", "passes", "incomplete", "inapplicable"] as const) {
    if (report.summary[category] !== report.results[category].length) {
      throw new SourceReportValidationError(
        `Input report summary.${category} does not match results.${category}.`,
      );
    }
  }

  const seenRuleIds = new Set<string>();
  for (const violation of report.results.violations) {
    if (seenRuleIds.has(violation.id)) {
      throw new SourceReportValidationError(
        `Input report contains the rule ID '${violation.id}' more than once.`,
      );
    }
    seenRuleIds.add(violation.id);
  }

  return report;
}

/** Reads and validates a JSON report before any model configuration or call. */
export async function readSourceAccessibilityReport(
  reportPath: string,
): Promise<SourceAccessibilityReport> {
  let content: string;
  try {
    content = await readFile(reportPath, "utf8");
  } catch (error) {
    const code = error instanceof Error && "code" in error ? String(error.code) : undefined;
    if (code === "ENOENT") {
      throw new SourceReportValidationError(`Input report was not found: ${reportPath}`);
    }
    throw new SourceReportValidationError(`Unable to read input report '${reportPath}'.`);
  }

  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch {
    throw new SourceReportValidationError(`Input report is not valid JSON: ${reportPath}`);
  }

  return parseSourceAccessibilityReport(json);
}

/** Extracts only scanner evidence that can support interpretation of violations. */
export function extractAnalysisInput(
  report: SourceAccessibilityReport,
): AnalysisInputViolation[] {
  return report.results.violations.map((violation) => {
    const tags = violation.tags ?? [];
    return {
      ruleId: violation.id,
      description: violation.description,
      help: violation.help,
      helpUrl: violation.helpUrl,
      impact: violation.impact,
      tags,
      wcagTags: tags.filter((tag) => /^wcag/i.test(tag)),
      nodes: violation.nodes.map((node, nodeIndex) => ({
        nodeIndex,
        selector: [...node.target],
        ...(node.html === undefined ? {} : { html: node.html }),
        ...(node.failureSummary === undefined ? {} : { failureSummary: node.failureSummary }),
      })),
    };
  });
}

export function sameSelector(left: SelectorPart[], right: SelectorPart[]): boolean {
  return left.length === right.length && left.every((value, index) => {
    const other = right[index];
    if (typeof value === "string" || typeof other === "string") {
      return value === other;
    }
    return value.length === other.length && value.every((part, partIndex) => part === other[partIndex]);
  });
}

export interface WcagMappingValidation {
  status: "source_tag_match" | "unsupported" | "unmapped";
  criterionId: string | null;
  matchingTags: string[];
}

/**
 * Checks whether a proposed success-criterion identifier appears in the
 * source axe tags. A tag match is evidence for review, not proof of a WCAG
 * failure or of the criterion's applicability to the page.
 */
export function validateWcagMapping(
  mapping: AccessibilityIssueAnalysis["wcagMapping"],
  sourceTags: string[],
): WcagMappingValidation {
  if (mapping.criterion === null) {
    return { status: "unmapped", criterionId: null, matchingTags: [] };
  }

  const criterionMatch = mapping.criterion.match(/\bSC\s*(\d+(?:\.\d+){2})\b/i);
  if (criterionMatch === null) {
    return { status: "unsupported", criterionId: null, matchingTags: [] };
  }

  const criterionId = criterionMatch[1];
  const tagId = `wcag${criterionId.replaceAll(".", "")}`.toLowerCase();
  const matchingTags = sourceTags.filter((tag) => tag.toLowerCase() === tagId);
  return {
    status: matchingTags.length > 0 ? "source_tag_match" : "unsupported",
    criterionId,
    matchingTags,
  };
}

export function flagUnsupportedMappingForManualReview(
  issue: AccessibilityIssueAnalysis,
  sourceTags: string[],
): AccessibilityIssueAnalysis {
  const mapping = validateWcagMapping(issue.wcagMapping, sourceTags);
  if (
    mapping.status === "source_tag_match" ||
    issue.verification.status === "needs_manual_review"
  ) {
    return issue;
  }

  const reason = mapping.status === "unmapped"
    ? "No WCAG criterion was identified, so manual review is required."
    : "The WCAG criterion was not corroborated by the source axe tags and requires manual review.";
  return {
    ...issue,
    verification: {
      status: "needs_manual_review",
      reason: `${issue.verification.reason} ${reason}`,
    },
  };
}

/**
 * Ensures that model output remains a one-to-one interpretation of the source
 * violations and contains no made-up evidence locations or selectors.
 */
export function validateIssueAnalyses(
  value: unknown,
  sourceViolations: AnalysisInputViolation[],
): AccessibilityIssueAnalysis[] {
  const parsed = accessibilityAnalysisBatchSchema.safeParse({ issues: value });
  if (!parsed.success) {
    throw new AnalysisResponseValidationError(
      `The AI response does not match the required analysis schema: ${formatZodIssues(parsed.error)}`,
    );
  }

  const sourceByRuleId = new Map(sourceViolations.map((violation) => [violation.ruleId, violation]));
  if (parsed.data.issues.length !== sourceViolations.length) {
    throw new AnalysisResponseValidationError(
      `The AI response contains ${parsed.data.issues.length} analyses for ${sourceViolations.length} source violations.`,
    );
  }

  const seenRuleIds = new Set<string>();
  for (const issue of parsed.data.issues) {
    const source = sourceByRuleId.get(issue.ruleId);
    if (source === undefined) {
      throw new AnalysisResponseValidationError(
        `The AI response references a rule ID that is absent from the source report: ${issue.ruleId}.`,
      );
    }
    if (seenRuleIds.has(issue.ruleId)) {
      throw new AnalysisResponseValidationError(
        `The AI response contains more than one analysis for rule ID '${issue.ruleId}'.`,
      );
    }
    seenRuleIds.add(issue.ruleId);

    for (const reference of issue.evidenceReferences) {
      const node = source.nodes[reference.nodeIndex];
      if (node === undefined) {
        throw new AnalysisResponseValidationError(
          `The AI response references node ${reference.nodeIndex} for '${issue.ruleId}', which is not in the source report.`,
        );
      }
      if (!sameSelector(reference.selector, node.selector)) {
        throw new AnalysisResponseValidationError(
          `The AI response references a selector for '${issue.ruleId}' that does not match source node ${reference.nodeIndex}.`,
        );
      }
    }
  }

  return parsed.data.issues.map((issue) => {
    const source = sourceByRuleId.get(issue.ruleId);
    // The earlier one-to-one checks guarantee a matching source exists.
    return flagUnsupportedMappingForManualReview(issue, source?.tags ?? []);
  });
}

export function createAccessibilityAnalysisReport(
  sourceReport: string,
  provider: string,
  model: string,
  sourceViolations: AnalysisInputViolation[],
  issues: AccessibilityIssueAnalysis[],
): AccessibilityAnalysisReport {
  return {
    metadata: {
      sourceReport,
      analyzedAt: new Date().toISOString(),
      provider,
      model,
    },
    summary: {
      sourceViolations: sourceViolations.length,
      analyzedViolations: issues.length,
      requiresManualReview: issues.filter(
        (issue) => issue.verification.status === "needs_manual_review",
      ).length,
    },
    issues,
  };
}

export function defaultAccessibilityAnalysisPath(sourceReportPath: string): string {
  const resolvedPath = resolve(sourceReportPath);
  const extension = extname(resolvedPath);
  const basePath = extension === ".json" ? resolvedPath.slice(0, -extension.length) : resolvedPath;
  return `${basePath}-analysis.json`;
}

/** Writes a new report only; existing files, including source reports, are never replaced. */
export async function writeAccessibilityAnalysisReport(
  report: AccessibilityAnalysisReport,
  outputPath: string,
): Promise<string> {
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, {
    encoding: "utf8",
    flag: "wx",
  });
  return outputPath;
}
