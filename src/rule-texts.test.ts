import assert from "node:assert/strict";
import axe from "axe-core";
import test from "node:test";
import { hasRuleText, ruleText } from "./rule-texts.js";

const SCANNED_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa", "best-practice"];

test("has a text for every axe rule that a scan can run", () => {
  const rules = axe.getRules(SCANNED_TAGS)
    .filter(({ tags }) => !tags.includes("experimental") && !tags.includes("deprecated"));
  assert.ok(rules.length > 80);
  assert.deepEqual(rules.map(({ ruleId }) => ruleId).filter((id) => !hasRuleText(id)), []);
});

test("gives every text in both languages, with translated examples", () => {
  const ids = [...axe.getRules(SCANNED_TAGS).map(({ ruleId }) => ruleId), "keyboard-focus-visible", "keyboard-focus-trap", "keyboard-focus-lost"]
    .filter(hasRuleText);
  for (const id of ids) {
    const nl = ruleText(id, "nl");
    const en = ruleText(id, "en");
    assert.ok(nl !== undefined && en !== undefined);
    for (const text of [nl, en]) {
      assert.ok(text.title.length > 5 && text.explanation.length > 20 && text.fix.length > 20, id);
      // A leftover "[Nederlands|English]" would end up in the report.
      assert.doesNotMatch(`${text.example?.before}${text.example?.after}`, /\[[^\]]*\|/, id);
    }
    assert.notEqual(nl.explanation, en.explanation, id);
    // The report addresses the client with "u".
    assert.doesNotMatch(`${nl.title} ${nl.explanation} ${nl.fix}`, /\b(je|jij|jouw|jullie)\b/, id);
  }
  assert.match(ruleText("button-name", "nl")?.example?.after ?? "", /Zoeken/);
  assert.match(ruleText("button-name", "en")?.example?.after ?? "", /Search/);
});

test("has no text for an unknown rule or a built-in property name", () => {
  assert.equal(ruleText("nieuwe-regel", "nl"), undefined);
  assert.equal(ruleText("constructor", "nl"), undefined);
});
