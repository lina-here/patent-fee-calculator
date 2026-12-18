import { expect, test } from "@playwright/test";
import { csvField, csvFilename } from "../../site/src/ui/export";

test("csvField: RFC 4180 quoting of commas, quotes and line breaks only", () => {
  expect(csvField("plain")).toBe("plain");
  expect(csvField("a, b")).toBe('"a, b"');
  expect(csvField('say "yes"')).toBe('"say ""yes"""');
  expect(csvField("two\nlines")).toBe('"two\nlines"');
  expect(csvField("two\r\nlines")).toBe('"two\r\nlines"');
  expect(csvField("")).toBe("");
});

test("csvFilename: date of calculation", () => {
  expect(csvFilename("2026-12-11")).toBe("patent-fees-2026-12-11.csv");
});
