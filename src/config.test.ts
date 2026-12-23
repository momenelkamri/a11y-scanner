import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { KNOWN_COOKIE_ACCEPT_SELECTORS, loadConfig, parseConfig } from "./config.js";
import { InvalidInputError } from "./schema-errors.js";

function messageFor(value: unknown): string {
  try {
    parseConfig(value);
  } catch (error) {
    assert.ok(error instanceof InvalidInputError);
    return error.message;
  }
  assert.fail(`Expected ${JSON.stringify(value)} to be rejected.`);
}

test("fills in safe defaults", async () => {
  const config = await loadConfig(undefined);
  assert.equal(config.language, "nl");
  assert.equal(config.maxPages, 25);
  assert.equal(config.concurrency, 1);
  assert.ok(config.pauseMs > 0);
  assert.deepEqual(config.cookieBanner, { acceptSelectors: KNOWN_COOKIE_ACCEPT_SELECTORS, timeoutMs: 5_000 });
  assert.deepEqual(config.states, []);
});

test("accepts a complete configuration", () => {
  const config = parseConfig({
    language: "en",
    maxPages: 10,
    criticalUrls: ["/checkout", "https://shop.example/contact"],
    cookieBanner: { acceptSelectors: ["#accept"] },
    states: [{ id: "menu", label: "Menu", click: ["#menu"], waitFor: "nav", viewports: ["mobile"] }],
    report: { companyName: "Bureau", color: "#1a5fb4" },
  });
  assert.equal(config.states[0].id, "menu");
  assert.deepEqual(config.cookieBanner.acceptSelectors, ["#accept"], "an own list replaces the known one");
  assert.equal(config.report.companyName, "Bureau");
});

test("names the setting and the problem for invalid values", () => {
  assert.match(messageFor({ maxPages: 0 }), /maxPages: moet minstens 1 zijn/);
  assert.match(messageFor({ maxPages: "25" }), /maxPages: moet een getal zijn/);
  assert.match(messageFor({ concurrency: 50 }), /concurrency: mag hoogstens 4 zijn/);
  assert.match(messageFor({ maxPagina: 5 }), /onbekende instelling "maxPagina"/);
  assert.match(messageFor({ language: "de" }), /language: moet een van deze waarden zijn: "nl", "en"/);
  assert.match(messageFor({ criticalUrls: ["/ok", "checkout"] }), /criticalUrls\[1\]: moet met \/ beginnen/);
  assert.match(messageFor({ criticalUrls: ["//evil.example"] }), /criticalUrls\[0\]/);
  assert.match(messageFor({ criticalUrls: ["file:///etc/passwd"] }), /criticalUrls\[0\]/);
  assert.match(messageFor({ report: { color: "red" } }), /report\.color: moet een kleurcode zijn/);
});

test("reports missing, duplicate and reserved states", () => {
  const menu = { id: "menu", label: "Menu", click: ["#menu"], waitFor: "nav" };
  assert.match(messageFor({ states: [{ id: "menu", label: "Menu", click: ["#menu"] }] }), /states\[0\]\.waitFor: ontbreekt/);
  assert.match(messageFor({ states: [{ ...menu, click: [] }] }), /states\[0\]\.click: moet minstens 1 onderdeel/);
  assert.match(messageFor({ states: [menu, menu] }), /states: elke id mag maar één keer/);
  assert.match(messageFor({ states: [{ ...menu, id: "default" }] }), /"default" is gereserveerd/);
});

test("checks flows and their steps", () => {
  const step = { id: "wagen", label: "Winkelwagen", click: ["#toevoegen"], waitFor: "#wagen" };
  const flow = { id: "bestellen", label: "Bestellen", start: "/product/jas", steps: [step] };
  assert.equal(parseConfig({ flows: [flow] }).flows[0].steps[0].waitFor, "#wagen");
  assert.deepEqual(parseConfig({}).flows, []);
  assert.match(messageFor({ flows: [flow, flow] }), /flows: elke id mag maar één keer/);
  assert.match(messageFor({ flows: [{ ...flow, steps: [step, step] }] }), /flows\[0\]\.steps: elke id mag maar één keer/);
  assert.match(messageFor({ flows: [{ ...flow, steps: [] }] }), /flows\[0\]\.steps: moet minstens 1/);
  assert.match(messageFor({ flows: [{ ...flow, id: "a/b" }] }), /flows\[0\]\.id: mag alleen kleine letters/);
  assert.match(messageFor({ flows: [{ ...flow, start: "product" }] }), /flows\[0\]\.start: moet met \/ beginnen/);
  assert.match(messageFor({ flows: [{ ...flow, steps: [{ ...step, waitFor: undefined }] }] }), /steps\[0\]\.waitFor: ontbreekt/);
});

test("reports every problem at once", () => {
  const message = messageFor({ maxPages: 0, language: "de" });
  assert.match(message, /maxPages/);
  assert.match(message, /language/);
});

test("explains unreadable and malformed configuration files", async () => {
  const directory = await mkdtemp(join(tmpdir(), "a11y-config-"));
  try {
    const path = join(directory, "config.json");
    await assert.rejects(loadConfig(path), /kan niet worden gelezen \(ENOENT\)/);
    await writeFile(path, "{ maxPages: 5 }");
    await assert.rejects(loadConfig(path), /geen geldige JSON/);
    await writeFile(path, JSON.stringify({ maxPages: 5 }));
    assert.equal((await loadConfig(path)).maxPages, 5);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
