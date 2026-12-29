import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { Norm, Outcome, UnreliableReason, Viewport } from "../scan-model.js";
import { isCliEntry } from "../cli-entry.js";

/**
 * A small web shop with known accessibility problems. Every deliberate problem
 * is listed in SHOP_PAGES or SHOP_STATES; an unexpected difference means that
 * either the scanner or this site changed.
 */

export interface ExpectedFinding {
  ruleId: string;
  selector: string;
  norm: Norm;
  outcome: Outcome;
  viewports?: Viewport["id"][];
}

export interface ExpectedPage {
  path: string;
  findings: ExpectedFinding[];
}

/** In the footer of every page, so it must become a single issue. */
const NEWSLETTER: ExpectedFinding = {
  ruleId: "label", selector: "#nieuwsbrief-email", norm: "wcag21", outcome: "fail",
};
const SIZE_SELECT: ExpectedFinding = {
  ruleId: "select-name", selector: "#maat", norm: "wcag21", outcome: "fail",
};

/** Expected results in the default state, without the cookie banner. */
export const SHOP_PAGES: ExpectedPage[] = [
  {
    path: "/",
    findings: [
      NEWSLETTER,
      { ruleId: "color-contrast", selector: "#actie", norm: "wcag21", outcome: "fail" },
      { ruleId: "color-contrast", selector: "#banner-tekst", norm: "wcag21", outcome: "review" },
    ],
  },
  {
    path: "/producten",
    findings: [
      NEWSLETTER,
      { ruleId: "button-name", selector: "#filter", norm: "wcag21", outcome: "fail", viewports: ["mobile"] },
    ],
  },
  { path: "/product/regenjas", findings: [NEWSLETTER, SIZE_SELECT] },
  { path: "/product/laarzen", findings: [NEWSLETTER, SIZE_SELECT] },
  {
    path: "/winkelwagen",
    findings: [
      NEWSLETTER,
      { ruleId: "target-size", selector: "#minder", norm: "wcag22", outcome: "fail" },
      { ruleId: "target-size", selector: "#meer", norm: "wcag22", outcome: "fail" },
    ],
  },
  {
    path: "/checkout",
    findings: [
      NEWSLETTER,
      { ruleId: "autocomplete-valid", selector: "#naam", norm: "wcag21", outcome: "fail" },
    ],
  },
  {
    path: "/contact",
    findings: [
      NEWSLETTER,
      { ruleId: "heading-order", selector: "#openingstijden", norm: "best-practice", outcome: "fail" },
    ],
  },
  { path: "/traag", findings: [NEWSLETTER] },
];

/** Problems that only exist after opening a menu or modal. */
export const SHOP_STATES = [
  {
    id: "menu",
    label: "Menu open",
    path: "/",
    click: ["#menu-knop"],
    waitFor: "#menu",
    finding: { ruleId: "color-contrast", selector: "#menu-actie", norm: "wcag21", outcome: "fail" },
  },
  {
    id: "maattabel",
    label: "Maattabel open",
    path: "/product/regenjas",
    click: ["#maattabel-knop"],
    waitFor: "#maattabel",
    finding: { ruleId: "image-alt", selector: "#maattabel-afbeelding", norm: "wcag21", outcome: "fail" },
  },
] as const;

/**
 * Problems that only exist with a product in the cart, so only when the steps
 * share one browser window. The last step stops before the order button.
 */
export const SHOP_FLOW = {
  id: "bestellen",
  label: "Bestellen",
  start: "/product/regenjas",
  steps: [
    { id: "toevoegen", label: "In winkelwagen", click: ["#toevoegen"], waitFor: "#toegevoegd" },
    { id: "winkelwagen", label: "Gevulde winkelwagen", click: ["#toegevoegd a"], waitFor: "#inhoud" },
    { id: "kassa", label: "Kassa", click: ["main a[href='/checkout']"], waitFor: "#bezorging" },
  ],
};
export const SHOP_FLOW_FINDINGS = [
  { path: "/winkelwagen", stepId: "winkelwagen", ruleId: "label", selector: "#kortingscode" },
  { path: "/checkout", stepId: "kassa", ruleId: "select-name", selector: "#bezorgmoment" },
] as const;

/** Keyboard problems, which axe does not detect. */
export const SHOP_KEYBOARD = {
  invisibleFocus: { path: "/", selector: "#geen-focus" },
  focusTrap: { path: "/contact", selector: "#chat-invoer" },
} as const;

/** Pages that must never count as scanned, let alone as clean. */
export const SHOP_UNRELIABLE: { path: string; reason: UnreliableReason }[] = [
  { path: "/leeg", reason: "empty" },
  { path: "/leeg-met-menu", reason: "empty" },
  { path: "/storing", reason: "error-page" },
  { path: "/bestaat-niet", reason: "error-page" },
  { path: "/verdwenen", reason: "error-page" },
  { path: "/botcontrole", reason: "blocked" },
  { path: "/botcontrole-200", reason: "blocked" },
  { path: "/hangt", reason: "timeout" },
  { path: "/vastloper", reason: "timeout" },
];

const PIXEL = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";

const ICON = `<svg width="6" height="6" aria-hidden="true"><path d="M0 0h6v6z"/></svg>`;

const STYLES = `
  body { margin: 0; font: 16px/1.5 sans-serif; color: #17212b; background: #fff; }
  header, main, footer { padding: 16px; }
  a { color: #0b4f9e; } nav a { display: inline-block; padding: 8px; }
  button, input, select { font: inherit; min-height: 32px; min-width: 32px; }
  [hidden] { display: none !important; }
  #actie { color: #999; }
  #banner-tekst { padding: 24px; color: #fff; background: linear-gradient(90deg, #0b4f9e, #7fb2ee); }
  #menu { padding: 16px; background: #eef; } #menu-actie { color: #99a; }
  #geen-focus:focus { outline: none; }
  #filter { display: none; }
  #minder, #meer { min-width: 0; min-height: 0; width: 12px; height: 12px; padding: 0; line-height: 0; }
  #maattabel { position: fixed; inset: 10%; padding: 16px; background: #fff; border: 2px solid; }
  #cookiebanner { position: fixed; inset: 0; z-index: 10; padding: 15vh 16px; background: #fff; }
  body:has(#cookiebanner) main { visibility: hidden; }
  @media (max-width: 600px) { #filter { display: inline-block; } }
`;

function layout(title: string, main: string): string {
  return `<!doctype html>
<html lang="nl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title} - Testwinkel</title>
  <style>${STYLES}</style>
</head>
<body>
  <header>
    <nav aria-label="Hoofdmenu">
      <a href="/">Home</a> <a href="/producten">Producten</a>
      <a href="/winkelwagen">Winkelwagen</a> <a href="/contact">Contact</a>
      <button id="menu-knop" type="button" aria-expanded="false" aria-controls="menu">Assortiment</button>
      <div id="menu" hidden>
        <a href="/product/laarzen">Laarzen</a>
        <p id="menu-actie">Alleen vandaag met korting</p>
      </div>
    </nav>
  </header>
  <main>${main}</main>
  <footer>
    <form action="/nieuwsbrief" method="post">
      <p>Meld je aan voor de nieuwsbrief van de testwinkel.</p>
      <input id="nieuwsbrief-email" type="email" name="email">
      <button type="submit">Aanmelden</button>
    </form>
  </footer>
  <script>
    document.querySelector("#menu-knop").addEventListener("click", (event) => {
      const menu = document.querySelector("#menu");
      menu.hidden = !menu.hidden;
      event.currentTarget.setAttribute("aria-expanded", String(!menu.hidden));
    });
  </script>
</body>
</html>`;
}

/** A cookie wall: the page content stays hidden until the visitor accepts. */
const COOKIE_BANNER = `<div id="cookiebanner" role="dialog" aria-modal="true" aria-label="Cookies">
  <p>De testwinkel gebruikt cookies. Kies of je dat goed vindt voordat je verder gaat.</p>
  <button id="cookies-accepteren" type="button">Accepteren</button>
  <script>
    document.querySelector("#cookies-accepteren").addEventListener("click", () => {
      document.cookie = "cookies=ja; path=/";
      document.querySelector("#cookiebanner").remove();
    });
  </script>
</div>`;

function product(name: string): string {
  return layout(name, `<h1>${name}</h1>
    <p>Een degelijk product voor slecht weer, speciaal gemaakt voor deze testwinkel.</p>
    <select id="maat"><option>Klein</option><option>Groot</option></select>
    <button id="maattabel-knop" type="button">Bekijk de maattabel</button>
    <div id="maattabel" role="dialog" aria-modal="true" aria-label="Maattabel" hidden>
      <img id="maattabel-afbeelding" src="${PIXEL}" width="80" height="80">
      <button id="maattabel-sluiten" type="button">Sluiten</button>
    </div>
    <form action="/winkelwagen/toevoegen" method="post"><button id="toevoegen-formulier" type="submit">In winkelwagen zonder script</button></form>
    <button id="toevoegen" type="button">In winkelwagen</button>
    <p id="toegevoegd" hidden>Toegevoegd. <a href="/winkelwagen">Bekijk de winkelwagen</a></p>
    <script>
      document.querySelector("#toevoegen").addEventListener("click", () => {
        document.cookie = "mandje=1; path=/";
        document.querySelector("#toegevoegd").hidden = false;
      });
      const tabel = document.querySelector("#maattabel");
      document.querySelector("#maattabel-knop").addEventListener("click", () => { tabel.hidden = false; });
      document.querySelector("#maattabel-sluiten").addEventListener("click", () => { tabel.hidden = true; });
    </script>`);
}

function showWithCart(selector: string): string {
  return `<script>document.querySelector("${selector}").hidden = !/\\bmandje=1\\b/.test(document.cookie);</script>`;
}

const PAGES: Record<string, string> = {
  "/": layout("Home", `<h1>Welkom bij de testwinkel</h1>
    <p id="banner-tekst">Regenkleding voor het hele gezin</p>
    <p id="actie">Vandaag gratis verzending bij elke bestelling</p>
    <p><a id="geen-focus" href="/producten">Bekijk alle producten</a></p>
    <ul>
      <li><a href="/producten?utm_source=home#top">Producten via campagne</a></li>
      <li><a href="/traag">Nieuwe collectie</a></li>
      <li><a href="/voorwaarden.pdf">Voorwaarden (PDF)</a></li>
      <li><a href="mailto:test@example.com">E-mail</a></li>
      <li><a href="https://extern.example/">Externe site</a></li>
    </ul>`),
  "/producten": layout("Producten", `<h1>Producten</h1>
    <button id="filter" type="button">${ICON}</button>
    <ul>
      <li><a href="/product/regenjas">Regenjas</a></li>
      <li><a href="/product/laarzen/">Regenlaarzen</a></li>
    </ul>`),
  "/product/regenjas": product("Regenjas"),
  "/product/laarzen": product("Regenlaarzen"),
  "/winkelwagen": layout("Winkelwagen", `<h1>Winkelwagen</h1>
    <p>Regenjas, aantal: 1</p>
    <button id="minder" type="button" aria-label="Minder">${ICON}</button><button id="meer" type="button" aria-label="Meer">${ICON}</button>
    <div id="inhoud" hidden><p>Er ligt een product in de winkelwagen.</p><input id="kortingscode"></div>
    <p><a href="/checkout">Naar de kassa</a></p>${showWithCart("#inhoud")}`),
  "/checkout": layout("Afrekenen", `<h1>Afrekenen</h1>
    <form action="/bestellen" method="post">
      <label for="naam">Naam</label> <input id="naam" name="naam" autocomplete="volledige-naam">
      <div id="bezorging" hidden><p>Kies wanneer we bezorgen.</p><select id="bezorgmoment"><option>Ochtend</option><option>Avond</option></select></div>
      <button id="bestellen" type="submit">Bestelling plaatsen</button>
    </form>${showWithCart("#bezorging")}`),
  "/contact": layout("Contact", `<h1>Contact</h1>
    <h4 id="openingstijden">Openingstijden</h4>
    <p>We zijn elke werkdag bereikbaar van negen tot vijf.</p>
    <label for="chat-invoer">Chatbericht</label> <input id="chat-invoer">
    <button id="chat-versturen" type="button">Versturen</button>
    <script>
      document.querySelector("#chat-invoer").addEventListener("keydown", (event) => {
        if (event.key === "Tab") event.preventDefault();
      });
    </script>`),
  "/traag": layout("Nieuwe collectie", `<div id="app"></div>
    <script>
      setTimeout(() => {
        document.querySelector("#app").innerHTML =
          "<h1>Nieuwe collectie</h1><p>Deze inhoud verschijnt pas na anderhalve seconde.</p>";
      }, 1500);
    </script>`),
  "/leeg": `<!doctype html><html lang="nl"><head><title>Testwinkel</title></head><body><app-root></app-root></body></html>`,
  "/leeg-met-menu": layout("Laden", `<div id="app"></div>`),
  "/verdwenen": layout("Pagina niet gevonden", `<h1>Pagina niet gevonden</h1>
    <p>De pagina die je zoekt bestaat niet meer. Ga terug naar de homepage.</p>`),
  "/vastloper": layout("Vastloper", `<h1>Vastloper</h1><p>Deze pagina loopt vast zodra ze geladen is.</p>
    <script>addEventListener("load", () => setTimeout(() => { while (true); }, 0));</script>`),
};

const BOT_PAGE = `<!doctype html><html lang="en"><head><title>Just a moment...</title></head>
  <body><h1>shop.example</h1><p>Verify you are human by completing the action below. This may take a few seconds.</p></body></html>`;

const SITEMAP_PATHS = [...SHOP_PAGES.map(({ path }) => path), "/leeg", "/storing"];

export interface ShopServer {
  origin: string;
  /** Requests other than GET and HEAD; a scan must never cause any. */
  writes: string[];
  requests: string[];
  close(): Promise<void>;
}

export interface ShopOptions {
  port?: number;
  cookieBanner?: boolean;
  sitemap?: boolean;
  /** Path that gives no answer to the first request. */
  silentOnce?: string;
}

export async function startShop(options: ShopOptions = {}): Promise<ShopServer> {
  const { port = 0, cookieBanner = true, sitemap = true, silentOnce } = options;
  const writes: string[] = [];
  const requests: string[] = [];

  const handle = (request: IncomingMessage, response: ServerResponse): void => {
    const { pathname } = new URL(request.url ?? "/", "http://shop.local");
    const path = pathname === "/" ? pathname : pathname.replace(/\/$/, "");
    const send = (status: number, body: string, type = "text/html"): void => {
      response.writeHead(status, { "content-type": `${type}; charset=utf-8` });
      response.end(body);
    };

    requests.push(pathname);
    if (request.method !== "GET" && request.method !== "HEAD") {
      writes.push(`${request.method} ${pathname}`);
      send(200, layout("Ontvangen", "<h1>Ontvangen</h1>"));
    } else if (path === "/hangt" || (path === silentOnce && requests.filter((entry) => entry === pathname).length === 1)) {
      // Deliberately never answered.
    } else if (path === "/botcontrole" || path === "/botcontrole-200") {
      send(path === "/botcontrole" ? 403 : 200, BOT_PAGE);
    } else if (path === "/storing") {
      send(500, layout("Storing", "<h1>Er ging iets mis</h1><p>Probeer het later opnieuw, onze excuses.</p>"));
    } else if (path === "/robots.txt") {
      send(200, `User-agent: *\nAllow: /\n${sitemap ? `Sitemap: http://${request.headers.host}/sitemap.xml\n` : ""}`, "text/plain");
    } else if (path === "/sitemap.xml" && sitemap) {
      const urls = SITEMAP_PATHS.map((entry) => `<url><loc>http://${request.headers.host}${entry}</loc></url>`);
      send(200, `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join("")}</urlset>`, "application/xml");
    } else if (path === "/voorwaarden.pdf") {
      send(200, "%PDF-1.4", "application/pdf");
    } else if (path === "/favicon.ico") {
      send(204, "");
    } else if (PAGES[path] !== undefined) {
      const showBanner = cookieBanner && !/\bcookies=ja\b/.test(request.headers.cookie ?? "");
      send(200, showBanner ? PAGES[path].replace("</body>", `${COOKIE_BANNER}</body>`) : PAGES[path]);
    } else {
      send(404, layout("Niet gevonden", "<h1>Niet gevonden</h1><p>Deze pagina bestaat niet in de testwinkel.</p>"));
    }
  };

  const server = createServer(handle);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("The test shop did not get a port.");
  }

  return {
    origin: `http://127.0.0.1:${address.port}`,
    writes,
    requests,
    close: async () => {
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      server.closeAllConnections();
      await closed;
    },
  };
}

if (isCliEntry(import.meta.url, process.argv[1])) {
  const shop = await startShop({ port: 4173, cookieBanner: !process.argv.includes("--no-cookies") });
  console.log(`Testwinkel draait op ${shop.origin} (stoppen met Ctrl+C)`);
}
