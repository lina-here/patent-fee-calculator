# Patent Fee Calculator

A static website that will estimate the official fees for a patent application filed through the PCT, from the
international phase to national entry and grant. Every amount comes from a published source: the PCT Applicant's Guide
and Schedule of Fees, or the patent office's own fee schedule.

**Status: in preparation.** No office is covered yet. Do not use it for budgeting.

Everything runs in your browser. The site sends nothing anywhere and loads only its own files.

## Development

Requirements: Python 3.10+, Node 22+.

```sh
npm ci
pip install --require-hashes -r requirements-dev.txt
npx playwright install chromium
```

| Command | What it does |
|---|---|
| `npm run build` | Copies `data/` to `site/data/` (with an `index.json` of its files) and bundles `site/src/main.ts` into `site/js/main.js` |
| `python3 -m pytest` | Repository and data-copy checks |
| `npm run typecheck` | TypeScript type check |
| `npm run check:built` | Rebuilds and fails if `site/js` or `site/data` differ from what is committed |
| `npm run test:unit` | Unit tests (`tests/unit`) |
| `npm run test:e2e` | Browser tests against a local server on port 8130 (`tests/e2e`) |

`site/js` and `site/data` are build output and are committed: after changing `site/src` or `data/`, run
`npm run build` and commit the result.

Pushing to `main` runs the checks and deploys `site/` to GitHub Pages.

## License

Code under the MIT License (see `LICENSE`).
