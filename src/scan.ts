#!/usr/bin/env node

import axe from "axe-core";
import { access, mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import packageJson from "../package.json" with { type: "json" };
import { isCliEntry } from "./cli-entry.js";
import { loadConfig, parseConfig, type ScanConfig, type StateConfig } from "./config.js";
import {
  CrawlQueue,
  normalizePageUrl,
  orderForVariety,
  pageKey,
  readSitemaps,
  siteHost,
  type CrawlTarget,
  type SitemapResult,
} from "./crawler.js";
import { buildIssues } from "./issues.js";
import { scanFlow, scanPage, scanState } from "./page-scanner.js";
import { SCREENSHOT_FOLDER, ScreenshotStore } from "./screenshots.js";
import { SCAN_SCHEMA_VERSION, type Crawl, type PageRun, type ScannedPage, type SiteScan, type Viewport } from "./scan-model.js";
import { VIEWPORTS, startScanSession } from "./scan-session.js";
import { InvalidInputError } from "./schema-errors.js";
import { parseLanguage, printReport, writeManualTemplate, writeReport } from "./site-report.js";
import {
  PUBLIC_ONLY,
  allowLocalTarget,
  assertPublicDnsResolution,
  parsePublicHttpUrl,
  type UrlPolicy,
} from "./url-security.js";

const USAGE = `Gebruik: npm run scan -- <url> [opties]
         npm run scan -- <url> [<pagina> ...] --only [opties]

  --config <bestand>  Configuratiebestand (JSON)
  --only              Scan alleen de genoemde pagina's, zonder sitemap en links te volgen.
                      Een pagina is een pad (/contact) of een volledig adres van dezelfde site
  --max-pages <n>     Hoeveel pagina's hoogstens (standaard 25, of de waarde uit de configuratie)
  --lang nl|en        Taal van het rapport (standaard uit de configuratie, anders nl)
  --out <map>         Map voor de resultaten (standaard: reports/<host>)
  --allow-local       Sta dit ene lokale adres toe, alleen voor testomgevingen`;

export interface ScanSiteOptions {
  policy?: UrlPolicy;
  /**
   * Scan only the start address and these pages, however many there are: the
   * sitemap, links and critical pages from the configuration are left out.
   */
  only?: string[];
  /** Folder for one screenshot per issue; no screenshots without it. */
  screenshotDirectory?: string;
  /** Called once per page, in the order the pages finish, and then once per flow step. */
  onPage?: (page: ScannedPage) => void;
}

/** The addresses to scan with `only`, without duplicates. Refuses what cannot be scanned. */
export function namedPages(site: URL, addresses: string[]): string[] {
  const pages = new Map<string, string>();
  for (const address of [site.toString(), ...addresses]) {
    const url = normalizePageUrl(address, site.toString());
    if (url === undefined) {
      throw new InvalidInputError(`${address} is geen pagina die de scanner mag openen.`);
    }
    if (siteHost(url) !== siteHost(site)) {
      throw new InvalidInputError(`${address} hoort niet bij ${site.host}. Scan een andere site apart.`);
    }
    const key = pageKey(url);
    if (!pages.has(key)) {
      pages.set(key, url.toString());
    }
  }
  return [...pages.values()];
}

/**
 * Scans the start page, the critical pages and the pages found in the sitemap
 * or through links, up to `maxPages`. Every page is scanned in every viewport.
 */
export async function scanSite(
  startUrl: string,
  config: ScanConfig,
  options: ScanSiteOptions = {},
): Promise<SiteScan> {
  const policy = options.policy ?? PUBLIC_ONLY;
  const target = parsePublicHttpUrl(startUrl, policy);
  const named = options.only === undefined ? undefined : namedPages(target, options.only);
  await assertPublicDnsResolution(target, policy);

  const maxPages = named?.length ?? config.maxPages;
  const startedAt = new Date().toISOString();
  const session = await startScanSession(policy);
  try {
    const queue = new CrawlQueue(target, maxPages, policy);
    queue.add(target.toString(), "start");
    const crawlWarnings: string[] = [];
    let sitemap: Pick<SitemapResult, "files" | "pages"> & { status: Crawl["sitemap"]["status"] };
    if (named !== undefined) {
      named.forEach((page) => queue.add(page, "critical"));
      if (config.flows.length > 0) {
        crawlWarnings.push("De flows uit de configuratie zijn overgeslagen, omdat alleen de genoemde pagina's zijn gescand.");
      }
      sitemap = { status: "not-read", files: [], pages: [] };
    } else {
      for (const address of config.criticalUrls) {
        if (!queue.add(address, "critical", target.toString())) {
          crawlWarnings.push(`Kritieke pagina ${address} overgeslagen: geen pagina van deze site, dubbel of boven de limiet.`);
        }
      }

      // Pages named by a state must be scanned, or the state never is.
      for (const address of config.states.flatMap(({ pages }) => pages ?? [])) {
        queue.add(address, "critical", target.toString());
      }
      for (const { start } of config.flows) {
        queue.add(start, "critical", target.toString());
      }

      const found = await readSitemaps(session, target, queue, config);
      crawlWarnings.push(...found.warnings);
      for (const page of orderForVariety(found.pages)) {
        queue.add(page, "sitemap");
      }
      sitemap = found;
    }

    const screenshots = options.screenshotDirectory === undefined
      ? undefined
      : new ScreenshotStore(options.screenshotDirectory);
    const pages: ScannedPage[] = [];
    await runWorkers(queue, config, async ({ url, source }, index) => {
      const runs: PageRun[] = [];
      for (const [number, viewport] of VIEWPORTS.entries()) {
        if (number > 0) {
          await delay(config.pauseMs);
        }
        const scan = (): Promise<PageRun> => scanPage(session, url, viewport, config, {
          ...(named === undefined
            ? { onLinks: (links: string[]) => links.forEach((link) => queue.add(link, "link")) }
            : {}),
          screenshots,
        });
        let run = await scan();
        if (gaveNoAnswer(run)) {
          // Often a hiccup of the server or the connection.
          await delay(config.pauseMs);
          run = await scan();
          run.warnings.push("De pagina gaf de eerste keer geen antwoord en is daarom een tweede keer geopend.");
        }
        runs.push(run);
        if (source === "start" && run.finalUrl !== null) {
          // A redirect to "www." or https moves the whole site.
          queue.addHost(run.finalUrl);
        }
        if (run.status !== "ok") {
          continue;
        }
        for (const { state, required } of statesFor(config, target, url, viewport)) {
          await delay(config.pauseMs);
          const stateRun = await scanState(session, url, viewport, state, required, config, { screenshots });
          if (stateRun !== undefined) {
            runs.push(stateRun);
          }
        }
      }
      const page: ScannedPage = { url, source, runs };
      pages[index] = page;
      options.onPage?.(page);
    });

    for (const flow of named === undefined ? config.flows : []) {
      const start = new URL(flow.start, target);
      if (!queue.isOnSite(start)) {
        crawlWarnings.push(`Flow "${flow.label}" overgeslagen: ${flow.start} is geen pagina van deze site.`);
        continue;
      }
      for (const viewport of VIEWPORTS.filter(({ id }) => flow.viewports?.includes(id) ?? true)) {
        await delay(config.pauseMs);
        const steps = await scanFlow(session, start.toString(), viewport, flow, config, {
          screenshots,
          pauseMs: config.pauseMs,
          isOnSite: (url) => queue.isOnSite(new URL(url)),
        });
        for (const { url, run } of steps) {
          const pageUrl = addFlowRun(pages, url, run);
          queue.markScanned(pageUrl);
          options.onPage?.({ url: pageUrl, source: "flow", runs: [run] });
        }
      }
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
      crawl: {
        onlyNamed: named !== undefined,
        maxPages,
        sitemap: { status: sitemap.status, files: sitemap.files, pages: sitemap.pages.length },
        skippedPages: queue.skippedCount,
        warnings: crawlWarnings,
      },
      pages,
      issues: buildIssues(pages, screenshots?.saved),
    };
  } finally {
    await session.close();
  }
}

function gaveNoAnswer(run: PageRun): boolean {
  return run.status === "unreliable" && run.reason === "timeout" && run.httpStatus === null;
}

/** Stores a flow step with the page it led to, and returns the address of that page. */
function addFlowRun(pages: ScannedPage[], address: string, run: PageRun): string {
  const url = normalizePageUrl(address) ?? new URL(address);
  const key = pageKey(url);
  const page = pages.find((other) => pageKey(new URL(other.url)) === key);
  if (page === undefined) {
    pages.push({ url: url.toString(), source: "flow", runs: [run] });
    return url.toString();
  }
  page.runs.push(run);
  return page.url;
}

/**
 * The states to try on a page: those that name the page, which must succeed,
 * and those for every page, which are skipped where their element is missing.
 */
export function statesFor(
  config: Pick<ScanConfig, "states">,
  site: URL,
  pageUrl: string,
  viewport: Viewport,
): { state: StateConfig; required: boolean }[] {
  const key = pageKey(normalizePageUrl(pageUrl) ?? new URL(pageUrl));
  return config.states.flatMap((state): { state: StateConfig; required: boolean }[] => {
    if (state.viewports !== undefined && !state.viewports.includes(viewport.id)) {
      return [];
    }
    if (state.pages === undefined) {
      return [{ state, required: false }];
    }
    const named = state.pages.some((address) => {
      const url = normalizePageUrl(address, site.toString());
      return url !== undefined && pageKey(url) === key;
    });
    return named ? [{ state, required: true }] : [];
  });
}

/**
 * Scans the queue with `concurrency` pages at a time, pausing between pages.
 * A worker that finds the queue empty waits while others may still add links.
 */
async function runWorkers(
  queue: CrawlQueue,
  config: Pick<ScanConfig, "concurrency" | "pauseMs">,
  scan: (target: CrawlTarget, index: number) => Promise<void>,
): Promise<void> {
  let active = 0;
  let wake: (() => void) | undefined;
  let changed = new Promise<void>((resolve) => { wake = resolve; });
  const notify = (): void => {
    wake?.();
    changed = new Promise<void>((resolve) => { wake = resolve; });
  };

  const worker = async (): Promise<void> => {
    let first = true;
    for (;;) {
      const next = queue.next();
      if (next === undefined) {
        if (active === 0) {
          notify();
          return;
        }
        await changed;
        continue;
      }
      if (!first) {
        await delay(config.pauseMs);
      }
      first = false;
      active += 1;
      try {
        await scan(next.target, next.index);
      } finally {
        active -= 1;
        notify();
      }
    }
  };
  await Promise.all(Array.from({ length: config.concurrency }, worker));
}

async function exists(path: string): Promise<boolean> {
  return access(path).then(() => true, () => false);
}

function delay(ms: number): Promise<void> {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}

export const SCAN_FILE = "scan.json";

/** Each scan gets its own folder, for the scan file, screenshots and reports. */
export function scanFolder(directory: string, startedAt: Date): string {
  return resolve(directory, `scan-${startedAt.toISOString().replace(/[:.]/g, "-")}`);
}

export async function writeSiteScan(scan: SiteScan, folder: string): Promise<string> {
  await mkdir(folder, { recursive: true });
  const path = join(folder, SCAN_FILE);
  // "wx" refuses to overwrite an earlier scan.
  await writeFile(path, `${JSON.stringify(scan, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
  return path;
}

function describeRun(run: PageRun): string {
  const name = `${run.viewport.id}${run.state.id === "default" ? "" : ` + ${run.state.label}`}`.padEnd(24);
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

export interface SavedScan {
  scan: SiteScan;
  scanPath: string;
  folder: string;
}

/** Scans a site and saves the result in its own folder, showing the progress. */
export async function runScan(target: URL, config: ScanConfig, policy: UrlPolicy, directory: string, only?: string[]): Promise<SavedScan> {
  const folder = scanFolder(directory, new Date());
  if (await exists(folder)) {
    throw new Error(`${folder} bestaat al.`);
  }
  let scan: SiteScan;
  try {
    scan = await scanSite(target.toString(), config, {
      policy,
      only,
      screenshotDirectory: join(folder, SCREENSHOT_FOLDER),
      onPage: (page) => console.log(`${page.url}\n${page.runs.map((run) => `  ${describeRun(run)}`).join("\n")}`),
    });
  } catch (error) {
    // Only this scan's own folder, which holds nothing but its screenshots.
    await rm(folder, { recursive: true, force: true });
    throw error;
  }
  const scanPath = await writeSiteScan(scan, folder);
  console.log(`\nResultaat: ${scanPath}`);
  console.log(`${scan.pages.length} pagina's gescand, ${scan.issues.length} unieke bevindingen.`);

  if (!hasReliablePage(scan)) {
    throw new Error("Geen enkele pagina is betrouwbaar gescand. Er is daarom geen rapport gemaakt.");
  }
  return { scan, scanPath, folder };
}

export function hasReliablePage(scan: SiteScan): boolean {
  return scan.pages.some(({ runs }) => runs.some(({ status }) => status === "ok"));
}

export async function main(args: string[]): Promise<void> {
  let parsed;
  try {
    parsed = parseArgs({
      args,
      allowPositionals: true,
      options: {
        config: { type: "string" },
        "max-pages": { type: "string" },
        only: { type: "boolean", default: false },
        lang: { type: "string" },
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
  if (positionals.length !== 1 && !(values.only && positionals.length > 1)) {
    throw new InvalidInputError(`Geef precies één adres op, of meer adressen met --only.\n\n${USAGE}`);
  }
  if (values.only && values["max-pages"] !== undefined) {
    throw new InvalidInputError("Gebruik --only of --max-pages, niet allebei: --only scant precies de genoemde pagina's.");
  }

  let config = await loadConfig(values.config);
  if (values["max-pages"] !== undefined) {
    config = parseConfig({ ...config, maxPages: Number(values["max-pages"]) }, "--max-pages");
  }
  if (values.lang !== undefined) {
    config.language = parseLanguage(values.lang);
  }
  const policy = values["allow-local"] ? allowLocalTarget(positionals[0]) : PUBLIC_ONLY;
  const target = parsePublicHttpUrl(positionals[0], policy);
  const directory = values.out ?? resolve("reports", target.hostname.replace(/[^a-z0-9.-]+/gi, "-"));
  const only = values.only ? positionals.slice(1) : undefined;
  const { scan, scanPath, folder } = await runScan(target, config, policy, directory, only);

  for (const warning of scan.crawl.warnings) {
    console.log(`Let op: ${warning}`);
  }
  const manualPath = await writeManualTemplate(folder, config.language);
  printReport(await writeReport(scanPath, { config, configPath: values.config }));
  console.log(`Vul ${manualPath} in en maak het rapport opnieuw met: npm run report -- ${scanPath}` +
    (values.config === undefined ? "" : ` --config ${values.config}`));
}

if (isCliEntry(import.meta.url, process.argv[1])) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(`Scan mislukt: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
