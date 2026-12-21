import assert from "node:assert/strict";
import test from "node:test";
import { findPageProblem, type PageSnapshot } from "./page-readiness.js";

function reasonFor(changes: Partial<PageSnapshot>, status: number | null = 200): string | undefined {
  return findPageProblem({
    contentType: "text/html",
    title: "Testwinkel",
    heading: "Welkom",
    textLength: 5_000,
    mainIsEmpty: false,
    hasChallenge: false,
    ...changes,
  }, status, 50)?.reason;
}

test("accepts an ordinary page", () => {
  assert.equal(reasonFor({}), undefined);
  assert.equal(reasonFor({ title: "Fles 500 ml" }), undefined);
  assert.equal(reasonFor({ title: "Jeans model 501" }), undefined);
  assert.equal(reasonFor({ title: "Foutmeldingen in formulieren" }), undefined);
});

test("recognises empty pages", () => {
  assert.equal(reasonFor({ textLength: 0 }), "empty");
  assert.equal(reasonFor({ textLength: 49 }), "empty");
  assert.equal(reasonFor({ mainIsEmpty: true }), "empty");
});

test("recognises error pages, also when they return HTTP 200", () => {
  assert.equal(reasonFor({}, 404), "error-page");
  assert.equal(reasonFor({}, 503), "error-page");
  assert.equal(reasonFor({ contentType: "application/json" }), "error-page");
  for (const title of ["404", "404 - Testwinkel", "Pagina niet gevonden", "Page not found", "500 Internal Server Error", "Fout 500"]) {
    assert.equal(reasonFor({ title }), "error-page", title);
  }
  assert.equal(reasonFor({ heading: "Deze pagina bestaat niet" }), "error-page");
});

test("recognises bot checks, but not long pages that mention them", () => {
  assert.equal(reasonFor({}, 403), "blocked");
  assert.equal(reasonFor({}, 429), "blocked");
  assert.equal(reasonFor({ title: "Just a moment...", textLength: 100 }, 503), "blocked");
  assert.equal(reasonFor({ hasChallenge: true, textLength: 100 }), "blocked");
  assert.equal(reasonFor({ title: "Access denied: a history" }), undefined);
});
