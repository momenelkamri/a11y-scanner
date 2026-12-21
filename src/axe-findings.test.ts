import assert from "node:assert/strict";
import test from "node:test";
import type { Result } from "axe-core";
import { classifyAxeResults, criteriaFromTags } from "./axe-findings.js";

function result(id: string, tags: string[]): Result {
  return {
    id,
    tags,
    impact: null as unknown as Result["impact"],
    help: id,
    description: id,
    helpUrl: "https://example.com",
    nodes: [{ target: ["#x"], html: "<p>", any: [], all: [], none: [] }],
  } as Result;
}

test("reads criterion numbers and levels from axe tags", () => {
  assert.deepEqual(criteriaFromTags(["cat.color", "wcag2aa", "wcag143"]), [{ id: "1.4.3", level: "AA" }]);
  assert.deepEqual(criteriaFromTags(["wcag21aa", "wcag1412"]), [{ id: "1.4.12", level: "AA" }]);
  assert.deepEqual(criteriaFromTags(["wcag2a", "wcag244", "wcag412", "TTv5"]), [
    { id: "2.4.4", level: "A" },
    { id: "4.1.2", level: "A" },
  ]);
  assert.deepEqual(criteriaFromTags(["best-practice", "cat.semantics"]), []);
});

test("keeps WCAG 2.1, WCAG 2.2, best practices and undecided results apart", () => {
  const { findings, passedRuleIds } = classifyAxeResults({
    violations: [
      result("a", ["wcag2aa", "wcag143"]),
      result("b", ["wcag22aa", "wcag258"]),
      result("c", ["best-practice"]),
      result("d", ["some-future-tag"]),
    ],
    incomplete: [result("a", ["wcag2aa", "wcag143"])],
    passes: [result("z", ["wcag2a"]), result("y", ["wcag2a"])],
  });
  assert.deepEqual(findings.map(({ ruleId, norm, outcome }) => [ruleId, norm, outcome]), [
    ["a", "wcag21", "fail"],
    ["b", "wcag22", "fail"],
    ["c", "best-practice", "fail"],
    ["d", "best-practice", "fail"],
    ["a", "wcag21", "review"],
  ]);
  assert.deepEqual(passedRuleIds, ["y", "z"]);
});
