import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { compareScans, describeComparison, main, type Comparison } from "./compare.js";
import { finding, okRun, siteScan, unreliableRun } from "./fixtures/scan-data.js";
import type { Finding, KeyboardLog, PageRun, SiteScan } from "./scan-model.js";

const MOBILE = { id: "mobile" as const, width: 390, height: 844 };

function on(selector: string, values: Partial<Finding> = {}): Finding {
  return finding({ nodes: [{ target: [selector], html: "<i>", summary: "" }], ...values });
}

/** Changes facts of a run that the fixture keeps fixed. */
function withFacts(run: PageRun, facts: Partial<PageRun>): PageRun {
  return { ...run, ...facts } as PageRun;
}

function atFlowStep(run: PageRun, id = "bestellen/kassa"): PageRun {
  return withFacts(run, { state: { id, label: "Kassa" } });
}

/** Rule ids per outcome of the comparison; empty groups are left out. */
function groups(before: SiteScan, after: SiteScan): Record<string, string[]> {
  const comparison = compareScans(before, after);
  return Object.fromEntries((Object.keys(comparison) as (keyof Comparison)[])
    .map((key): [string, string[]] => [key, comparison[key].map((entry) => ("issue" in entry ? entry.issue : entry).ruleId)])
    .filter(([, rules]) => rules.length > 0));
}

function compareRuns(before: PageRun, after: PageRun): Record<string, string[]> {
  return groups(siteScan({ "/a": [before] }), siteScan({ "/a": [after] }));
}

test("tells resolved, new and open problems apart", () => {
  const before = siteScan({ "/": [okRun([on("#weg"), on("li:nth-child(1) > img", { ruleId: "label" })])] });
  const after = siteScan({ "/": [okRun([on("li:nth-child(3) > img", { ruleId: "label" }), on("#nieuw", { ruleId: "link-name" })])] });
  assert.deepEqual(groups(before, after), { resolved: ["image-alt"], open: ["label"], added: ["link-name"] });
  assert.deepEqual(groups(before, before), { open: ["image-alt", "label"] });
});

test("never calls a problem resolved when its page was not scanned again with success", () => {
  const found = okRun([finding()]);
  const before = siteScan({ "/a": [found], "/b": [found] });
  const reasons = (after: SiteScan): unknown => compareScans(before, after).unchecked
    .map((entry) => [entry.reasons, entry.resolvedPlaces, entry.totalPlaces]);

  assert.deepEqual(reasons(siteScan({ "/a": [okRun([])] })), [[["missing"], 1, 2]]);
  assert.deepEqual(reasons(siteScan({ "/a": [okRun([])], "/b": [unreliableRun()] })), [[["unreliable"], 1, 2]]);
  assert.deepEqual(reasons(siteScan({ "/c": [okRun([])] })), [[["missing"], 0, 2]]);
  assert.deepEqual(groups(before, siteScan({ "/a": [okRun([])], "/b": [okRun([])] })), { resolved: ["image-alt"] });
  // The address of a page may be written differently.
  assert.deepEqual(groups(before, siteScan({ "/a/": [okRun([])], "/b?utm_source=x": [okRun([])] })), { resolved: ["image-alt"] });
});

test("requires the same viewport and state", () => {
  const onPhone = okRun([finding()], { viewport: MOBILE } as object);
  const inMenu = okRun([finding()], { state: { id: "menu", label: "Menu" } });
  assert.deepEqual(compareRuns(onPhone, okRun([])), { unchecked: ["image-alt"] });
  assert.deepEqual(compareRuns(inMenu, okRun([])), { unchecked: ["image-alt"] });
  assert.deepEqual(compareRuns(inMenu, okRun([], { state: { id: "menu", label: "Menu" } })), { resolved: ["image-alt"] });
});

test("does not trust a page that now redirects or hides behind a cookie banner", () => {
  const at = (path: string, findings: Finding[]): PageRun => withFacts(okRun(findings), { finalUrl: `https://shop.example${path}` });
  assert.deepEqual(compareRuns(at("/a", [finding()]), at("/", [])), { unchecked: ["image-alt"] });
  assert.deepEqual(compareRuns(at("/a", [finding()]), at("/a/", [])), { resolved: ["image-alt"] });
  assert.deepEqual(compareRuns(okRun([finding()]), withFacts(okRun([]), { cookieBanner: "not-accepted" })), { unchecked: ["image-alt"] });
});

test("recognises a flow step whatever address it had, and only when it succeeded", () => {
  const before = siteScan({ "/checkout/abc": [atFlowStep(okRun([finding()]))] });
  assert.deepEqual(groups(before, siteScan({ "/checkout/xyz": [atFlowStep(okRun([]))] })), { resolved: ["image-alt"] });
  assert.deepEqual(groups(before, siteScan({ "/checkout/xyz": [atFlowStep(okRun([finding()]))] })), { open: ["image-alt"] });
  assert.deepEqual(groups(before, siteScan({ "/product": [atFlowStep(unreliableRun())] })), { unchecked: ["image-alt"] });
  // The same page without the flow has an empty cart.
  assert.deepEqual(groups(before, siteScan({ "/checkout/abc": [okRun([])] })), { unchecked: ["image-alt"] });
});

test("believes the keyboard check only where it passed", () => {
  const focus = on("#link", { ruleId: "keyboard-focus-visible", source: "keyboard", outcome: "review" });
  const walk = (ending: KeyboardLog["ending"], selectors: string[]): PageRun => withFacts(okRun([]), {
    keyboard: { ending, stops: selectors.map((selector) => ({ target: [selector], description: "", focusVisible: true })) },
  });
  assert.deepEqual(compareRuns(okRun([focus]), okRun([])), { unchecked: ["keyboard-focus-visible"] });
  assert.deepEqual(compareRuns(okRun([focus]), walk("trap", ["#eerder"])), { unchecked: ["keyboard-focus-visible"] });
  assert.deepEqual(compareRuns(okRun([focus]), walk("limit", ["#link"])), { resolved: ["keyboard-focus-visible"] });
  assert.deepEqual(compareRuns(okRun([focus]), walk("end", [])), { resolved: ["keyboard-focus-visible"] });
});

test("keeps a failure open when axe can no longer decide", () => {
  const fail = okRun([on("#tekst", { ruleId: "color-contrast" })]);
  const doubt = okRun([on("#tekst", { ruleId: "color-contrast", outcome: "review" })]);
  assert.deepEqual(compareRuns(fail, doubt), { open: ["color-contrast"] });
  assert.deepEqual(compareRuns(doubt, fail), { open: ["color-contrast"] });
  const [before, after] = [siteScan({ "/a": [fail] }), siteScan({ "/a": [doubt] })];
  assert.match(describeComparison(before, after, compareScans(before, after)), /Was WCAG 2\.1-fout, nu twijfelgeval/);
  // Both existed on different pages: the failure is gone, the doubt remains.
  assert.deepEqual(groups(siteScan({ "/a": [doubt] }), siteScan({ "/a": [doubt], "/b": [fail] })),
    { open: ["color-contrast"], firstChecked: ["color-contrast"] });
});

test("does not call a problem new on a page that was not scanned before", () => {
  const empty = siteScan({ "/a": [okRun([])], "/b": [unreliableRun()] });
  assert.deepEqual(groups(empty, siteScan({ "/b": [okRun([finding()])] })), { firstChecked: ["image-alt"] });
  assert.deepEqual(groups(empty, siteScan({ "/c": [okRun([finding()])] })), { firstChecked: ["image-alt"] });
  assert.deepEqual(groups(empty, siteScan({ "/a": [okRun([finding()])], "/c": [okRun([finding()])] })), { added: ["image-alt"] });
});

test("reports how many places of an open problem changed", () => {
  const found = okRun([finding()]);
  const before = siteScan({ "/a": [found], "/b": [found], "/c": [found] });
  const after = siteScan({ "/a": [found], "/b": [okRun([])] });
  const comparison = compareScans(before, after);
  assert.deepEqual(comparison.open.map(({ resolvedPlaces, uncheckedPlaces }) => [resolvedPlaces, uncheckedPlaces]), [[1, 1]]);
  assert.match(describeComparison(before, after, comparison), /weg op 1 plek, niet opnieuw gecontroleerd op 1 plek/);
});

test("refuses scans that cannot be compared", () => {
  const scan = siteScan({ "/": [okRun([])] });
  assert.throws(() => compareScans(scan, { ...scan, startUrl: "https://andere.example/" }), /verschillende sites/);
  assert.throws(() => compareScans({ ...scan, startedAt: "2027-01-01T00:00:00.000Z" }, scan), /nieuwer dan de tweede/);
  assert.doesNotThrow(() => compareScans(scan, { ...scan, startUrl: "https://www.shop.example/" }));
});

test("prints the comparison without control characters from the site", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "a11y-compare-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const [oldPath, newPath] = [join(folder, "oud.json"), join(folder, "nieuw.json")];
  const old = siteScan({ "/a": [okRun([on("#x\u001b[2J\u202e")])] });
  await writeFile(oldPath, JSON.stringify(old));
  const renewed = siteScan({ "/a": [okRun([])] });
  await writeFile(newPath, JSON.stringify({ ...renewed, tool: { ...renewed.tool, axeVersion: "5.0.0" } }));

  const lines: string[] = [];
  t.mock.method(console, "log", (line: string) => lines.push(line));
  await main([oldPath, newPath]);
  const output = lines.join("\n");
  assert.match(output, /Opgelost: +1 {2}\(WCAG 2\.1-fouten: 1\)/);
  assert.match(output, /verschillende versies van axe-core/);
  assert.doesNotMatch(output, /[\u001b\u202e]/);

  await assert.rejects(main([oldPath]), /precies twee scanbestanden/);
  await assert.rejects(main([oldPath, join(folder, "weg.json")]), /kan niet worden gelezen \(ENOENT\)/);
});
