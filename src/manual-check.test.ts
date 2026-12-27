import assert from "node:assert/strict";
import test from "node:test";
import { MANUAL_CHECK_ITEMS, contradictions, manualCheckTemplate, parseManualCheck } from "./manual-check.js";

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

test("points out an approved question that a confirmed finding contradicts", () => {
  const issues = [{ id: "video-caption-1", criteria: [{ id: "1.2.2", level: "A" as const }] }];
  const check = (status: string, verdict: string) => contradictions(parseManualCheck(JSON.stringify({
    items: [{ id: "media", status, notes: "x" }, { id: "zoom", status: "ok" }],
    findings: [{ id: "video-caption-1", verdict }],
  }), "test"), issues);
  assert.equal(check("ok", "confirmed").length, 1);
  assert.match(check("ok", "confirmed")[0], /Video en geluid/);
  assert.deepEqual(check("problem", "confirmed"), []);
  assert.deepEqual(check("ok", "dismissed"), []);
});
