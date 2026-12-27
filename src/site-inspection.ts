import type { ScanConfig } from "./config.js";
import { CrawlQueue, normalizePageUrl, readSitemaps } from "./crawler.js";
import { scanPage } from "./page-scanner.js";
import type { PageRun } from "./scan-model.js";
import { VIEWPORTS, WarningLog, startScanSession, type ScanSession } from "./scan-session.js";
import { assertPublicDnsResolution, type UrlPolicy } from "./url-security.js";

export const PAGE_KINDS = ["category", "product", "cart", "checkout", "account", "search", "contact", "statement"] as const;
export type PageKind = (typeof PAGE_KINDS)[number];

export const PAGE_KIND_NAMES: Record<PageKind, string> = {
  category: "Categorie",
  product: "Product",
  cart: "Winkelwagen",
  checkout: "Afrekenen",
  account: "Inloggen",
  search: "Zoeken",
  contact: "Contact",
  statement: "Toegankelijkheidsverklaring",
};

/** Matched against the path, in this order: the first kind that fits wins. */
const KIND_PATTERNS: [PageKind, RegExp][] = [
  ["statement", /(^|[/-])(toegankelijkheid|toegankelijkheidsverklaring|accessibility|accessibility-statement)(\/|$|\.)/],
  ["checkout", /\/(checkout|afrekenen|kassa)(\/|$|\.)/],
  ["cart", /\/(winkelwagen|winkelmand|winkelmandje|cart|basket|shopping-?cart)(\/|$|\.)/],
  ["account", /\/(login|log-in|inloggen|signin|sign-in|account|mijn-account|my-account)(\/|$|\.)/],
  ["search", /\/(zoeken|search|zoekresultaten)(\/|$|\.)/],
  ["contact", /\/(contact|contact-us|contacteer-ons|klantenservice|customer-service)(\/|$|\.)/],
  ["product", /\/(product|products|producten|artikel|p)\/[^/]+/],
  ["category", /\/(categorie|category|categories|product-category|collections|collectie|producten|products|shop|assortiment)(\/|$|\.)/],
];

export function pageKind(url: URL): PageKind | undefined {
  const path = url.pathname.toLowerCase();
  return KIND_PATTERNS.find(([, pattern]) => pattern.test(path))?.[0];
}

/** The first page of each kind, in the order of PAGE_KINDS. */
export function findKeyPages(addresses: string[]): Map<PageKind, string> {
  const found = new Map<PageKind, string>();
  for (const address of addresses) {
    const url = normalizePageUrl(address);
    const kind = url === undefined ? undefined : pageKind(url);
    if (url !== undefined && kind !== undefined && !found.has(kind)) {
      found.set(kind, url.toString());
    }
  }
  return new Map(PAGE_KINDS.flatMap((kind) => {
    const url = found.get(kind);
    return url === undefined ? [] : [[kind, url] as const];
  }));
}

const ACCEPT_NAME = /\b(accepteer|accepteren|akkoord|toestaan|accept|agree|allow all)\b/i;
const NOT_ACCEPT_NAME = /\b(niet|weiger\w*|alleen|only|noodzakelijke?|necessary|essential|selectie|selection|instellingen|settings|voorkeuren|preferences|reject|decline|don't|not|voorwaarden|terms)\b/i;
const ACCEPT_EVERYTHING = /\b(alle|alles|all)\b/i;

/** The name of the button that most likely accepts every cookie. */
export function chooseAcceptButton(names: string[]): string | undefined {
  const candidates = names.filter((name) => name.length <= 60 && ACCEPT_NAME.test(name) && !NOT_ACCEPT_NAME.test(name));
  return candidates.find((name) => ACCEPT_EVERYTHING.test(name)) ?? candidates[0];
}

export function buttonSelector(name: string): string {
  return `role=button[name=${JSON.stringify(name)}]`;
}

export interface SiteInspection {
  /** The start page as a visitor sees it, after the cookie banner. */
  startPage: PageRun;
  /** A selector for the accept button, if the known ones did not work and this one did. */
  acceptSelector?: string;
  keyPages: Map<PageKind, string>;
}

/**
 * Looks at the start page and the sitemap before a long scan: does the site
 * open, does the cookie banner go away, and which pages matter most?
 */
export async function inspectSite(target: URL, config: ScanConfig, policy: UrlPolicy): Promise<SiteInspection> {
  await assertPublicDnsResolution(target, policy);
  const session = await startScanSession(policy);
  const [desktop] = VIEWPORTS;
  const settings = { ...config, keyboard: { ...config.keyboard, enabled: false } };
  try {
    const links: string[] = [];
    const open = (url: string, options: typeof settings): Promise<PageRun> =>
      scanPage(session, url, desktop, options, { onLinks: (found) => links.push(...found) });

    let startPage = await open(target.toString(), settings);
    let acceptSelector: string | undefined;
    if (startPage.cookieBanner === "not-accepted") {
      const name = chooseAcceptButton(await visibleButtons(session, target.toString()));
      if (name !== undefined) {
        const selector = buttonSelector(name);
        settings.cookieBanner = { ...settings.cookieBanner, acceptSelectors: [selector] };
        const retry = await open(target.toString(), settings);
        if (retry.cookieBanner === "accepted") {
          startPage = retry;
          acceptSelector = selector;
        }
      }
    }
    if (startPage.status !== "ok") {
      return { startPage, acceptSelector, keyPages: new Map() };
    }

    const site = new CrawlQueue(target, 1, policy);
    if (startPage.finalUrl !== null) {
      site.addHost(startPage.finalUrl);
    }
    const sitemap = await readSitemaps(session, target, site, config);
    const search = (): Map<PageKind, string> => findKeyPages([...links, ...sitemap.pages]
      .filter((address) => URL.canParse(address) && site.isOnSite(new URL(address))));
    let keyPages = search();
    const category = keyPages.get("category");
    if (!keyPages.has("product") && category !== undefined) {
      // Many shops only link to their products from a category.
      await open(category, settings);
      keyPages = search();
    }
    return { startPage, acceptSelector, keyPages };
  } finally {
    await session.close();
  }
}

/** The names of the buttons on the page while the cookie banner is still open. */
async function visibleButtons(session: ScanSession, url: string): Promise<string[]> {
  const { page, context } = await session.openPage(VIEWPORTS[0], new WarningLog());
  try {
    await page.goto(url, { waitUntil: "load" });
    await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => undefined);
    const names: string[] = [];
    for (const button of await page.getByRole("button").filter({ visible: true }).all()) {
      const name = await button.getAttribute("aria-label", { timeout: 1_000 }) ??
        await button.evaluate((element) => element instanceof HTMLInputElement ? element.value : element.textContent ?? "");
      names.push(name.replace(/\s+/g, " ").trim());
    }
    return names;
  } catch {
    // Finding the button is a convenience; without it the user adds a selector.
    return [];
  } finally {
    await context.close().catch(() => undefined);
  }
}
