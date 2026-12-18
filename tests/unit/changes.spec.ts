import { expect, test } from "@playwright/test";
import type { Line, Result } from "../../site/src/engine/calculate";
import { changeSummary, diffResults, NO_CHANGE } from "../../site/src/ui/changes";
import type { OfficeRow } from "../../site/src/ui/results";

const line = (office: string, fee_id: string, amount: number, currency = "USD"): Line =>
  ({ office, fee_id, name: fee_id, amount, currency }) as Line;

const result = (lines: Line[]): Result => {
  const by_currency: Record<string, { within: number; projected: number }> = {};
  for (const l of lines) {
    by_currency[l.currency] ??= { within: 0, projected: 0 };
    by_currency[l.currency].within += l.amount;
  }
  return { lines, totals: { by_currency, display: null } } as unknown as Result;
};

const row = (code: string | null, heading: string, amounts: Record<string, number>): OfficeRow => ({ code, heading, amounts, estimate: null });

test.describe("diffResults", () => {
  const before = result([line("XA", "filing", 100), line("XA", "search", 50), line("XB", "filing", 10, "GBP")]);
  const beforeRows = [row("XA", "Office A", { USD: 150 }), row("XB", "Office B", { GBP: 10 })];

  test("nothing changed", () => {
    const changes = diffResults(before, before, beforeRows, beforeRows);
    expect(changes.fees).toEqual([]);
    expect(changes.rows).toEqual([]);
    expect(changes.grand).toEqual([]);
    expect(changeSummary(changes).text).toBe(NO_CHANGE);
  });

  test("an amount that changed, a fee that appeared, a fee that disappeared", () => {
    const after = result([line("XA", "filing", 130), line("XA", "extra", 20), line("XB", "filing", 10, "GBP")]);
    const afterRows = [row("XA", "Office A", { USD: 150 }), row("XB", "Office B", { GBP: 10 })];
    const changes = diffResults(before, after, beforeRows, afterRows);
    const byId = Object.fromEntries(changes.fees.map((fee) => [fee.fee_id, fee]));
    expect(Object.keys(byId).sort()).toEqual(["extra", "filing", "search"]);
    expect(byId.filing.before?.amount).toBe(100);
    expect(byId.filing.after?.amount).toBe(130);
    expect(byId.extra.before).toBeNull();
    expect(byId.search.after).toBeNull();
    expect(changes.rows).toEqual([]); // the office total stayed 150
    expect(changeSummary(changes).text).toBe("Your change updated fees; the totals did not change.");
  });

  test("office total and grand total changes, signed per currency", () => {
    const after = result([line("XA", "filing", 600), line("XA", "search", 50), line("XB", "filing", 4, "GBP")]);
    const afterRows = [row("XA", "Office A", { USD: 650 }), row("XB", "Office B", { GBP: 4 })];
    const changes = diffResults(before, after, beforeRows, afterRows);
    expect(changes.rows.map((r) => [r.code, r.deltas])).toEqual([
      ["XA", [["USD", 500]]],
      ["XB", [["GBP", -6]]],
    ]);
    expect(changes.grand).toEqual([["GBP", -6], ["USD", 500]]);
    expect(changeSummary(changes).text).toBe("Your change updated: Office A +500 USD; Office B -6 GBP");
  });

  test("a decimal difference is exact", () => {
    const a = result([line("XA", "f", 0.1)]);
    const b = result([line("XA", "f", 0.3)]);
    const changes = diffResults(a, b, [row("XA", "Office A", { USD: 0.1 })], [row("XA", "Office A", { USD: 0.3 })]);
    expect(changes.rows[0].deltas).toEqual([["USD", 0.2]]);
  });

  test("a row that appears is new; the summary lists four offices then 'and N more'", () => {
    const rows = ["A", "B", "C", "D", "E", "F"].map((x) => row(`X${x}`, `Office ${x}`, { USD: 5 }));
    const changes = diffResults(result([]), result(rows.map((r) => line(r.code!, "f", 5))), [], rows);
    expect(changes.rows.every((r) => r.isNew)).toBe(true);
    const summary = changeSummary(changes);
    expect(summary.offices.map((o) => o.code)).toEqual(["XA", "XB", "XC", "XD"]);
    expect(summary.text).toBe("Your change updated: Office A +5 USD; Office B +5 USD; Office C +5 USD; Office D +5 USD; and 2 more");
  });
});
