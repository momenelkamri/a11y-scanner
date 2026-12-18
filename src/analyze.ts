#!/usr/bin/env node

import { lstat, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { isCliEntry } from "./cli-entry.js";
import {
  type AccessibilityIssueAnalysis,
  createAccessibilityAnalysisReport,
  defaultAccessibilityAnalysisPath,
  extractAnalysisInput,
  readSourceAccessibilityReport,
  validateIssueAnalyses,
  writeAccessibilityAnalysisReport,
} from "./a11y-analysis.js";
import {
  configuredOpenAiModel,
  createOpenAiAccessibilityAnalysisProvider,
  type AccessibilityAnalysisProvider,
} from "./openai-analysis-provider.js";

const DEFAULT_BATCH_SIZE = 10;

interface AnalysisCliDependencies {
  createProvider?: () => AccessibilityAnalysisProvider;
}

export interface AnalysisRunResult {
  outputPath: string;
  sourceViolations: number;
  analyzedViolations: number;
  requiresManualReview: number;
}

function usage(): string {
  return "Usage: npm run analyze:a11y -- <accessibility-report.json> [--output <analysis.json>]";
}

function parseArguments(args: string[]): { inputPath: string; outputPath?: string } {
  if (args.length === 1) {
    return { inputPath: args[0] };
  }
  if (args.length === 3 && args[1] === "--output") {
    return { inputPath: args[0], outputPath: args[2] };
  }
  throw new Error(usage());
}

function batchSize(): number {
  const rawValue = process.env.A11Y_ANALYSIS_BATCH_SIZE;
  if (rawValue === undefined) {
    return DEFAULT_BATCH_SIZE;
  }
  const value = Number(rawValue);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error("A11Y_ANALYSIS_BATCH_SIZE must be a positive integer.");
  }
  return value;
}

function batches<T>(items: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    result.push(items.slice(index, index + size));
  }
  return result;
}

function printSummary(inputPath: string, result: AnalysisRunResult): void {
  console.log("Accessibility analysis completed\n");
  console.log(`Input: ${inputPath}\n`);
  console.log(`Violations analyzed: ${result.analyzedViolations}`);
  console.log(`Requires manual review: ${result.requiresManualReview}`);
  console.log(`Analysis output: ${result.outputPath}`);
}

async function assertAnalysisOutputAvailable(outputPath: string): Promise<void> {
  await mkdir(dirname(outputPath), { recursive: true });
  try {
    await lstat(outputPath);
    throw new Error(`Analysis output already exists and will not be overwritten: ${outputPath}`);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return;
    }
    throw error;
  }
}

/** Runs analysis only; it never starts a browser scan or writes the source report. */
export async function runAccessibilityAnalysis(
  args: string[],
  dependencies: AnalysisCliDependencies = {},
): Promise<AnalysisRunResult> {
  const { inputPath, outputPath: requestedOutputPath } = parseArguments(args);
  const sourceReport = await readSourceAccessibilityReport(inputPath);
  const sourceViolations = extractAnalysisInput(sourceReport);
  const outputPath = resolve(requestedOutputPath ?? defaultAccessibilityAnalysisPath(inputPath));

  if (resolve(inputPath) === outputPath) {
    throw new Error("Analysis output path must differ from the source report path.");
  }
  await assertAnalysisOutputAvailable(outputPath);

  let issues: AccessibilityIssueAnalysis[] = [];
  let providerName = "openai";
  let model = configuredOpenAiModel();

  if (sourceViolations.length > 0) {
    const provider = dependencies.createProvider?.() ?? createOpenAiAccessibilityAnalysisProvider();
    providerName = provider.provider;
    model = provider.model;

    for (const violationBatch of batches(sourceViolations, batchSize())) {
      const responseIssues = await provider.analyze(violationBatch);
      issues = [...issues, ...validateIssueAnalyses(responseIssues, violationBatch)];
    }
  }

  const report = createAccessibilityAnalysisReport(
    inputPath,
    providerName,
    model,
    sourceViolations,
    issues,
  );
  const writtenOutputPath = await writeAccessibilityAnalysisReport(report, outputPath);
  const result = {
    outputPath: writtenOutputPath,
    sourceViolations: sourceViolations.length,
    analyzedViolations: issues.length,
    requiresManualReview: report.summary.requiresManualReview,
  };
  printSummary(inputPath, result);
  return result;
}

if (isCliEntry(import.meta.url, process.argv[1])) {
  runAccessibilityAnalysis(process.argv.slice(2)).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Accessibility analysis failed: ${message}`);
    process.exitCode = 1;
  });
}
