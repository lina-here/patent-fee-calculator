# Patent Fee Calculator

Estimates the official fees for a patent, from filing to the last renewal, through the PCT or by filing directly at each
office: https://lina-here.github.io/patent-fee-calculator/

- **World map:** what one patent costs in each country over its full term, in total or by kind of fee.
- **Basic:** choose the offices and see the standard official fees.
- **Advanced:** adds the applicants, the size of the application, fee reductions, filing details and an optional estimate
  of attorney and agent fees.

It covers the United States, the European Patent Office (with the Unitary Patent and 36 countries where a European
patent can be validated), Japan, South Korea, China, Australia, Canada, India, Brazil, Mexico, Singapore, Israel,
New Zealand, South Africa, Thailand, Malaysia, Indonesia, the Philippines, Costa Rica, Ecuador, Kenya, Uganda, Saudi Arabia, the United Arab Emirates, Vietnam, Peru, Chile, Egypt, Qatar, Oman, the Dominican Republic, Ukraine, Kazakhstan, Russia, Moldova, Trinidad and Tobago, Honduras, OAPI (one patent for its African member countries), Algeria, Belarus, Brunei, Jordan, and (direct filing only) Argentina and Pakistan, plus the PCT international fees. Japan, South Korea and China also have utility models.

Every official fee keeps its published name and links to its source: the PCT Applicant's Guide, a fee schedule or the
office's own pages. Attorney and agent fees are ranges of published prices and are missing for many offices.

The results are estimates, not legal advice. Fees change and grant dates are averages, so confirm each amount with the
office before paying. Translation costs, late fees and bank charges are not included.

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
| `npm run build` | Copies `data/` to `site/data/` (with an `index.json` of its files) and bundles `site/src/main.ts` and `site/src/map.ts` into `site/js` |
| `python3 -m pytest` | Repository and data-copy checks |
| `npm run typecheck` | TypeScript type check |
| `npm run check:built` | Rebuilds and fails if `site/js` or `site/data` differ from what is committed |
| `npm run test:unit` | Unit tests (`tests/unit`) |
| `npm run test:e2e` | Browser tests against a local server on port 8130 (`tests/e2e`) |

`site/js` and `site/data` are build output and are committed: after changing `site/src` or `data/`, run
`npm run build` and commit the result.

Pushing to `main` runs the checks and deploys `site/` to GitHub Pages.

## License

Code under the MIT License (see `LICENSE`). Map shapes: Natural Earth (public domain) through world-atlas; licences of the
bundled libraries in `site/js/LICENSES.txt`.
