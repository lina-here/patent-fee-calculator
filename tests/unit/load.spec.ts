import { expect, test } from "@playwright/test";
import { loadDataset } from "../../site/src/engine/load";

// Synthetic files only.

function fakeFetch(files: Record<string, unknown>) {
  const requested: string[] = [];
  const fetchFn = (url: string) => {
    requested.push(url);
    const found = url in files;
    return Promise.resolve({ ok: found, status: found ? 200 : 404, json: async () => files[url] });
  };
  return { fetchFn, requested };
}

const settings = { stale_days: 45 };
const offices = [{ code: "CH" }];
const chFile = { office: "CH", fees: [] };
const isaFile = { office: "ISA-EP", fees: [] };
const examples = [{ id: "ch-1" }];
const rates = { source: "ECB", date: "2026-12-09", per_eur: { USD: 1.05 } };

test("load reads index: settings, offices, fee files by office, examples by code, rates", async () => {
  const { fetchFn, requested } = fakeFetch({
    "site-data/index.json": [
      "examples/CH.json",
      "facts.json",
      "fees/CH.json",
      "fees/intl/ISA-EP.json",
      "offices.json",
      "rates.json",
      "settings.json",
    ],
    "site-data/examples/CH.json": examples,
    "site-data/fees/CH.json": chFile,
    "site-data/fees/intl/ISA-EP.json": isaFile,
    "site-data/offices.json": offices,
    "site-data/rates.json": rates,
    "site-data/settings.json": settings,
  });
  const data = await loadDataset("site-data/", fetchFn);
  expect(data.settings).toEqual(settings);
  expect(data.offices).toEqual(offices);
  expect(data.files).toEqual({ CH: chFile, "ISA-EP": isaFile });
  expect(data.examples).toEqual({ CH: examples });
  expect(data.rates).toEqual(rates);
  expect(requested).not.toContain("site-data/facts.json");
});

test("bundle.json in the index: fee and attorney files come from it, nothing one by one, no examples", async () => {
  const { fetchFn, requested } = fakeFetch({
    "d/index.json": ["attorney/CH.json", "bundle.json", "examples/CH.json", "fees/CH.json", "offices.json", "settings.json"],
    "d/bundle.json": { "attorney/CH.json": { office: "CH", figures: [] }, "fees/CH.json": chFile },
    "d/offices.json": offices,
    "d/settings.json": settings,
  });
  const data = await loadDataset("d", fetchFn);
  expect(data.files).toEqual({ CH: chFile });
  expect(Object.keys(data.attorney ?? {})).toEqual(["CH"]);
  expect(data.examples).toEqual({});
  expect(requested.sort()).toEqual(["d/bundle.json", "d/index.json", "d/offices.json", "d/settings.json"]);
});

test("no rates.json in the index: rates null", async () => {
  const { fetchFn } = fakeFetch({
    "d/index.json": ["offices.json", "settings.json"],
    "d/offices.json": [],
    "d/settings.json": settings,
  });
  const data = await loadDataset("d", fetchFn);
  expect(data.rates).toBeNull();
  expect(data.files).toEqual({});
  expect(data.examples).toEqual({});
});

test("a listed file that fails to load: rejects naming it", async () => {
  const { fetchFn } = fakeFetch({ "d/index.json": ["offices.json", "settings.json"], "d/offices.json": [] });
  await expect(loadDataset("d", fetchFn)).rejects.toThrow("d/settings.json");
});

test("two fee files for the same office: rejects naming the office", async () => {
  const { fetchFn } = fakeFetch({
    "d/index.json": ["fees/CH.json", "fees/intl/CH.json", "offices.json", "settings.json"],
    "d/fees/CH.json": chFile,
    "d/fees/intl/CH.json": chFile,
    "d/offices.json": [],
    "d/settings.json": settings,
  });
  await expect(loadDataset("d", fetchFn)).rejects.toThrow("two fee files for office CH");
});

test("a validation state's fee file with its own timing: rejects naming the office", async () => {
  const { fetchFn } = fakeFetch({
    "d/index.json": ["fees/DE.json", "offices.json", "settings.json"],
    "d/fees/DE.json": { office: "DE", timing: { entry_months: 1 }, fees: [] },
    "d/offices.json": [{ code: "DE", kind: "validation_state" }],
    "d/settings.json": settings,
  });
  await expect(loadDataset("d", fetchFn)).rejects.toThrow("validation state DE: its fee file sets its own timing");
});

test("a unitary fee file with its own timing: rejects naming the office", async () => {
  const { fetchFn } = fakeFetch({
    "d/index.json": ["fees/UP.json", "offices.json", "settings.json"],
    "d/fees/UP.json": { office: "UP", timing: { entry_months: 1 }, fees: [] },
    "d/offices.json": [{ code: "UP", kind: "unitary" }],
    "d/settings.json": settings,
  });
  await expect(loadDataset("d", fetchFn)).rejects.toThrow("UP: its fee file sets its own timing");
});
