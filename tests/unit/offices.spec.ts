import { expect, test } from "@playwright/test";
import { everyOfficeWithFeesApproved } from "../../site/src/offices";

const approved = (code: string) => ({ code, gate: { approved_on: "2026-12-10" } });
const pending = (code: string) => ({ code, gate: { approved_on: null } });

test.describe("everyOfficeWithFeesApproved", () => {
  test("every office with a fee file approved; offices without one do not count", () => {
    const index = ["offices.json", "fees/XA.json", "fees/intl/ISA-XA.json"];
    expect(everyOfficeWithFeesApproved([approved("XA"), approved("ISA-XA"), pending("XC")], index)).toBe(true);
  });

  test("one office with a fee file not approved: false", () => {
    const index = ["fees/XA.json", "fees/intl/ISA-XA.json"];
    expect(everyOfficeWithFeesApproved([approved("XA"), pending("ISA-XA")], index)).toBe(false);
  });

  test("offices without gate or with empty approval date count as not approved", () => {
    const index = ["fees/XA.json", "fees/XB.json"];
    expect(everyOfficeWithFeesApproved([{ code: "XA" }, { code: "XB", gate: { approved_on: "" } }], index)).toBe(false);
  });

  test("no office has a fee file: false (nothing covered)", () => {
    expect(everyOfficeWithFeesApproved([approved("XA")], ["offices.json"])).toBe(false);
  });

  test("not a list: false", () => {
    expect(everyOfficeWithFeesApproved({ offices: [] }, ["fees/XA.json"])).toBe(false);
    expect(everyOfficeWithFeesApproved([approved("XA")], { files: [] })).toBe(false);
  });
});
