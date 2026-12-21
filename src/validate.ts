#!/usr/bin/env node

import { isCliEntry } from "./cli-entry.js";
import { runQualityValidation } from "./quality-validation.js";

export async function main(): Promise<void> {
  const summary = await runQualityValidation();
  console.log(JSON.stringify(summary, null, 2));
  if (summary.automated.status === "failed") {
    process.exitCode = 1;
  }
}

if (isCliEntry(import.meta.url, process.argv[1])) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Accessibility quality validation failed: ${message}`);
    process.exitCode = 1;
  });
}
