import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { parseConfig } from "./config.js";
import { finding, okRun, siteScan } from "./fixtures/scan-data.js";
import { buildIssues } from "./issues.js";
import { main, writeManualTemplate, writeReport } from "./site-report.js";

async function scanFolder(t: TestContext): Promise<{ folder: string; scanPath: string }> {
  const folder = await mkdtemp(join(tmpdir(), "a11y-report-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const pages = { "/": [okRun([finding()])] };
  const [{ id }] = buildIssues(siteScan(pages).pages);
  const scan = siteScan(pages, new Map([[id, `screenshots/${id}.jpg`]]));
  await mkdir(join(folder, "screenshots"));
  await writeFile(join(folder, "screenshots", `${id}.jpg`), "not really an image");
  const scanPath = join(folder, "scan.json");
  await writeFile(scanPath, JSON.stringify(scan));
  return { folder, scanPath };
}

test("writes a standalone HTML report and a tagged PDF, again and again", async (t) => {
  const { folder, scanPath } = await scanFolder(t);
  await writeFile(join(folder, "logo.svg"), "<svg xmlns=\"http://www.w3.org/2000/svg\"/>");
  const config = parseConfig({ report: { clientName: "Winkel", logo: "logo.svg", color: "#0f766e" } });
  const options = { config, configPath: join(folder, "config.json") };

  const first = await writeReport(scanPath, options);
  assert.deepEqual(first.warnings, ["De handmatige controle is nog niet ingevuld (handmatig.json)."]);
  const content = await readFile(first.htmlPath, "utf8");
  assert.match(content, /<html lang="nl">/);
  assert.match(content, /src="data:image\/svg\+xml;base64,/);
  assert.match(content, /src="data:image\/jpeg;base64,/);
  assert.doesNotMatch(content, /src="(?!data:)/);
  const pdf = (await readFile(first.pdfPath)).toString("latin1");
  assert.match(pdf, /^%PDF-/);
  assert.match(pdf, /\/StructTreeRoot/);
  assert.match(pdf, /\/Marked true/);
  assert.match(pdf, /\/Lang \(nl\)/);

  // Filling in the checklist and running again must be enough.
  const manualPath = await writeManualTemplate(folder, "nl");
  const manual = JSON.parse(await readFile(manualPath, "utf8"));
  manual.items[0] = { ...manual.items[0], status: "problem", notes: "Logo heet logo.png" };
  await writeFile(manualPath, JSON.stringify(manual));
  await writeManualTemplate(folder, "nl");
  const second = await writeReport(scanPath, options);
  assert.deepEqual(second.warnings, []);
  assert.match(await readFile(second.htmlPath, "utf8"), /Logo heet logo\.png/);
});

test("explains wrong input", async (t) => {
  const { folder, scanPath } = await scanFolder(t);
  await assert.rejects(main([]), /Geef precies één scanbestand op/);
  await assert.rejects(main([scanPath, "--lang", "de"]), /--lang moet nl of en zijn/);
  await assert.rejects(main([join(folder, "weg.json")]), /kan niet worden gelezen \(ENOENT\)/);
  await assert.rejects(main([scanPath, "--manual", join(folder, "weg.json")]), /kan niet worden gelezen \(ENOENT\)/);
  await assert.rejects(writeReport(scanPath, { config: parseConfig({ report: { logo: "logo.txt" } }) }), /moet een van deze soorten zijn/);
  await writeFile(join(folder, "handmatig.json"), "{");
  await assert.rejects(main([scanPath]), /handmatig\.json is geen geldige JSON/);
});
