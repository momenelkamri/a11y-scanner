import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { FrameLocator, Locator, Page } from "playwright";
import { issueId } from "./issues.js";
import type { Finding, FindingNode } from "./scan-model.js";

export const SCREENSHOT_FOLDER = "screenshots";

/** Elements that are hidden everywhere are not tried forever. */
const MAX_ATTEMPTS = 3;
const ACTION_TIMEOUT_MS = 2_000;
const HIGHLIGHT_ID = "a11y-scanner-highlight";

/**
 * Keeps one screenshot per issue. Pages scanned at the same time share it,
 * so each issue is photographed once, wherever it is seen first.
 */
export class ScreenshotStore {
  readonly #directory: string;
  readonly #saved = new Map<string, string>();
  readonly #busy = new Set<string>();
  readonly #attempts = new Map<string, number>();

  constructor(directory: string) {
    this.#directory = directory;
  }

  /** Paths relative to the scan file, by issue id. */
  get saved(): ReadonlyMap<string, string> {
    return this.#saved;
  }

  claim(id: string): boolean {
    if (this.#saved.has(id) || this.#busy.has(id) || (this.#attempts.get(id) ?? 0) >= MAX_ATTEMPTS) {
      return false;
    }
    this.#busy.add(id);
    this.#attempts.set(id, (this.#attempts.get(id) ?? 0) + 1);
    return true;
  }

  release(id: string): void {
    this.#busy.delete(id);
  }

  async save(id: string, image: Buffer): Promise<void> {
    await mkdir(this.#directory, { recursive: true });
    await writeFile(join(this.#directory, `${id}.jpg`), image);
    this.#saved.set(id, `${SCREENSHOT_FOLDER}/${id}.jpg`);
    this.#busy.delete(id);
  }
}

/**
 * Takes a screenshot of the window for every issue in these findings that
 * has none yet, with the element outlined. Elements that are not visible in
 * this run are left for a later run.
 */
export async function captureFindings(page: Page, findings: Finding[], store: ScreenshotStore): Promise<void> {
  for (const finding of findings) {
    for (const node of finding.nodes) {
      const id = issueId(finding, node);
      if (!store.claim(id)) {
        continue;
      }
      let image: Buffer | undefined;
      try {
        image = await photograph(page, node);
      } catch {
        image = undefined;
      }
      if (image === undefined) {
        store.release(id);
      } else {
        await store.save(id, image);
      }
    }
  }
}

function locate(page: Page, target: FindingNode["target"]): Locator {
  let scope: Page | FrameLocator = page;
  for (const [index, entry] of target.entries()) {
    // Playwright's CSS selectors pierce open shadow roots by themselves.
    const selector = Array.isArray(entry) ? entry.join(" ") : entry;
    if (index === target.length - 1) {
      return scope.locator(selector).first();
    }
    scope = scope.frameLocator(selector);
  }
  throw new Error("Empty target");
}

async function photograph(page: Page, node: FindingNode): Promise<Buffer | undefined> {
  const element = locate(page, node.target);
  if (!(await element.isVisible())) {
    return undefined;
  }
  await element.scrollIntoViewIfNeeded({ timeout: ACTION_TIMEOUT_MS });
  const box = await element.boundingBox({ timeout: ACTION_TIMEOUT_MS });
  if (box === null || box.width === 0 || box.height === 0) {
    return undefined;
  }
  // A frame around the element, drawn above the page and removed afterwards.
  // Two colours, so it stands out on light and dark backgrounds alike.
  await page.evaluate(({ id, box }) => {
    const frame = document.createElement("div");
    frame.id = id;
    Object.assign(frame.style, {
      position: "fixed",
      left: `${box.x - 4}px`,
      top: `${box.y - 4}px`,
      width: `${box.width + 8}px`,
      height: `${box.height + 8}px`,
      border: "4px solid #d6006f",
      outline: "3px solid #ffffff",
      boxSizing: "border-box",
      zIndex: "2147483647",
      pointerEvents: "none",
    });
    document.documentElement.append(frame);
  }, { id: HIGHLIGHT_ID, box });
  try {
    return await page.screenshot({ type: "jpeg", quality: 75, animations: "disabled", caret: "hide" });
  } finally {
    await page.evaluate((id) => document.getElementById(id)?.remove(), HIGHLIGHT_ID);
  }
}
