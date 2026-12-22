import assert from "node:assert/strict";
import test from "node:test";
import { parseConfig } from "./config.js";
import {
  CrawlQueue,
  normalizePageUrl,
  orderForVariety,
  pageKey,
  parseSitemap,
  sitemapsFromRobots,
} from "./crawler.js";
import { SHOP_PAGES, startShop } from "./fixtures/shop.js";
import { scanSite } from "./scan.js";
import { PUBLIC_ONLY, allowLocalTarget } from "./url-security.js";

const BASE = "https://shop.example/producten/";

test("normalizes links into the pages a visitor would see", () => {
  const normalize = (href: string): string | undefined => normalizePageUrl(href, BASE)?.toString();
  assert.equal(normalize("regenjas?utm_source=mail&kleur=rood&gclid=1#reviews"), "https://shop.example/producten/regenjas?kleur=rood");
  assert.equal(normalize("/zoeken?b=2&a=1"), "https://shop.example/zoeken?a=1&b=2");
  assert.equal(normalize("/?utm_campaign=x"), "https://shop.example/");

  for (const skipped of [
    "mailto:info@shop.example", "tel:+31201234567", "javascript:void(0)", "ftp://shop.example/",
    "/voorwaarden.PDF", "/fotos/jas.jpg", "/feed.xml",
    "/uitloggen", "/account/logout/", "/wp-admin/", "/cart/add?id=1", "/winkelwagen/toevoegen",
    "/product/jas?add-to-cart=12", "/?action=delete",
  ]) {
    assert.equal(normalize(skipped), undefined, skipped);
  }
});

test("treats trailing slashes, www and http as the same page", () => {
  const key = (href: string): string => pageKey(normalizePageUrl(href) as URL);
  assert.equal(key("https://www.shop.example/a/"), key("http://shop.example/a"));
  assert.notEqual(key("https://shop.example/a?p=2"), key("https://shop.example/a"));
  assert.equal(key("https://shop.example/"), "shop.example/");
});

test("keeps to the site, the limit and the order of priority", () => {
  const queue = new CrawlQueue(new URL("https://shop.example/"), 4, PUBLIC_ONLY);
  assert.equal(queue.add("https://shop.example/", "start"), true);
  assert.equal(queue.add("/checkout", "critical", BASE), true);
  assert.equal(queue.add("https://www.shop.example/checkout/", "sitemap"), false, "duplicate");
  assert.equal(queue.add("https://ander.example/", "link"), false, "other site");
  assert.equal(queue.add("https://shop.example:8443/", "link"), false, "other port");
  assert.equal(queue.add("https://127.0.0.1/", "link"), false, "not public");
  assert.equal(queue.add("/a", "link", BASE), true);
  assert.equal(queue.add("/b", "link", BASE), true);
  assert.equal(queue.add("/c", "link", BASE), false, "over the limit");
  assert.equal(queue.add("/d", "link", BASE), false, "over the limit");
  assert.equal(queue.skippedCount, 2);
  assert.deepEqual(
    [queue.next(), queue.next(), queue.next(), queue.next(), queue.next()].map((next) => next?.target.source),
    ["start", "critical", "link", "link", undefined],
  );

  const moved = new CrawlQueue(new URL("https://shop.example/"), 10, PUBLIC_ONLY);
  assert.equal(moved.add("https://winkel.example/", "link"), false);
  moved.addHost("https://winkel.example/home");
  assert.equal(moved.add("https://winkel.example/", "link"), true);
});

test("limits pages that differ only in their query", () => {
  const queue = new CrawlQueue(new URL("https://shop.example/"), 100, PUBLIC_ONLY);
  const added = Array.from({ length: 6 }, (_value, page) => queue.add(`/producten?page=${page}`, "link", BASE));
  assert.deepEqual(added, [true, true, true, false, false, false]);
  assert.equal(queue.add("/producten?page=9", "critical", BASE), true);
});

test("spreads a limited scan over the sections of a sitemap", () => {
  const urls = [
    ...Array.from({ length: 5 }, (_value, index) => `https://shop.example/product/jas-${index}`),
    "https://shop.example/blog/nieuws/eerste-bericht",
    "https://shop.example/blog/tips",
    "https://shop.example/contact",
    "https://shop.example/",
  ];
  assert.deepEqual(orderForVariety(urls).slice(0, 6), [
    "https://shop.example/",
    "https://shop.example/product/jas-0",
    "https://shop.example/blog/tips",
    "https://shop.example/contact",
    "https://shop.example/product/jas-1",
    "https://shop.example/blog/nieuws/eerste-bericht",
  ]);
  assert.equal(orderForVariety(urls).length, urls.length);
});

test("reads sitemaps, sitemap indexes and robots.txt", () => {
  assert.deepEqual(parseSitemap(`<?xml version="1.0"?>
    <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
      <url><loc> https://shop.example/a?x=1&amp;y=2 </loc><xhtml:link rel="alternate" href="https://shop.example/en/a"/></url>
      <url><loc><![CDATA[https://shop.example/b]]></loc><lastmod>2026-01-01</lastmod></url>
      <url><loc></loc></url>
    </urlset>`), { pages: ["https://shop.example/a?x=1&y=2", "https://shop.example/b"], sitemaps: [] });
  assert.deepEqual(parseSitemap(`<sm:sitemapindex xmlns:sm="http://www.sitemaps.org/schemas/sitemap/0.9">
      <sm:sitemap><sm:loc>https://shop.example/producten.xml</sm:loc></sm:sitemap>
    </sm:sitemapindex>`), { pages: [], sitemaps: ["https://shop.example/producten.xml"] });
  assert.deepEqual(parseSitemap("<html><body>Niet gevonden</body></html>"), { pages: [], sitemaps: [] });

  assert.deepEqual(
    sitemapsFromRobots("User-agent: *\nDisallow: /checkout\r\nSitemap: https://shop.example/s1.xml\nsitemap:/s2.xml\n# Sitemap: nee"),
    ["https://shop.example/s1.xml", "/s2.xml"],
  );
});

const FAST = parseConfig({ pauseMs: 0, concurrency: 3, contentTimeoutMs: 1_500, navigationTimeoutMs: 10_000 });

function paths(origin: string, urls: string[]): string[] {
  return urls.map((url) => url.slice(origin.length) || "/").sort();
}

test("crawls the test shop through its sitemap, with critical pages first", async () => {
  const shop = await startShop({ cookieBanner: false });
  try {
    const scan = await scanSite(shop.origin, { ...FAST, maxPages: 4, criticalUrls: ["/checkout"] }, {
      policy: allowLocalTarget(shop.origin),
    });
    assert.deepEqual(scan.pages.map(({ source }) => source), ["start", "critical", "sitemap", "sitemap"]);
    assert.equal(scan.pages[1].url, `${shop.origin}/checkout`);
    assert.equal(scan.crawl.sitemap.status, "found");
    assert.deepEqual(scan.crawl.sitemap.files, [`${shop.origin}/sitemap.xml`]);
    assert.equal(scan.crawl.sitemap.pages, 10);
    assert.equal(scan.crawl.skippedPages, 6);
    assert.ok(scan.pages.every(({ runs }) => runs.length === 2));
    assert.deepEqual(shop.writes, []);
  } finally {
    await shop.close();
  }
});

test("follows links when there is no sitemap", async () => {
  const shop = await startShop({ cookieBanner: false, sitemap: false });
  try {
    const scan = await scanSite(shop.origin, FAST, { policy: allowLocalTarget(shop.origin) });
    assert.equal(scan.crawl.sitemap.status, "not-found");
    assert.deepEqual(paths(shop.origin, scan.pages.map(({ url }) => url)), SHOP_PAGES.map(({ path }) => path).sort());
    assert.ok(scan.pages.slice(1).every(({ source }) => source === "link"));
    assert.ok(scan.pages.every(({ runs }) => runs.every(({ status }) => status === "ok")));
    assert.ok(!shop.requests.includes("/voorwaarden.pdf"), "files are not opened");
    assert.deepEqual(shop.writes, []);
  } finally {
    await shop.close();
  }
});
