import type { ScannedPage, Viewport } from "./scan-model.js";
import { WarningLog, type ScanSession } from "./scan-session.js";
import { parsePublicHttpUrl, type UrlPolicy } from "./url-security.js";

export type PageSource = ScannedPage["source"];

export interface CrawlTarget {
  url: string;
  source: PageSource;
}

/** Query parameters that only track a visit and never change the page. */
const TRACKING_PARAMETER =
  /^(utm_[a-z_]+|gclid|gbraid|wbraid|dclid|fbclid|msclkid|yclid|igshid|srsltid|mc_cid|mc_eid|_ga|_gl|_hsenc|_hsmi)$/i;

/** Links to files rather than web pages. */
const FILE_EXTENSION =
  /\.(pdf|docx?|xlsx?|pptx?|odt|ods|odp|rtf|zip|rar|7z|gz|tgz|tar|csv|txt|xml|json|rss|atom|ics|vcf|jpe?g|png|gif|webp|avif|svg|ico|bmp|tiff?|heic|mp3|wav|ogg|m4a|mp4|m4v|mov|avi|webm|woff2?|ttf|otf|eot|css|js|exe|dmg|msi|apk)$/i;

/**
 * Addresses that change something on the site when they are merely opened,
 * such as logging out or adding a product to the cart. The scanner never
 * visits them, not even when a site links to them.
 */
const ACTION_PATH =
  /(^|\/)(wp-admin|wp-login\.php|xmlrpc\.php|log-?out|log-?off|sign-?out|uitloggen|afmelden|cart\/(add|change|clear|update)|winkelwagen\/(toevoegen|legen|verwijderen|wijzigen))(\/|$)/i;
const ACTION_PARAMETER =
  /^(add-to-cart|add_to_cart|add-to-wishlist|add_to_wishlist|remove_item|undo_item|empty-cart|empty_cart|action|logout|delete|wc-ajax)$/i;

/** Pages that differ only in their query, such as "?page=2", count once this often. */
const MAX_PAGES_PER_PATH = 3;

/**
 * Normalizes a link into the address the scanner opens: absolute, without
 * fragment and tracking parameters. Returns undefined for anything that is not
 * a web page, such as mail links, files and addresses that perform an action.
 */
export function normalizePageUrl(href: string, base?: string): URL | undefined {
  let url: URL;
  try {
    url = new URL(href, base);
  } catch {
    return undefined;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return undefined;
  }
  url.hash = "";
  for (const name of [...url.searchParams.keys()]) {
    if (TRACKING_PARAMETER.test(name)) {
      url.searchParams.delete(name);
    }
  }
  url.searchParams.sort();
  if (url.search === "?") {
    url.search = "";
  }
  if (FILE_EXTENSION.test(url.pathname) || ACTION_PATH.test(url.pathname)) {
    return undefined;
  }
  if ([...url.searchParams.keys()].some((name) => ACTION_PARAMETER.test(name))) {
    return undefined;
  }
  return url;
}

/** Hosts count as the same site with or without "www.". */
export function siteHost(url: URL): string {
  const port = url.port || (url.protocol === "https:" ? "443" : "80");
  return `${url.hostname.toLowerCase().replace(/^www\./, "")}:${port}`;
}

/**
 * Identifies a page, so "/a", "/a/" and the http and https versions of it are
 * scanned once.
 */
export function pageKey(url: URL): string {
  const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : url.pathname;
  return `${url.hostname.toLowerCase().replace(/^www\./, "")}${path}${url.search}`;
}

/**
 * The pages to scan, in order: the start page, critical pages, then pages from
 * the sitemap and finally pages found through links. Accepts at most
 * `maxPages`; everything after that is only counted.
 */
export class CrawlQueue {
  readonly #accepted: CrawlTarget[] = [];
  readonly #seen = new Set<string>();
  readonly #perPath = new Map<string, number>();
  readonly #hosts = new Set<string>();
  readonly #maxPages: number;
  readonly #policy: UrlPolicy;
  #next = 0;
  readonly #overflow = new Set<string>();

  constructor(startUrl: URL, maxPages: number, policy: UrlPolicy) {
    this.#maxPages = maxPages;
    this.#policy = policy;
    this.#hosts.add(siteHost(startUrl));
  }

  /** Treats another host as part of the site, for example after a redirect to "www.". */
  addHost(url: string): void {
    try {
      this.#hosts.add(siteHost(new URL(url)));
    } catch {
      // Not a URL; nothing to add.
    }
  }

  isOnSite(url: URL): boolean {
    return this.#hosts.has(siteHost(url));
  }

  /** Returns whether the address was accepted for scanning. */
  add(href: string, source: PageSource, base?: string): boolean {
    const url = normalizePageUrl(href, base);
    if (url === undefined || !this.isOnSite(url)) {
      return false;
    }
    try {
      parsePublicHttpUrl(url.toString(), this.#policy);
    } catch {
      return false;
    }
    const key = pageKey(url);
    if (this.#seen.has(key)) {
      return false;
    }
    this.#seen.add(key);

    const pathKey = key.replace(/\?.*$/, "");
    const samePath = this.#perPath.get(pathKey) ?? 0;
    // Critical pages always fit, even when the site has many query variants.
    if (source !== "start" && source !== "critical" && samePath >= MAX_PAGES_PER_PATH) {
      return false;
    }
    if (this.#accepted.length >= this.#maxPages) {
      this.#overflow.add(key);
      return false;
    }
    this.#perPath.set(pathKey, samePath + 1);
    this.#accepted.push({ url: url.toString(), source });
    return true;
  }

  next(): { target: CrawlTarget; index: number } | undefined {
    if (this.#next >= this.#accepted.length) {
      return undefined;
    }
    const index = this.#next;
    this.#next += 1;
    return { target: this.#accepted[index], index };
  }

  get acceptedCount(): number {
    return this.#accepted.length;
  }

  /** A page that did not fit within the limit, but was scanned as part of a flow. */
  markScanned(url: string): void {
    this.#overflow.delete(pageKey(new URL(url)));
  }

  /** Pages that were found but did not fit within the limit. */
  get skippedCount(): number {
    return this.#overflow.size;
  }
}

/**
 * Orders sitemap pages so a limited scan covers many kinds of pages instead of,
 * say, the first 25 products: shallow pages first, then taking turns between
 * sections such as /producten, /blog and /contact.
 */
export function orderForVariety(urls: string[]): string[] {
  const sections = new Map<string, URL[]>();
  for (const value of urls) {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      continue;
    }
    const segments = url.pathname.split("/").filter(Boolean);
    const section = segments.length <= 1 ? "" : segments[0];
    sections.set(section, [...(sections.get(section) ?? []), url]);
  }
  const depth = (url: URL): number => url.pathname.split("/").filter(Boolean).length;
  const groups = [...sections.values()].map((group) =>
    group.sort((a, b) => depth(a) - depth(b) || a.href.length - b.href.length));
  // Top-level pages ("/", "/contact") form one group and go first.
  groups.sort((a, b) => depth(a[0]) - depth(b[0]));

  const ordered: string[] = [];
  for (let round = 0; ordered.length < urls.length; round += 1) {
    const before = ordered.length;
    for (const group of groups) {
      if (round < group.length) {
        ordered.push(group[round].toString());
      }
    }
    if (ordered.length === before) {
      break;
    }
  }
  return ordered;
}

export interface SitemapDocument {
  pages: string[];
  sitemaps: string[];
}

const XML_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'" };

/** Reads the addresses from a sitemap or sitemap index. */
export function parseSitemap(xml: string): SitemapDocument {
  const locations = (pattern: RegExp): string[] =>
    [...xml.matchAll(pattern)].flatMap((match) => {
      const inner = /<(?:[\w-]+:)?loc\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?loc>/i.exec(match[1]);
      if (inner === null) {
        return [];
      }
      const value = inner[1]
        .replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, "$1")
        .replace(/&(amp|lt|gt|quot|apos);/g, (_entity, name: string) => XML_ENTITIES[name])
        .trim();
      return value === "" ? [] : [value];
    });
  return {
    pages: locations(/<(?:[\w-]+:)?url\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?url>/gi),
    sitemaps: locations(/<(?:[\w-]+:)?sitemap\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?sitemap>/gi),
  };
}

/** Reads the "Sitemap:" lines from robots.txt. */
export function sitemapsFromRobots(robots: string): string[] {
  return robots.split(/\r?\n/).flatMap((line) => {
    const match = /^\s*sitemap\s*:\s*(\S+)/i.exec(line);
    return match === null ? [] : [match[1]];
  });
}

export interface SitemapResult {
  status: "found" | "not-found";
  /** Sitemap files that were read. */
  files: string[];
  pages: string[];
  warnings: string[];
}

export interface SitemapOptions {
  navigationTimeoutMs: number;
  pauseMs: number;
}

const COMMON_SITEMAPS = ["/sitemap.xml", "/sitemap_index.xml", "/sitemap-index.xml", "/wp-sitemap.xml"];
const MAX_SITEMAP_FILES = 10;
const MAX_SITEMAP_PAGES = 5_000;
const MAX_SITEMAP_CHARACTERS = 20_000_000;
const DESKTOP: Viewport = { id: "desktop", width: 1280, height: 720 };

/**
 * Finds the site's pages in its sitemaps: those named in robots.txt, or the
 * usual locations. Every request goes through the guarded browser, so the
 * sitemap cannot send the scanner anywhere the scan itself may not go.
 */
export async function readSitemaps(
  session: ScanSession,
  startUrl: URL,
  queue: CrawlQueue,
  options: SitemapOptions,
): Promise<SitemapResult> {
  const warnings = new WarningLog();
  const guarded = await session.openPage(DESKTOP, warnings);
  const files: string[] = [];
  const pages: string[] = [];
  let fetched = 0;

  const fetchText = async (url: string): Promise<string | undefined> => {
    if (fetched > 0) {
      await guarded.page.waitForTimeout(options.pauseMs);
    }
    fetched += 1;
    try {
      const response = await guarded.page.goto(url, { waitUntil: "commit", timeout: options.navigationTimeoutMs });
      if (response === null || response.status() !== 200) {
        return undefined;
      }
      const text = await response.text();
      return text.length > MAX_SITEMAP_CHARACTERS ? text.slice(0, MAX_SITEMAP_CHARACTERS) : text;
    } catch {
      return undefined;
    }
  };

  try {
    const robots = await fetchText(new URL("/robots.txt", startUrl).toString());
    const named = robots === undefined ? [] : sitemapsFromRobots(robots);
    const candidates = (named.length > 0 ? named : COMMON_SITEMAPS)
      .map((path) => new URL(path, startUrl).toString());
    const pending = [...new Set(candidates)];

    while (pending.length > 0 && fetched <= MAX_SITEMAP_FILES && pages.length < MAX_SITEMAP_PAGES) {
      const file = pending.shift() as string;
      const fileUrl = new URL(file);
      if (!queue.isOnSite(fileUrl) || /\.gz$/i.test(fileUrl.pathname)) {
        warnings.add(`Sitemap ${file} overgeslagen: alleen niet-ingepakte sitemaps van de site zelf worden gelezen.`);
        continue;
      }
      const xml = await fetchText(file);
      if (xml === undefined || !/<(?:[\w-]+:)?(urlset|sitemapindex)\b/i.test(xml)) {
        continue;
      }
      if (named.length === 0 && files.length === 0) {
        // The common locations are alternatives: one is enough.
        pending.length = 0;
      }
      files.push(file);
      const document = parseSitemap(xml);
      pages.push(...document.pages.slice(0, MAX_SITEMAP_PAGES - pages.length));
      pending.push(...document.sitemaps.filter((entry) => !files.includes(entry) && !pending.includes(entry)));
    }
  } finally {
    await guarded.context.close().catch(() => undefined);
  }

  return {
    status: files.length > 0 ? "found" : "not-found",
    files,
    pages: [...new Set(pages)],
    warnings: warnings.list(),
  };
}
