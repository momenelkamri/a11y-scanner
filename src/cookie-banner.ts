import type { Page } from "playwright";
import type { ScanConfig } from "./config.js";
import { CONSENT_SELECTOR } from "./page-readiness.js";
import type { CookieBannerStatus } from "./scan-model.js";

export type CookieBannerOptions = ScanConfig["cookieBanner"];

const POLL_INTERVAL_MS = 250;
const CLICK_TIMEOUT_MS = 5_000;
const CLOSE_TIMEOUT_MS = 3_000;

/**
 * Clicks the first visible accept button from the configuration. Waits for a
 * button only when something on the page looks like a consent banner, so
 * pages without one are not slowed down.
 */
export async function acceptCookieBanner(
  page: Page,
  options: CookieBannerOptions,
): Promise<{ status: CookieBannerStatus; detail?: string }> {
  const deadline = Date.now() + options.timeoutMs;
  for (;;) {
    for (const selector of options.acceptSelectors) {
      const button = page.locator(selector).filter({ visible: true }).first();
      let found: boolean;
      try {
        found = await button.count() > 0;
      } catch {
        // An invalid selector in the configuration; the others may still work.
        continue;
      }
      if (!found) {
        continue;
      }
      try {
        await button.click({ timeout: CLICK_TIMEOUT_MS });
        await button.waitFor({ state: "hidden", timeout: CLOSE_TIMEOUT_MS });
      } catch (error) {
        return {
          status: "not-accepted",
          detail: `De knop ${selector} werd gevonden, maar de cookiebanner ging niet weg: ${firstLine(error)}`,
        };
      }
      return { status: "accepted" };
    }

    // Without a visible banner there is nothing to wait for; a banner can
    // also disappear by itself, for example after an animation.
    const banner = await findConsentBanner(page);
    if (banner === undefined) {
      return { status: "absent" };
    }
    if (Date.now() >= deadline) {
      return {
        status: "not-accepted",
        detail: `Er bleef een cookiebanner staan ("${banner}"). Voeg de knop om te accepteren toe aan cookieBanner.acceptSelectors.`,
      };
    }
    await page.waitForTimeout(POLL_INTERVAL_MS);
  }
}

/**
 * Returns the start of the text of something that looks like a visible
 * consent banner: an element named after cookies or consent, with a button,
 * floating over the page or shown as a dialog.
 */
export async function findConsentBanner(page: Page): Promise<string | undefined> {
  // No named functions in here: tsx adds a helper to those that does not
  // exist inside the browser.
  const text = await page.evaluate((selector) => {
    const customElements = [...document.querySelectorAll<HTMLElement>("body *")]
      .filter((element) => element.localName.includes("-") && /cookie|consent/i.test(element.localName));
    const candidates = [...document.querySelectorAll<HTMLElement>(selector), ...customElements]
      .filter((element) => !element.matches("html, body, main, h1") && element.querySelector("main, h1") === null)
      .filter((element) => element.checkVisibility());

    for (const element of candidates) {
      const parts: ParentNode[] = [element, ...(element.shadowRoot === null ? [] : [element.shadowRoot])];
      const content = [
        element.innerText ?? "",
        ...[...(element.shadowRoot?.children ?? [])].map((child) => (child as HTMLElement).innerText ?? ""),
      ].join(" ").replace(/\s+/g, " ").trim();
      const hasButton = parts.some((part) =>
        part.querySelector("button, a[href], [role=button], input[type=button], input[type=submit]") !== null);
      if (content.length < 20 || !hasButton) {
        continue;
      }
      const ancestors: Element[] = [];
      for (let node: Element | null = element; node !== null && node !== document.body; node = node.parentElement) {
        ancestors.push(node);
      }
      const floating = element.matches("dialog, [role=dialog], [role=alertdialog], [aria-modal=true]") ||
        [...ancestors, ...parts.flatMap((part) => [...part.children])]
          .some((node) => ["fixed", "sticky"].includes(getComputedStyle(node).position));
      if (floating) {
        return content.slice(0, 120);
      }
    }
    return null;
  }, CONSENT_SELECTOR).catch(() => null);
  return text ?? undefined;
}

function firstLine(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).split("\n", 1)[0];
}
