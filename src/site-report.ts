#!/usr/bin/env node

import { readFile, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import { isCliEntry } from "./cli-entry.js";
import { loadConfig, type ScanConfig } from "./config.js";
import { html } from "./html.js";
import { MANUAL_CHECK_FILE, correctionNotices, manualCheckTemplate, parseManualCheck, type ManualCheck } from "./manual-check.js";
import { compareFailures, type FailureComparison } from "./report-comparison.js";
import { hasManualResults, renderReportHtml, reportTitle, type ReportInput } from "./report-html.js";
import { buildReportModel } from "./report-model.js";
import type { Language } from "./rule-texts.js";
import { parseSiteScan, type SiteScan } from "./scan-model.js";
import { InvalidInputError } from "./schema-errors.js";

const USAGE = `Gebruik: npm run report -- <scan.json> [opties]

  --config <bestand>  Configuratiebestand met de huisstijl (JSON)
  --lang nl|en        Taal van het rapport (standaard uit de configuratie, anders nl)
  --manual <bestand>  Handmatige bevindingen (standaard ${MANUAL_CHECK_FILE} naast de scan)
  --previous <scan>   Eerdere scan.json om mee te vergelijken`;

export const REPORT_HTML_FILE = "rapport.html";
export const REPORT_PDF_FILE = "rapport.pdf";

const LOGO_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
};

export interface ReportOptions {
  config: ScanConfig;
  /** The logo path is relative to this file. */
  configPath?: string;
  manualPath?: string;
  /** An earlier scan of the same site, to compare with. */
  previousScanPath?: string;
}

export interface WrittenReport {
  htmlPath: string;
  pdfPath: string;
  /** For the person who sends the report, not for the client. */
  warnings: string[];
}

export function parseLanguage(value: string): Language {
  if (value !== "nl" && value !== "en") {
    throw new InvalidInputError(`--lang moet nl of en zijn, niet "${value}".`);
  }
  return value;
}

function errorCode(error: unknown): string {
  return (error as NodeJS.ErrnoException).code ?? "onbekende fout";
}

async function readText(path: string, name: string): Promise<string> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    throw new InvalidInputError(`${name} ${path} kan niet worden gelezen (${errorCode(error)}).`);
  }
}

function toDataAddress(content: Buffer, type: string): string {
  return `data:${type};base64,${content.toString("base64")}`;
}

async function readLogo(logo: string, configPath: string | undefined): Promise<string> {
  const path = resolve(configPath === undefined ? "." : dirname(configPath), logo);
  const type = LOGO_TYPES[extname(path).toLowerCase()];
  if (type === undefined) {
    throw new InvalidInputError(`Logo ${path} moet een van deze soorten zijn: ${Object.keys(LOGO_TYPES).join(", ")}.`);
  }
  try {
    return toDataAddress(await readFile(path), type);
  } catch (error) {
    throw new InvalidInputError(`Logo ${path} kan niet worden gelezen (${errorCode(error)}).`);
  }
}

export async function readManualCheck(
  folder: string,
  manualPath: string | undefined,
  language: Language,
): Promise<ManualCheck> {
  if (manualPath !== undefined) {
    return parseManualCheck(await readText(manualPath, "Bestand"), `Bestand ${manualPath}`);
  }
  const path = join(folder, MANUAL_CHECK_FILE);
  let content: string;
  try {
    content = await readFile(path, "utf8");
  } catch (error) {
    if (errorCode(error) !== "ENOENT") {
      throw error;
    }
    return manualCheckTemplate(language);
  }
  return parseManualCheck(content, `Bestand ${path}`);
}

async function readScreenshots(
  scan: SiteScan,
  folder: string,
): Promise<{ screenshots: Map<string, string>; missing: number }> {
  const screenshots = new Map<string, string>();
  let missing = 0;
  for (const { id, screenshot } of scan.issues) {
    if (screenshot === null) {
      continue;
    }
    try {
      screenshots.set(id, toDataAddress(await readFile(join(folder, screenshot)), "image/jpeg"));
    } catch {
      missing += 1;
    }
  }
  return { screenshots, missing };
}

export async function readScan(path: string): Promise<SiteScan> {
  return parseSiteScan(await readText(path, "Scanbestand"), `Scanbestand ${path}`);
}

async function comparePrevious(
  path: string,
  scan: SiteScan,
  manual: ManualCheck,
  language: Language,
): Promise<FailureComparison> {
  const previous = await readScan(path);
  const previousManual = await readManualCheck(dirname(resolve(path)), undefined, language);
  return compareFailures(
    { scan: previous, verdicts: previousManual.findings },
    { scan, verdicts: manual.findings },
  );
}

/** Puts an empty checklist next to the scan, unless there already is one. */
export async function writeManualTemplate(folder: string, language: Language): Promise<string> {
  const path = join(folder, MANUAL_CHECK_FILE);
  try {
    await writeFile(path, `${JSON.stringify(manualCheckTemplate(language), null, 2)}\n`, { encoding: "utf8", flag: "wx" });
  } catch (error) {
    if (errorCode(error) !== "EEXIST") {
      throw error;
    }
  }
  return path;
}

/** Prints the report as a tagged PDF, in a browser that cannot load anything. */
export async function renderPdf(content: string, title: string): Promise<Buffer> {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ javaScriptEnabled: false, offline: true });
    const page = await context.newPage();
    await page.setContent(content, { waitUntil: "load" });
    const footer = html`<div style="width: 100%; padding: 0 18mm; display: flex; justify-content: space-between; font: 8pt Ubuntu, Arial, sans-serif; color: #4c5860;">
<span>${title}</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`;
    return await page.pdf({
      format: "A4",
      margin: { top: "18mm", right: "18mm", bottom: "20mm", left: "18mm" },
      printBackground: true,
      tagged: true,
      outline: true,
      displayHeaderFooter: true,
      headerTemplate: "<span></span>",
      footerTemplate: footer.toString(),
    });
  } finally {
    await browser.close();
  }
}

/** Writes the HTML and PDF report next to the scan, replacing earlier ones. */
export async function writeReport(scanPath: string, options: ReportOptions): Promise<WrittenReport> {
  const { config } = options;
  const folder = dirname(resolve(scanPath));
  const scan = await readScan(scanPath);
  const manual = await readManualCheck(folder, options.manualPath, config.language);
  const { screenshots, missing } = await readScreenshots(scan, folder);
  const model = buildReportModel(scan, config.language, manual.findings);
  const comparison = options.previousScanPath === undefined
    ? undefined
    : await comparePrevious(options.previousScanPath, scan, manual, config.language);
  const { logo, ...branding } = config.report;
  const input: ReportInput = {
    model,
    manual,
    branding: { ...branding, ...(logo === undefined ? {} : { logo: await readLogo(logo, options.configPath) }) },
    screenshots,
    comparison,
  };

  const content = renderReportHtml(input);
  const pdf = await renderPdf(content, reportTitle(input));
  const htmlPath = join(folder, REPORT_HTML_FILE);
  const pdfPath = join(folder, REPORT_PDF_FILE);
  await writeFile(htmlPath, content, "utf8");
  await writeFile(pdfPath, pdf);

  const warnings: string[] = [];
  if (model.missingTexts.length > 0) {
    warnings.push(`Geen eigen tekst voor: ${model.missingTexts.join(", ")}. Het rapport toont een algemene uitleg. Vul ${join("src", "rule-texts.ts")} aan.`);
  }
  if (!hasManualResults(manual)) {
    warnings.push(`De handmatige controle is nog niet ingevuld (${MANUAL_CHECK_FILE}).`);
  }
  warnings.push(...correctionNotices(manual, scan.issues));
  if (missing > 0) {
    warnings.push(`${missing} schermafbeelding(en) niet gevonden.`);
  }
  if (model.unreliableRuns.length > 0) {
    warnings.push(`${model.unreliableRuns.length} scan(s) niet betrouwbaar; ze staan apart in het rapport.`);
  }
  return { htmlPath, pdfPath, warnings };
}

export function printReport({ htmlPath, pdfPath, warnings }: WrittenReport): void {
  console.log(`Rapport: ${htmlPath}\n         ${pdfPath}`);
  for (const warning of warnings) {
    console.log(`Let op: ${warning}`);
  }
}

export async function main(args: string[]): Promise<void> {
  let parsed;
  try {
    parsed = parseArgs({
      args,
      allowPositionals: true,
      options: {
        config: { type: "string" },
        lang: { type: "string" },
        manual: { type: "string" },
        previous: { type: "string" },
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
    throw new InvalidInputError(`Geef precies één scanbestand op.\n\n${USAGE}`);
  }
  const config = await loadConfig(values.config);
  if (values.lang !== undefined) {
    config.language = parseLanguage(values.lang);
  }
  printReport(await writeReport(positionals[0], { config, configPath: values.config, manualPath: values.manual, previousScanPath: values.previous }));
}

if (isCliEntry(import.meta.url, process.argv[1])) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(`Rapport mislukt (${basename(process.argv[1])}): ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
