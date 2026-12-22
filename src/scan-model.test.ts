import assert from "node:assert/strict";
import test from "node:test";
import { parseSiteScan, type PageRun, type SiteScan } from "./scan-model.js";

const run: PageRun = {
  status: "ok",
  viewport: { id: "desktop", width: 1280, height: 720 },
  state: { id: "default", label: "Standaard" },
  finalUrl: "https://shop.example/",
  title: "Shop",
  httpStatus: 200,
  cookieBanner: "absent",
  startedAt: "2026-12-21T10:00:00.000Z",
  durationMs: 10,
  warnings: [],
  findings: [{
    ruleId: "image-alt",
    source: "axe",
    norm: "wcag21",
    outcome: "fail",
    impact: "critical",
    criteria: [{ id: "1.1.1", level: "A" }],
    tags: ["wcag2a", "wcag111"],
    help: "Images must have alternative text",
    description: "Ensure images have alternative text",
    helpUrl: "https://dequeuniversity.com/rules/axe/image-alt",
    nodes: [{ target: ["img"], html: "<img>", summary: "Fix this" }],
  }],
  passedRuleIds: ["button-name"],
};

function scanWith(runs: unknown[], extra: Record<string, unknown> = {}): string {
  const scan: Record<keyof Omit<SiteScan, "issues">, unknown> = {
    schemaVersion: 1,
    tool: { name: "accessibility-scanner", version: "0", axeVersion: "4", browserVersion: "1" },
    startUrl: "https://shop.example/",
    startedAt: "2026-12-21T10:00:00.000Z",
    finishedAt: "2026-12-21T10:00:01.000Z",
    crawl: { maxPages: 25, sitemap: { status: "not-found", files: [], pages: 0 }, skippedPages: 0, warnings: [] },
    pages: [{ url: "https://shop.example/", source: "start", runs }],
  };
  return JSON.stringify({ ...scan, ...extra });
}

test("reads a valid scan", () => {
  assert.deepEqual(parseSiteScan(scanWith([run]), "scan.json").pages[0].runs, [run]);
});

test("requires a reason for an unreliable run and refuses findings on it", () => {
  const { findings, passedRuleIds, ...base } = run;
  const unreliable = { ...base, status: "unreliable", reason: "empty", detail: "Geen inhoud" };
  assert.equal(parseSiteScan(scanWith([unreliable]), "scan.json").pages[0].runs[0].status, "unreliable");
  assert.throws(
    () => parseSiteScan(scanWith([{ ...unreliable, findings, passedRuleIds }]), "scan.json"),
    /onbekende instelling "findings", "passedRuleIds"/,
  );
  assert.throws(
    () => parseSiteScan(scanWith([{ ...base, status: "unreliable" }]), "scan.json"),
    /runs\[0\]\.reason/,
  );
});

test("explains invalid scans with the location of the problem", () => {
  assert.throws(() => parseSiteScan("{", "scan.json"), /scan\.json is geen geldige JSON/);
  assert.throws(() => parseSiteScan("{}", "scan.json"), /schemaVersion: ontbreekt/);
  assert.throws(
    () => parseSiteScan(scanWith([run], { schemaVersion: 99 }), "scan.json"),
    /schemaversie 99, maar deze tool leest versie 1/,
  );
  assert.throws(
    () => parseSiteScan(scanWith([{ ...run, viewport: { id: "tablet", width: 1, height: 1 } }]), "scan.json"),
    /pages\[0\]\.runs\[0\]\.viewport\.id/,
  );
  assert.throws(() => parseSiteScan(scanWith([]), "scan.json"), /pages\[0\]\.runs: moet minstens 1/);
});
