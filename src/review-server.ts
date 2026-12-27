#!/usr/bin/env node

import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { CLIENTS_FOLDER, CONFIG_FILE, clientFolder, storedScans } from "./assignment.js";
import { isCliEntry } from "./cli-entry.js";
import { loadConfig } from "./config.js";
import { MANUAL_CHECK_FILE, parseManualCheck, type ManualCheck } from "./manual-check.js";
import { buildReportModel } from "./report-model.js";
import { readReviewForm, renderReviewForm, type FormError } from "./review-form.js";
import { InvalidInputError } from "./schema-errors.js";
import { REPORT_HTML_FILE, REPORT_PDF_FILE, printReport, readManualCheck, writeReport } from "./site-report.js";

const USAGE = `Gebruik: npm run controle -- <website> [opties]

Opent een formulier voor de nieuwste scan van deze klant. Opslaan werkt het rapport bij.

  --port <n>    Poort van het formulier (standaard 4180)
  --map <map>   Map met alle klanten (standaard: klanten)`;

const DEFAULT_PORT = 4180;
const MAX_BODY_BYTES = 5_000_000;
const SECURITY_HEADERS = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
};
const FORM_POLICY = "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

export interface ReviewServer {
  address: string;
  close: () => Promise<void>;
}

/** Serves the form on this computer only. */
export async function startReviewServer(website: string, options: { root: string; port: number }): Promise<ReviewServer> {
  const folder = clientFolder(options.root, website);
  const [latest, previous] = await storedScans(folder, 2);
  if (latest === undefined) {
    throw new InvalidInputError(`Er is nog geen scan in ${folder}. Start eerst: npm run opdracht -- ${website}`);
  }
  const { scan, scanPath } = latest;
  const scanDirectory = dirname(scanPath);
  const configPath = join(folder, CONFIG_FILE);
  const config = await loadConfig(configPath);
  const model = buildReportModel(scan, config.language);
  const previousManual = previous === undefined
    ? undefined
    : await readManualCheck(dirname(previous.scanPath), undefined, config.language);
  const files = new Map([
    [`/${REPORT_HTML_FILE}`, "text/html; charset=utf-8"],
    [`/${REPORT_PDF_FILE}`, "application/pdf"],
    // The schema of the scan only allows names inside the screenshot folder.
    ...scan.issues.flatMap(({ screenshot }) => screenshot === null ? [] : [[`/${screenshot}`, "image/jpeg"] as const]),
  ]);
  // Another website open in the same browser cannot read this, so it cannot submit the form.
  const token = randomBytes(24).toString("base64url");
  let saving: Promise<unknown> = Promise.resolve();

  const render = (manual: ManualCheck, errors: FormError[], saved: boolean): string => renderReviewForm({
    model,
    manual,
    previousManual,
    keyPages: config.criticalUrls.map((address) => new URL(address, scan.startUrl).toString()),
    clientName: config.report.clientName ?? new URL(scan.startUrl).host,
    today: new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Amsterdam" }).format(new Date()),
    token,
    errors,
    saved,
  });
  const sendForm = (response: ServerResponse, status: number, content: string): void => {
    response.writeHead(status, { ...SECURITY_HEADERS, "content-type": "text/html; charset=utf-8", "content-security-policy": FORM_POLICY });
    response.end(content);
  };

  const save = async (manual: ManualCheck): Promise<void> => {
    await writeFile(join(scanDirectory, MANUAL_CHECK_FILE), `${JSON.stringify(manual, null, 2)}\n`, "utf8");
    printReport(await writeReport(scanPath, { config, configPath, previousScanPath: previous?.scanPath }));
  };

  const handle = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const { port } = server.address() as AddressInfo;
    // Rejects names that another website may have pointed at this computer.
    if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(request.headers.host ?? "")) {
      response.writeHead(403, SECURITY_HEADERS).end();
      return;
    }
    const { pathname, searchParams } = new URL(request.url ?? "/", "http://localhost");
    if (request.method === "GET" && pathname === "/") {
      sendForm(response, 200, render(await readManualCheck(scanDirectory, undefined, config.language), [], searchParams.has("opgeslagen")));
      return;
    }
    const type = files.get(pathname);
    if (request.method === "GET" && type !== undefined) {
      const content = await readFile(join(scanDirectory, pathname.slice(1))).catch(() => undefined);
      response.writeHead(content === undefined ? 404 : 200, { ...SECURITY_HEADERS, "content-type": type }).end(content);
      return;
    }
    if (request.method !== "POST" || pathname !== "/") {
      response.writeHead(404, SECURITY_HEADERS).end();
      return;
    }

    const data = new URLSearchParams(await readBody(request));
    if (data.get("token") !== token) {
      const manual = await readManualCheck(scanDirectory, undefined, config.language);
      sendForm(response, 403, render(manual, [{ field: "", message: "Het formulier was verouderd. Vul het opnieuw in." }], false));
      return;
    }
    const { manual: submitted, errors } = readReviewForm(data, model);
    if (errors.length > 0) {
      sendForm(response, 422, render(submitted as ManualCheck, errors, false));
      return;
    }
    const manual = parseManualCheck(JSON.stringify(submitted), "Het formulier");
    const current = saving.then(() => save(manual));
    saving = current.catch(() => undefined);
    await current;
    response.writeHead(303, { ...SECURITY_HEADERS, location: "/?opgeslagen" }).end();
  };

  const server = createServer((request, response) => {
    handle(request, response).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`Opslaan of tonen mislukt: ${message}`);
      if (!response.headersSent) {
        response.writeHead(500, { ...SECURITY_HEADERS, "content-type": "text/plain; charset=utf-8" });
      }
      response.end(`Er ging iets mis: ${message}`);
    });
  });
  await new Promise<void>((ready, failed) => {
    server.once("error", failed);
    server.listen(options.port, "127.0.0.1", ready);
  });
  return {
    address: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    close: () => new Promise((done, failed) => {
      server.close((error) => error === undefined ? done() : failed(error));
      server.closeAllConnections();
    }),
  };
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      throw new Error("Het formulier is te groot.");
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function main(args: string[]): Promise<void> {
  let parsed;
  try {
    parsed = parseArgs({
      args,
      allowPositionals: true,
      options: {
        port: { type: "string", default: String(DEFAULT_PORT) },
        map: { type: "string", default: CLIENTS_FOLDER },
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
  const port = Number(values.port);
  if (positionals.length !== 1 || !Number.isInteger(port) || port < 0 || port > 65_535) {
    throw new InvalidInputError(`Geef precies één website op, en een geldige poort.\n\n${USAGE}`);
  }
  const { address } = await startReviewServer(positionals[0], { root: resolve(values.map), port });
  console.log(`Open ${address} in je browser. Stoppen met Ctrl+C.`);
}

if (isCliEntry(import.meta.url, process.argv[1])) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    const code = (error as NodeJS.ErrnoException).code;
    console.error(`Controle mislukt: ${code === "EADDRINUSE"
      ? "de poort is al in gebruik. Kies een andere met --port."
      : error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
