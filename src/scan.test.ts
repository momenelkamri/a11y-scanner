import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { startShop } from "./fixtures/shop.js";
import { parseSiteScan } from "./scan-model.js";
import { main } from "./scan.js";

test("scans a local site from the command line and writes a valid scan file", async (t) => {
  const shop = await startShop({ cookieBanner: false });
  const directory = await mkdtemp(join(tmpdir(), "a11y-scan-"));
  t.after(async () => {
    await shop.close();
    await rm(directory, { recursive: true, force: true });
  });
  t.mock.method(console, "log", () => undefined);

  await assert.rejects(main([shop.origin, "--out", directory]), /Blocked non-public IP address/);
  assert.deepEqual(await readdir(directory), []);

  await main([`${shop.origin}/producten`, "--allow-local", "--max-pages", "2", "--out", directory]);
  const [file] = await readdir(directory);
  const scan = parseSiteScan(await readFile(join(directory, file), "utf8"), file);
  assert.equal(scan.pages.length, 2);
  assert.equal(scan.pages[0].url, `${shop.origin}/producten`);
  assert.deepEqual(scan.pages[0].runs.map(({ viewport, status }) => [viewport.id, status]), [
    ["desktop", "ok"],
    ["mobile", "ok"],
  ]);
});

test("explains wrong arguments", async () => {
  await assert.rejects(main([]), /Geef precies één adres op/);
  await assert.rejects(main(["https://example.com", "--onbekend"]), /--onbekend/);
  await assert.rejects(main(["https://example.com", "--config", "/bestaat/niet.json"]), /kan niet worden gelezen/);
  await assert.rejects(main(["https://example.com", "--max-pages", "veel"]), /maxPages: moet een getal zijn/);
  await assert.rejects(main(["https://example.com", "--max-pages", "0"]), /maxPages: moet minstens 1 zijn/);
});
