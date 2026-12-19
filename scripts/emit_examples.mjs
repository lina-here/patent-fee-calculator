// Run calculate on every example in site/data/examples and write build/examples.json:
// [{office, id, lines, totals, flags, not_covered, assumptions, match}] (match = lines and per-currency totals equal the
// example's expected). Exit code 1 when any example does not match.
// Reads site/data (run `npm run build` first). Bundles site/src/engine to build/engine.mjs (build/ is gitignored).
// Options: --site-data <dir> (copy of data/, with index.json) and --out <file> (default build/examples.json);
// checks/gate_sheet.py passes both.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(repo, "build");
const option = (name) => {
  const at = process.argv.indexOf(name);
  return at >= 0 ? process.argv[at + 1] : undefined;
};
const engine = join(out, "engine.mjs");
mkdirSync(out, { recursive: true });

await build({
  stdin: {
    contents: 'export { calculate, matchesExample } from "./calculate"; export { loadDataset } from "./load";',
    resolveDir: join(repo, "site", "src", "engine"),
    loader: "ts",
  },
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: engine,
  logLevel: "warning",
});
const { calculate, matchesExample, loadDataset } = await import(pathToFileURL(engine).href);

const siteData = option("--site-data") ?? join(repo, "site", "data");
const readFetch = async (url) => {
  try {
    const text = readFileSync(join(siteData, url.replace(/^data\//, "")), "utf-8");
    const parsed = JSON.parse(text);
    // without the bundle the loader reads every file, examples included
    return { ok: true, status: 200, json: async () => (url.endsWith("/index.json") ? parsed.filter((path) => path !== "bundle.json") : parsed) };
  } catch {
    return { ok: false, status: 404, json: async () => null };
  }
};

const data = await loadDataset("data", readFetch);
const results = [];
for (const [office, examples] of Object.entries(data.examples)) {
  for (const example of examples) {
    const result = calculate(example.scenario, data, example.today);
    results.push({
      office,
      id: example.id,
      lines: result.lines.map(
        ({ office: lineOffice, fee_id, name, due, bucket, amount, currency, base_amount, quantity, reductions, refused, sources, flag, held_flat, credit, capped, payer_office }) => ({
          office: lineOffice,
          fee_id,
          name,
          due,
          bucket,
          amount,
          currency,
          base_amount,
          quantity,
          reductions,
          refused,
          sources,
          flag,
          held_flat,
          credit,
          capped,
          payer_office,
        }),
      ),
      totals: result.totals,
      flags: result.flags,
      not_covered: result.not_covered,
      assumptions: result.assumptions,
      match: matchesExample(example, result),
    });
  }
}
const outFile = option("--out") ?? join(out, "examples.json");
mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, JSON.stringify(results, null, 2) + "\n");
const failed = results.filter((r) => !r.match).map((r) => `${r.office}/${r.id}`);
console.log(`examples: ${results.length}, not matching: ${failed.length ? failed.join(", ") : "none"}`);
if (failed.length) process.exitCode = 1;
