import { expect, test } from "@playwright/test";
import { convert, ratesText } from "../../site/src/engine/currency";
import type { Dataset } from "../../site/src/engine/types";

const rates: Dataset["rates"] = {
  source: "ECB", date: "2026-12-18", per_eur: { USD: 2 },
  other: { source: "", name: "European Commission", date: "2026-12-01", per_eur: { USD: 9, CLP: 1000 } },
};
const data = { settings: { rates_source: "ECB" }, rates } as unknown as Dataset;

test("a currency the first source lacks converts at the second source's rate; the first source wins", () => {
  expect(convert(500, "CLP", "USD", rates)).toBe(1);
  expect(convert(2, "USD", "EUR", rates)).toBe(1);
  expect(convert(1, "XXX", "EUR", rates)).toBeNull();
});

test("the second source is named only when one of the currencies needs it", () => {
  expect(ratesText(data, "2026-12-18", ["USD", "EUR"])).toBe("ECB rates of 2026-12-18");
  expect(ratesText(data, "2026-12-18", ["USD", "CLP"])).toBe("ECB rates of 2026-12-18 and European Commission rates of 2026-12-01");
});
