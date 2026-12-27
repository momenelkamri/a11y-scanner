import assert from "node:assert/strict";
import test from "node:test";
import { MANUAL_CHECK_ITEMS, correctionNotices, manualCheckTemplate, manualResults, parseManualCheck } from "./manual-check.js";

const parse = (value: unknown) => parseManualCheck(JSON.stringify(value), "handmatig.json");

test("reads the template it writes", () => {
  for (const language of ["nl", "en"] as const) {
    const template = manualCheckTemplate(language);
    assert.deepEqual(parse(template), template);
    assert.equal(template.items.length, MANUAL_CHECK_ITEMS.length);
    assert.ok(template.items.every(({ status }) => status === "not-checked"));
  }
});

test("explains mistakes in a filled-in checklist", () => {
  assert.throws(() => parse({ items: [{ id: "keyboard", status: "goed" }] }), /items\[0\]\.status: moet een van deze waarden zijn/);
  assert.throws(() => parse({ items: [{ id: "onbekend" }] }), /items\[0\]\.id: moet een van deze waarden zijn/);
  assert.throws(() => parse({ items: [{ id: "keyboard", status: "problem", notes: " " }] }), /items\[0\]\.notes: beschrijf het gevonden probleem/);
  assert.throws(() => parse({ items: [{ id: "keyboard" }, { id: "keyboard" }] }), /elke id mag maar één keer voorkomen/);
  assert.throws(() => parse({ checkedOn: "22-12-2026" }), /checkedOn/);
});

test("lets a confirmed finding outweigh an answer that denies the problem", () => {
  const issues = [{ id: "video-caption-1", criteria: [{ id: "1.2.2", level: "A" as const }] }];
  const check = (status: string, verdict: string) => {
    const manual = parse({ items: [{ id: "media", status, notes: "x" }, { id: "zoom", status: "ok" }], findings: [{ id: "video-caption-1", verdict }] });
    const results = manualResults(manual, issues);
    assert.equal(results.find(({ item }) => item.id === "zoom")?.status, "ok");
    return { status: results.find(({ item }) => item.id === "media")?.status, notices: correctionNotices(manual, issues).length };
  };
  assert.deepEqual(check("ok", "confirmed"), { status: "problem", notices: 1 });
  assert.deepEqual(check("not-applicable", "confirmed"), { status: "problem", notices: 1 });
  assert.deepEqual(check("problem", "confirmed"), { status: "problem", notices: 0 });
  assert.deepEqual(check("not-checked", "confirmed"), { status: "not-checked", notices: 0 });
  assert.deepEqual(check("ok", "dismissed"), { status: "ok", notices: 0 });
});

test("accepts a problem without notes when a finding is confirmed", () => {
  const items = [{ id: "media", status: "problem" }];
  assert.equal(parse({ items, findings: [{ id: "a", verdict: "confirmed" }] }).items[0].status, "problem");
  assert.throws(() => parse({ items, findings: [{ id: "a", verdict: "dismissed" }] }), /beschrijf het gevonden probleem/);
});
