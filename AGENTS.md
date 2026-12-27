# Repository Guidelines

## Project Structure & Module Organization

`src/` contains the TypeScript CLI and its modules: `index.ts` scans pages, `analyze.ts` interprets saved findings, and `report.ts` creates standalone HTML reports. Shared analysis, provider, CLI entry detection, URL validation, and pinned outbound proxy logic lives in `a11y-analysis.ts`, `openai-analysis-provider.ts`, `cli-entry.ts`, `url-security.ts`, and `pinned-proxy.ts`. Tests are colocated as `*.test.ts`; the controlled browser fixture is `src/fixtures/accessibility-violations.html`. Generated JSON and HTML reports go under the ignored `reports/` directory.

## Build, Test, and Development Commands

Use Node.js 20 or newer. Install dependencies and the pinned browser with:

```bash
npm install
npx playwright install chromium
```

- `npm run opdracht -- example.com` sets up or rescans a client in `klanten/` (`assignment.ts`, `site-inspection.ts`, `compare.ts`).
- `npm run controle -- example.com` serves the manual check form (`review-server.ts`, `review-form.ts`).
- `npm run scan:a11y -- https://example.com` scans a public HTTP(S) page.
- `npm run analyze:a11y -- reports/<page>/<scan>.json` analyzes an existing scan.
- `npm run report:a11y -- reports/<page>/<scan>.json` generates its HTML report.
- `npm test` recursively discovers and runs `*.test.ts` files through `tsx` and `node:test`.
- `npm run typecheck` checks TypeScript; `npm run lint` also rejects unused locals and parameters.

## Coding Style & Naming Conventions

Use TypeScript with strict compiler settings, ES modules, two-space indentation, semicolons, and double-quoted strings. Keep local module import specifiers ending in `.js` for NodeNext resolution. Use descriptive `camelCase` names, `PascalCase` for types, and name tests after the module they cover (for example, `url-security.test.ts`). No separate formatter or linter is configured; `lint` is the TypeScript compiler with unused-code checks.

## Testing Guidelines

Add focused tests beside the module as `*.test.ts`, using `node:test` and `node:assert/strict`. The scanner integration test launches Chromium and uses the local fixture; install Chromium before running the full suite. There is no configured coverage threshold. Changes to URL validation should cover rejected local/private destinations as well as allowed public URLs.

## Commit & Pull Request Guidelines

Use short, imperative commit subjects, such as `Reject private IPv6 destinations`. PRs should explain behavior changes, list validation commands and results, link related issues, and call out security or configuration effects. Include a screenshot when changing the generated HTML report’s appearance.

## Security & Configuration

Preserve the public HTTP(S)-only scan boundary and request checks for redirects and browser resources. Keep API keys in environment variables or an uncommitted `.env`; never include secrets or generated reports in commits. Playwright is intentionally pinned for supported Ubuntu compatibility; consult `README.md` before upgrading it.
