import assert from "node:assert/strict";
import test from "node:test";
import { VIEWPORTS, WarningLog, startScanSession } from "./scan-session.js";

test("shares one browser between pages and replaces it after a crash", async () => {
  const session = await startScanSession();
  try {
    const open = async () => {
      const { context } = await session.openPage(VIEWPORTS[0], new WarningLog());
      const browser = context.browser();
      assert.ok(browser);
      return browser;
    };
    const [first, second] = await Promise.all([open(), open()]);
    assert.equal(first, second);

    await first.close();
    const replacement = await open();
    assert.notEqual(replacement, first);
    assert.equal(replacement.isConnected(), true);
  } finally {
    await session.close();
  }
});

test("limits the number of warnings", () => {
  const log = new WarningLog();
  for (let index = 0; index < 200; index += 1) {
    log.add(`melding ${index}`);
  }
  assert.equal(log.list().length, 51);
  assert.equal(log.list().at(-1), "Verdere meldingen zijn weggelaten.");
});
