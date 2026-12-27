import { buildIssues } from "../issues.js";
import type { Finding, PageRun, ScannedPage, SiteScan } from "../scan-model.js";

/** Builds small scans for report tests, without a browser. */

export function finding(values: Partial<Finding> = {}): Finding {
  return {
    ruleId: "image-alt",
    source: "axe",
    norm: "wcag21",
    outcome: "fail",
    impact: "critical",
    criteria: [{ id: "1.1.1", level: "A" }],
    tags: [],
    help: "Images must have alternative text",
    description: "",
    helpUrl: "https://dequeuniversity.com/rules/axe/4.14/image-alt",
    nodes: [{ target: ["img"], html: "<img src=\"a.png\">", summary: "" }],
    ...values,
  };
}

const BASE = {
  viewport: { id: "desktop" as const, width: 1280, height: 720 },
  state: { id: "default", label: "Standaard" },
  finalUrl: null,
  title: "",
  httpStatus: 200,
  cookieBanner: "absent" as const,
  startedAt: "2026-12-22T10:00:00.000Z",
  durationMs: 1,
  warnings: [],
};

export function okRun(findings: Finding[], values: Partial<typeof BASE> = {}): PageRun {
  return { ...BASE, ...values, status: "ok", findings, passedRuleIds: [] };
}

export function unreliableRun(detail = "De pagina bleef leeg."): PageRun {
  return { ...BASE, status: "unreliable", reason: "empty", detail };
}

export function siteScan(pages: Record<string, PageRun[]>, screenshots?: ReadonlyMap<string, string>): SiteScan {
  const scanned = Object.entries(pages).map(([path, runs]): ScannedPage =>
    ({ url: `https://shop.example${path}`, source: "link", runs }));
  return {
    schemaVersion: 1,
    tool: { name: "accessibility-scanner", version: "0", axeVersion: "4.14.0", browserVersion: "1" },
    startUrl: "https://shop.example/",
    startedAt: "2026-12-22T10:00:00.000Z",
    finishedAt: "2026-12-22T10:01:00.000Z",
    crawl: { onlyNamed: false, maxPages: 25, sitemap: { status: "not-found", files: [], pages: 0 }, skippedPages: 0, warnings: [] },
    pages: scanned,
    issues: buildIssues(scanned, screenshots),
  };
}
