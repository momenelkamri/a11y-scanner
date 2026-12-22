import assert from "node:assert/strict";
import { access, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parseConfig } from "./config.js";
import { SHOP_KEYBOARD, SHOP_PAGES, SHOP_STATES, startShop } from "./fixtures/shop.js";
import { buildIssues, issueId, templateSelector } from "./issues.js";
import type { Finding, PageRun, ScannedPage } from "./scan-model.js";
import { siteScanSchema } from "./scan-model.js";
import { scanSite } from "./scan.js";
import { allowLocalTarget } from "./url-security.js";

test("reduces a selector to the template of the element", () => {
  const cases: [string, string][] = [
    ["#nieuwsbrief-email", "#nieuwsbrief-email"],
    ["ul > li:nth-child(3) > a", "ul > li > a"],
    [".grid > div:nth-of-type(2) .card:nth-last-child(1)", ".grid > div .card"],
    ["img[alt=\"Werk en Inkomen (W&I)\"]", "img[alt]"],
    ["a[href='/product/12']", "a[href]"],
    ["input[type=\"email\"]", "input[type=\"email\"]"],
    ["#product-123 > .css-1a2b3c", "#product-* > .css-*"],
    [".col-6.mt_4", ".col-*.mt_*"],
    ["main   >  p", "main > p"],
  ];
  for (const [selector, template] of cases) {
    assert.equal(templateSelector(selector), template, selector);
  }
});

test("gives the same element the same id, and different problems different ids", () => {
  const finding = { ruleId: "color-contrast", outcome: "fail" as const };
  const id = issueId(finding, { target: [".product:nth-child(1) > .price"] });
  assert.match(id, /^color-contrast-[0-9a-f]{10}$/);
  assert.equal(issueId(finding, { target: [".product:nth-child(7) > .price"] }), id);
  assert.notEqual(issueId({ ...finding, outcome: "review" }, { target: [".product > .price"] }), id);
  assert.notEqual(issueId({ ...finding, ruleId: "link-name" }, { target: [".product > .price"] }), id);
  assert.notEqual(issueId(finding, { target: [".product > .old-price"] }), id);
  assert.notEqual(issueId(finding, { target: ["iframe", ".product > .price"] }), id);
  // Fixed value: a change breaks the comparison with earlier scans.
  assert.equal(issueId({ ruleId: "label", outcome: "fail" }, { target: ["#nieuwsbrief-email"] }), "label-0a4a31da69");
});

test("combines findings over pages, viewports and states", () => {
  const finding = (impact: Finding["impact"], selector: string, ruleId = "label"): Finding => ({
    ruleId, source: "axe", norm: "wcag21", outcome: "fail", impact,
    criteria: [{ id: "1.3.1", level: "A" }], tags: [], help: "", description: "", helpUrl: "",
    nodes: [{ target: [selector], html: "<input>", summary: "" }],
  });
  const run = (viewportId: "desktop" | "mobile", stateId: string, findings: Finding[]): PageRun => ({
    status: "ok", viewport: { id: viewportId, width: 1, height: 1 }, state: { id: stateId, label: stateId },
    finalUrl: null, title: "", httpStatus: 200, cookieBanner: "absent", startedAt: "2026-12-22T10:00:00.000Z",
    durationMs: 1, warnings: [], findings, passedRuleIds: [],
  });
  const pages: ScannedPage[] = [
    { url: "https://shop.example/", source: "start", runs: [
      run("desktop", "default", [finding("moderate", "li:nth-child(1) > input"), finding("minor", "img", "image-alt")]),
      run("mobile", "menu", [finding("critical", "li:nth-child(2) > input")]),
    ] },
    { url: "https://shop.example/b", source: "link", runs: [
      run("desktop", "default", [finding("serious", "li:nth-child(9) > input")]),
      { ...run("mobile", "default", []), status: "unreliable", reason: "empty", detail: "Leeg" } as PageRun,
    ] },
  ];
  const labelId = issueId({ ruleId: "label", outcome: "fail" }, { target: ["li > input"] });
  const issues = buildIssues(pages, new Map([[labelId, `screenshots/${labelId}.jpg`]]));
  assert.deepEqual(issues.map(({ ruleId, impact, occurrences }) =>
    [ruleId, impact, occurrences.map(({ pageUrl, viewportId, stateId }) => `${pageUrl} ${viewportId} ${stateId}`)]), [
    ["label", "critical", [
      "https://shop.example/ desktop default",
      "https://shop.example/ mobile menu",
      "https://shop.example/b desktop default",
    ]],
    ["image-alt", "minor", ["https://shop.example/ desktop default"]],
  ]);
  assert.equal(issues[0].screenshot, `screenshots/${labelId}.jpg`);
  assert.equal(issues[1].screenshot, null);
});

test("turns a full scan of the test shop into one issue per known problem, each with a screenshot", async (t) => {
  const shop = await startShop();
  const folder = await mkdtemp(join(tmpdir(), "a11y-issues-"));
  t.after(async () => {
    await shop.close();
    await rm(folder, { recursive: true, force: true });
  });
  const config = parseConfig({
    pauseMs: 0,
    concurrency: 3,
    contentTimeoutMs: 2_000,
    cookieBanner: { acceptSelectors: ["#cookies-accepteren"] },
    states: SHOP_STATES.map(({ id, label, path, click, waitFor }) =>
      ({ id, label, click, waitFor, ...(id === "menu" ? {} : { pages: [path] }) })),
  });
  const scan = await scanSite(shop.origin, config, {
    policy: allowLocalTarget(shop.origin),
    screenshotDirectory: join(folder, "screenshots"),
  });
  siteScanSchema.parse(scan);

  const expected = [
    ...SHOP_PAGES.flatMap(({ findings }) => findings),
    ...SHOP_STATES.map(({ finding }) => finding),
    { ruleId: "keyboard-focus-visible", outcome: "review", selector: SHOP_KEYBOARD.invisibleFocus.selector },
    { ruleId: "keyboard-focus-trap", outcome: "review", selector: SHOP_KEYBOARD.focusTrap.selector },
  ].map(({ ruleId, outcome, selector }) => `${ruleId} ${outcome} ${selector}`);
  const actual = scan.issues.map(({ ruleId, outcome, occurrences }) =>
    `${ruleId} ${outcome} ${occurrences[0].node.target.join(" ")}`);
  assert.deepEqual(actual.sort(), [...new Set(expected)].sort());

  const pagesOf = (ruleId: string): number =>
    new Set(scan.issues.find((issue) => issue.ruleId === ruleId)?.occurrences.map(({ pageUrl }) => pageUrl)).size;
  assert.equal(pagesOf("label"), SHOP_PAGES.length, "the newsletter field is one issue on every page");
  assert.equal(pagesOf("select-name"), 2);

  for (const issue of scan.issues) {
    assert.ok(issue.screenshot !== null, `${issue.id} has a screenshot`);
    await access(join(folder, issue.screenshot));
  }
  assert.deepEqual(shop.writes, []);
});
