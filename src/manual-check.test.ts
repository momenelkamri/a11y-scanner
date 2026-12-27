import assert from "node:assert/strict";
import test from "node:test";
import { MANUAL_CHECK_ITEMS, manualCheckTemplate, parseManualCheck } from "./manual-check.js";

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
