#!/usr/bin/env node

import AxeBuilder from "@axe-core/playwright";
import axe from "axe-core";
import type { AxeResults } from "axe-core";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { chromium, type Browser, type BrowserContext, type Page, type Response as PlaywrightResponse } from "playwright";
import packageJson from "../package.json" with { type: "json" };
import { isCliEntry } from "./cli-entry.js";
import { startPinnedProxy } from "./pinned-proxy.js";
import {
  UnsafeUrlError,
  assertPublicDnsResolution,
  parsePublicHttpUrl,
} from "./url-security.js";

const DEFAULT_NAVIGATION_TIMEOUT_MS = 30_000;
const MAX_RECORDED_WARNINGS = 50;
const REPORTS_DIRECTORY = resolve(process.cwd(), "reports");

export interface AccessibilityReport {
  metadata: {
    targetUrl: string;
    finalUrl: string;
    scannedAt: string;
    tool: "accessibility-scanner";
    toolVersion: string;
    axeVersion: string;
    durationMs: number;
    warnings: string[];
  };
  summary: {
    violations: number;
    passes: number;
    incomplete: number;
    inapplicable: number;
  };
  results: AxeResults;
}

export async function scanAccessibilityPage(page: Page): Promise<AxeResults> {
  return new AxeBuilder({ page }).analyze();
}

export function createAccessibilityReport(
  targetUrl: string,
  finalUrl: string,
  startedAt: number,
  results: AxeResults,
  warnings: string[] = [],
): AccessibilityReport {
  return {
    metadata: {
      targetUrl,
      finalUrl,
      scannedAt: new Date().toISOString(),
      tool: "accessibility-scanner",
      toolVersion: packageJson.version,
      axeVersion: axe.version,
      durationMs: Date.now() - startedAt,
      warnings,
    },
    summary: {
      violations: results.violations.length,
      passes: results.passes.length,
      incomplete: results.incomplete.length,
      inapplicable: results.inapplicable.length,
    },
    results,
  };
}

function reportFolderName(finalUrl: string): string {
  const url = new URL(finalUrl);
  const hostname = url.hostname.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").slice(0, 60) || "page";
  const pathname = url.pathname
    .replace(/^\/+|\/+$/g, "")
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-|-$/g, "").slice(0, 60) || "root";
  const urlHash = createHash("sha256").update(url.toString()).digest("hex").slice(0, 12);

  return `${hostname}-${pathname}-${urlHash}`;
}

export function accessibilityReportPath(
  report: AccessibilityReport,
  scanId: string = randomUUID(),
): string {
  const scannedAt = report.metadata.scannedAt.replace(/[:.]/g, "-");
  return resolve(
    REPORTS_DIRECTORY,
    reportFolderName(report.metadata.finalUrl),
    `${scannedAt}-${scanId}.json`,
  );
}

export async function writeAccessibilityReport(
  report: AccessibilityReport,
  reportPath = accessibilityReportPath(report),
): Promise<string> {
  await mkdir(dirname(reportPath), { recursive: true });
  await writeFile(reportPath, JSON.stringify(report, null, 2) + "\n", {
    encoding: "utf8",
    flag: "wx",
  });
  return reportPath;
}

function navigationTimeoutMs(): number {
  const rawValue = process.env.A11Y_NAVIGATION_TIMEOUT_MS;
  if (rawValue === undefined) {
    return DEFAULT_NAVIGATION_TIMEOUT_MS;
  }

  const value = Number(rawValue);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error("A11Y_NAVIGATION_TIMEOUT_MS must be a positive number of milliseconds.");
  }

  return value;
}

function usage(): string {
  return "Usage: npm run scan:a11y -- <http-or-https-url>";
}

function printSummary(report: AccessibilityReport, reportPath: string): void {
  const { metadata, summary, results } = report;
  console.log("Accessibility scan completed\n");
  console.log(`Target: ${metadata.targetUrl}\n`);
  console.log(`Violations: ${summary.violations}`);
  console.log(`Passes: ${summary.passes}`);
  console.log(`Incomplete: ${summary.incomplete}`);
  console.log(`Inapplicable: ${summary.inapplicable}\n`);

  if (metadata.warnings.length > 0) {
    console.warn(`Warnings (${metadata.warnings.length}):`);
    for (const warning of metadata.warnings) {
      console.warn(`- ${warning}`);
    }
    console.log("");
  }

  if (results.violations.length > 0) {
    console.log("Violations:");
    for (const violation of results.violations) {
      console.log(
        `- ${violation.id} | ${violation.impact ?? "unknown"} | ${violation.description} | ${violation.nodes.length} affected node${violation.nodes.length === 1 ? "" : "s"}`,
      );
    }
    console.log("");
  }

  console.log(`Report: ${reportPath}`);
}

function assertSafeBrowserRequest(requestUrl: string): void {
  const url = new URL(requestUrl);

  // These are browser-local, non-network resources. All other schemes are
  // rejected by the HTTP(S)-only parser below, including file:.
  if (url.protocol === "data:" || url.protocol === "blob:") {
    return;
  }

  if (url.protocol === "ws:") {
    url.protocol = "http:";
  } else if (url.protocol === "wss:") {
    url.protocol = "https:";
  }
  parsePublicHttpUrl(url.toString());
}

async function blockUnsafeRequests(
  context: BrowserContext,
  page: Page,
  warnings: Set<string>,
): Promise<() => Error | undefined> {
  let blockedMainFrameError: Error | undefined;

  const recordBlockedRequest = (requestUrl: string, error: unknown, isMainFrame: boolean): void => {
    const errorMessage = error instanceof Error ? error.message : String(error);
    let hostname = "unknown host";
    try {
      hostname = new URL(requestUrl).hostname || hostname;
    } catch {
      // Keep malformed requests out of warning output except for the reason.
    }
    recordWarning(warnings, `Blocked request to ${hostname}: ${errorMessage}`);
    if (isMainFrame) {
      blockedMainFrameError ??= error instanceof Error ? error : new Error(errorMessage);
    }
  };

  await context.route("**/*", async (route) => {
    const request = route.request();
    const requestUrl = request.url();
    let isMainFrame = false;
    try {
      isMainFrame = request.isNavigationRequest() && request.frame() === page.mainFrame();
    } catch {
      // Detached frames are treated as non-main-frame resource failures.
    }
    try {
      assertSafeBrowserRequest(requestUrl);
      await route.continue();
    } catch (error) {
      recordBlockedRequest(requestUrl, error, isMainFrame);
      await route.abort("blockedbyclient");
    }
  });

  return () => blockedMainFrameError;
}

function recordWarning(warnings: Set<string>, warning: string): void {
  if (warnings.has(warning)) {
    return;
  }
  if (warnings.size < MAX_RECORDED_WARNINGS) {
    warnings.add(warning);
  } else {
    warnings.add("Additional blocked or failed requests were omitted.");
  }
}

function describeError(error: unknown): string {
  if (error instanceof UnsafeUrlError) {
    return error.message;
  }
  if (error instanceof Error) {
    if (error.name === "TimeoutError") {
      return `Navigation timed out: ${error.message}`;
    }
    return error.message;
  }
  return String(error);
}

export async function main(args: string[]): Promise<void> {
  if (args.length !== 1) {
    throw new Error(`Exactly one target URL is required.\n${usage()}`);
  }

  const target = parsePublicHttpUrl(args[0]);
  await assertPublicDnsResolution(target);

  const startedAt = Date.now();
  let browser: Browser | undefined;
  let proxy: Awaited<ReturnType<typeof startPinnedProxy>> | undefined;

  try {
    const warnings = new Set<string>();
    proxy = await startPinnedProxy((hostname, reason) => {
      recordWarning(warnings, `Outbound request to ${hostname} was blocked or failed: ${reason}`);
    });
    browser = await chromium.launch({
      // Remove Chromium's implicit localhost/link-local proxy bypass so these
      // destinations are rejected by the proxy instead of reached directly.
      proxy: { server: proxy.server, bypass: "<-loopback>" },
      args: ["--force-webrtc-ip-handling-policy=disable_non_proxied_udp"],
    });
    const context = await browser.newContext({ serviceWorkers: "block" });
    await context.addInitScript(() => {
      for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection"]) {
        Object.defineProperty(globalThis, name, {
          configurable: true,
          value: undefined,
          writable: false,
        });
      }
    });
    const page = await context.newPage();
    const timeout = navigationTimeoutMs();
    page.setDefaultNavigationTimeout(timeout);
    const getBlockedMainFrameError = await blockUnsafeRequests(context, page, warnings);

    let navigationResponse: PlaywrightResponse | null = null;
    try {
      navigationResponse = await page.goto(target.toString(), { waitUntil: "load" });
    } catch (error) {
      throw getBlockedMainFrameError() ?? error;
    }

    const blockedMainFrameError = getBlockedMainFrameError();
    if (blockedMainFrameError !== undefined) {
      throw blockedMainFrameError;
    }
    if (navigationResponse !== null && navigationResponse.status() >= 400) {
      throw new Error(`The target page returned HTTP ${navigationResponse.status()}.`);
    }

    try {
      await page.waitForLoadState("networkidle", { timeout: Math.min(timeout, 5_000) });
    } catch (error) {
      if (!(error instanceof Error) || error.name !== "TimeoutError") {
        throw error;
      }
    }

    const finalUrl = parsePublicHttpUrl(page.url());
    await assertPublicDnsResolution(finalUrl);

    const results = await scanAccessibilityPage(page);
    const postScanBlockedMainFrameError = getBlockedMainFrameError();
    if (postScanBlockedMainFrameError !== undefined) {
      throw postScanBlockedMainFrameError;
    }

    const report = createAccessibilityReport(
      target.toString(),
      finalUrl.toString(),
      startedAt,
      results,
      [...warnings],
    );

    const reportPath = await writeAccessibilityReport(report);
    printSummary(report, reportPath);
  } finally {
    try {
      await browser?.close();
    } finally {
      await proxy?.close();
    }
  }
}

if (isCliEntry(import.meta.url, process.argv[1])) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(`Accessibility scan failed: ${describeError(error)}`);
    process.exitCode = 1;
  });
}
