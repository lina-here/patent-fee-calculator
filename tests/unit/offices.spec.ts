import { expect, test } from "@playwright/test";
import { anyOfficeApproved } from "../../site/src/offices";

test.describe("anyOfficeApproved", () => {
  test("empty list: none approved", () => {
    expect(anyOfficeApproved([])).toBe(false);
  });

  test("offices without gate or with empty approval date: none approved", () => {
    expect(anyOfficeApproved([{}, { gate: {} }, { gate: { approved_on: null } }, { gate: { approved_on: "" } }])).toBe(
      false,
    );
  });

  test("one office with an approval date: approved", () => {
    expect(anyOfficeApproved([{ gate: {} }, { gate: { approved_on: "2026-12-10" } }])).toBe(true);
  });

  test("not a list: none approved", () => {
    expect(anyOfficeApproved({ offices: [] })).toBe(false);
  });
});
