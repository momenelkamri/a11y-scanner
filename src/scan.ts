#!/usr/bin/env node

import axe from "axe-core";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import packageJson from "../package.json" with { type: "json" };
import { isCliEntry } from "./cli-entry.js";
import { loadConfig, type ScanConfig } from "./config.js";
import { scanPage } from "./page-scanner.js";
import { SCAN_SCHEMA_VERSION, type PageRun, type SiteScan } from "./scan-model.js";
import { VIEWPORTS, startScanSession } from "./scan-session.js";
import { InvalidInputError } from "./schema-errors.js";
import {
  PUBLIC_ONLY,
  allowLocalTarget,
  assertPublicDnsResolution,
  parsePublicHttpUrl,
  type UrlPolicy,
} from "./url-security.js";

const USAGE = `Gebruik: npm run scan -- <url> [opties]

  --config <bestand>  Configuratiebestand (JSON)
  --out <map>         Map voor de resultaten (standaard: reports/<host>)
  --allow-local       Sta dit ene lokale adres toe, alleen voor testomgevingen`;

export async function scanSite(
  startUrl: string,
  config: ScanConfig,
  policy: UrlPolicy = PUBLIC_ONLY,
  onRun: (run: PageRun) => void = () => undefined,
): Promise<SiteScan> {
  const target = parsePublicHttpUrl(startUrl, policy);
  await assertPublicDnsResolution(target, policy);

  const startedAt = new Date().toISOString();
  const session = await startScanSession(policy);
  try {
    const runs: PageRun[] = [];
    for (const viewport of VIEWPORTS) {
      const run = await scanPage(session, target.toString(), viewport, config);
      runs.push(run);
      onRun(run);
    }
    return {
      schemaVersion: SCAN_SCHEMA_VERSION,
      tool: {
        name: packageJson.name,
        version: packageJson.version,
        axeVersion: axe.version,
        browserVersion: await session.browserVersion(),
      },
      startUrl: target.toString(),
      startedAt,
      finishedAt: new Date().toISOString(),
      pages: [{ url: target.toString(), source: "start", runs }],
    };
  } finally {
    await session.close();
  }
}

export async function writeSiteScan(scan: SiteScan, directory: string): Promise<string> {
  await mkdir(directory, { recursive: true });
  const path = resolve(directory, `scan-${scan.startedAt.replace(/[:.]/g, "-")}.json`);
  // "wx" refuses to overwrite an earlier scan.
  await writeFile(path, `${JSON.stringify(scan, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
  return path;
}

function describeRun(run: PageRun): string {
  const name = run.viewport.id.padEnd(8);
  if (run.status === "unreliable") {
    return `${name} NIET BETROUWBAAR GESCAND: ${run.detail}`;
  }
  const count = (norm: string, outcome: string): number =>
    run.findings.filter((finding) => finding.norm === norm && finding.outcome === outcome).length;
  const best = run.findings.filter(({ norm }) => norm === "best-practice").length;
  const next = run.findings.filter(({ norm }) => norm === "wcag22").length;
  return `${name} WCAG 2.1-fouten: ${count("wcag21", "fail")}, twijfelgevallen: ${count("wcag21", "review")}, ` +
    `best practices: ${best}, vooruitblik WCAG 2.2: ${next}`;
}

export async function main(args: string[]): Promise<void> {
  let parsed;
  try {
    parsed = parseArgs({
      args,
      allowPositionals: true,
      options: {
        config: { type: "string" },
        out: { type: "string" },
        "allow-local": { type: "boolean", default: false },
        help: { type: "boolean", default: false },
      },
    });
  } catch (error) {
    throw new InvalidInputError(`${(error as Error).message}\n\n${USAGE}`);
  }
  const { values, positionals } = parsed;
  if (values.help) {
    console.log(USAGE);
    return;
  }
  if (positionals.length !== 1) {
    throw new InvalidInputError(`Geef precies één adres op.\n\n${USAGE}`);
  }

  const config = await loadConfig(values.config);
  const policy = values["allow-local"] ? allowLocalTarget(positionals[0]) : PUBLIC_ONLY;
  const target = parsePublicHttpUrl(positionals[0], policy);
  const scan = await scanSite(target.toString(), config, policy, (run) => console.log(describeRun(run)));
  const directory = values.out ?? resolve("reports", target.hostname.replace(/[^a-z0-9.-]+/gi, "-"));
  console.log(`\nResultaat: ${await writeSiteScan(scan, directory)}`);

  if (scan.pages.every(({ runs }) => runs.every(({ status }) => status === "unreliable"))) {
    throw new Error("Geen enkele pagina is betrouwbaar gescand. Gebruik dit resultaat niet als rapport.");
  }
}

if (isCliEntry(import.meta.url, process.argv[1])) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(`Scan mislukt: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
