#!/usr/bin/env node

import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { isCliEntry } from "./cli-entry.js";
import { loadConfig, parseConfig, type ScanConfig } from "./config.js";
import { MANUAL_CHECK_FILE, manualCheckTemplate } from "./manual-check.js";
import { SCAN_FILE, hasReliablePage, runScan } from "./scan.js";
import type { SiteScan } from "./scan-model.js";
import { InvalidInputError, parseJsonWithSchema } from "./schema-errors.js";
import { inspectSite, PAGE_KIND_NAMES, type SiteInspection } from "./site-inspection.js";
import { printReport, readManualCheck, readScan, writeReport } from "./site-report.js";
import { PUBLIC_ONLY, allowLocalTarget, parsePublicHttpUrl } from "./url-security.js";

const USAGE = `Gebruik: npm run opdracht -- <website> [opties]

De eerste keer maakt dit een map voor de klant, met instellingen en een scan.
Daarna scant hetzelfde commando opnieuw en vergelijkt het met de vorige scan.

  --klant <naam>       Naam van de klant in het rapport (alleen de eerste keer)
  --max-pages <n>      Hoeveel pagina's hoogstens (alleen de eerste keer)
  --voorbereiden       Maak alleen de instellingen, zodat je ze kunt nakijken
  --negeer-cookies     Scan ook als er een cookiemelding blijft staan
  --map <map>          Map met alle klanten (standaard: klanten)
  --allow-local        Sta dit ene lokale adres toe, alleen voor testomgevingen`;

export const CLIENTS_FOLDER = "klanten";
export const CONFIG_FILE = "config.json";
/** Settings for every new client, such as the company name, logo and colour. */
export const DEFAULTS_FILE = "standaard.json";

/** "shop.nl" is enough; a scheme is optional. */
export function parseWebsite(value: string): string {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`;
}

/** One folder per website, the same with or without "www.". */
export function clientFolder(root: string, website: string): string {
  const { hostname, port } = new URL(parseWebsite(website));
  const name = `${hostname.replace(/^www\./, "")}${port === "" ? "" : `-${port}`}`;
  return resolve(root, name.replace(/[^a-z0-9.-]+/gi, "-"));
}

export interface StoredScan {
  scan: SiteScan;
  scanPath: string;
}

/** The usable scans of a client, newest first. Failed scans are skipped. */
export async function storedScans(folder: string, limit: number): Promise<StoredScan[]> {
  const names = await readdir(folder).catch(() => []);
  const scans: StoredScan[] = [];
  for (const name of names.filter((entry) => entry.startsWith("scan-")).sort().reverse()) {
    if (scans.length === limit) {
      break;
    }
    const scanPath = join(folder, name, SCAN_FILE);
    if (await readOptional(scanPath) === undefined) {
      continue;
    }
    const scan = await readScan(scanPath);
    if (hasReliablePage(scan)) {
      scans.push({ scan, scanPath });
    }
  }
  return scans;
}

async function readOptional(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

/** The settings of a new client, without the defaults, so the file stays short. */
async function newSettings(
  root: string,
  target: URL,
  options: { clientName?: string; maxPages?: number },
): Promise<Record<string, unknown>> {
  const path = join(root, DEFAULTS_FILE);
  const content = await readOptional(path);
  const defaults = content === undefined
    ? {}
    : parseJsonWithSchema(z.record(z.string(), z.unknown()), content, `Bestand ${path}`);
  const { report } = parseConfig(defaults, `Bestand ${path}`);
  return {
    ...defaults,
    startUrl: target.toString(),
    ...(options.maxPages === undefined ? {} : { maxPages: options.maxPages }),
    report: {
      ...report,
      // The logo is found relative to the settings of the client, one folder down.
      ...(report.logo === undefined ? {} : { logo: resolve(root, report.logo) }),
      ...(options.clientName === undefined ? {} : { clientName: options.clientName }),
    },
  };
}

function printInspection({ startPage, acceptSelector, keyPages }: SiteInspection): void {
  const cookies = {
    accepted: acceptSelector === undefined ? "geaccepteerd" : `geaccepteerd met ${acceptSelector}`,
    absent: "geen melding gezien",
    "not-accepted": "NIET GEACCEPTEERD",
    "not-checked": "niet gecontroleerd",
  }[startPage.cookieBanner];
  console.log(`Startpagina: ${startPage.status === "ok" ? "geladen" : `NIET BETROUWBAAR: ${startPage.detail}`}`);
  console.log(`Cookies: ${cookies}`);
  if (startPage.status === "ok") {
    console.log("Belangrijke pagina's:");
    for (const [kind, name] of Object.entries(PAGE_KIND_NAMES)) {
      console.log(`  ${name.padEnd(28)} ${keyPages.get(kind as keyof typeof PAGE_KIND_NAMES) ?? "niet gevonden"}`);
    }
  }
}

/** Keeps earlier judgements for issues that still exist; the manual questions start again. */
async function prepareManualCheck(folder: string, scan: SiteScan, previous: StoredScan | undefined, config: ScanConfig): Promise<void> {
  const manual = manualCheckTemplate(config.language);
  if (previous !== undefined) {
    const earlier = await readManualCheck(dirname(previous.scanPath), undefined, config.language);
    const ids = new Set(scan.issues.map(({ id }) => id));
    manual.findings = earlier.findings.filter(({ id }) => ids.has(id));
    manual.checkedBy = earlier.checkedBy;
    if (manual.findings.length > 0) {
      console.log(`${manual.findings.length} eerdere beoordeling(en) overgenomen.`);
    }
  }
  await writeFile(join(folder, MANUAL_CHECK_FILE), `${JSON.stringify(manual, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
}

export async function main(args: string[]): Promise<void> {
  let parsed;
  try {
    parsed = parseArgs({
      args,
      allowPositionals: true,
      options: {
        klant: { type: "string" },
        "max-pages": { type: "string" },
        voorbereiden: { type: "boolean", default: false },
        "negeer-cookies": { type: "boolean", default: false },
        map: { type: "string", default: CLIENTS_FOLDER },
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
    throw new InvalidInputError(`Geef precies één website op.\n\n${USAGE}`);
  }

  const website = parseWebsite(positionals[0]);
  const policy = values["allow-local"] ? allowLocalTarget(website) : PUBLIC_ONLY;
  const given = parsePublicHttpUrl(website, policy);
  const root = resolve(values.map);
  const folder = clientFolder(root, given.toString());
  const configPath = join(folder, CONFIG_FILE);
  const isNew = await readOptional(configPath) === undefined;
  if (!isNew && (values.klant !== undefined || values["max-pages"] !== undefined)) {
    throw new InvalidInputError(`Deze klant bestaat al. Pas de naam of het aantal pagina's aan in ${configPath}.`);
  }

  const settings = isNew
    ? await newSettings(root, given, {
      clientName: values.klant,
      maxPages: values["max-pages"] === undefined ? undefined : Number(values["max-pages"]),
    })
    : undefined;
  let config = settings === undefined ? await loadConfig(configPath) : parseConfig(settings, "De nieuwe klant");
  const target = parsePublicHttpUrl(config.startUrl ?? given.toString(), policy);

  console.log(`${isNew ? "Nieuwe klant" : "Bestaande klant"}: ${folder}\nDe site wordt eerst kort bekeken.\n`);
  const inspection = await inspectSite(target, config, policy);
  printInspection(inspection);
  if (settings !== undefined) {
    const { acceptSelector, keyPages } = inspection;
    if (acceptSelector !== undefined) {
      settings.cookieBanner = { ...config.cookieBanner, acceptSelectors: [acceptSelector] };
    }
    settings.criticalUrls = [...new Set([...config.criticalUrls, ...keyPages.values()])];
    config = parseConfig(settings, "De nieuwe klant");
    await mkdir(folder, { recursive: true });
    await writeFile(configPath, `${JSON.stringify(settings, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
    console.log(`\nInstellingen: ${configPath}`);
    if (config.flows.length === 0 && keyPages.has("cart")) {
      console.log('Tip: de winkelwagen wordt leeg gescand. Met "flows" in dit bestand scan je hem gevuld. Zie de README.');
    }
  }

  if (inspection.startPage.cookieBanner === "not-accepted" && !values["negeer-cookies"]) {
    throw new Error(`De cookiemelding ging niet weg. Zet de selector van de knop om te accepteren in ${configPath}, ` +
      'bijvoorbeeld "cookieBanner": { "acceptSelectors": ["#accepteren"] }, en start opnieuw. ' +
      "Of gebruik --negeer-cookies als de melding niets bedekt.");
  }
  if (inspection.startPage.status !== "ok") {
    throw new Error("De startpagina is niet betrouwbaar te scannen. Er is daarom geen scan gestart.");
  }
  if (values.voorbereiden) {
    console.log("Kijk de instellingen na en start daarna hetzelfde commando zonder --voorbereiden.");
    return;
  }

  console.log("");
  const [previous] = await storedScans(folder, 1);
  const { scan, scanPath, folder: scanDirectory } = await runScan(target, config, policy, folder);
  for (const warning of scan.crawl.warnings) {
    console.log(`Let op: ${warning}`);
  }
  await prepareManualCheck(scanDirectory, scan, previous, config);
  printReport(await writeReport(scanPath, { config, configPath, previousScanPath: previous?.scanPath }));
  if (previous !== undefined) {
    console.log(`Vergeleken met ${basename(dirname(previous.scanPath))}.`);
  }
  const mapOption = values.map === CLIENTS_FOLDER ? "" : ` --map ${values.map}`;
  console.log(`\nVolgende stap, de handmatige controle: npm run controle -- ${given.host}${mapOption}`);
}

if (isCliEntry(import.meta.url, process.argv[1])) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(`Opdracht mislukt: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
