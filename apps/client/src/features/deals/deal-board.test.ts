import { expect, it } from "vitest";

import { formatMoney } from "@/lib/format";

import { formatStageTotal } from "./deal-board";

it("totals a stage per currency instead of adding amounts across currencies", () => {
  expect(
    formatStageTotal([
      { currency: "JPY", value: 1_000 },
      { currency: "USD", value: 20 },
      { currency: "JPY", value: 500 },
    ]),
  ).toBe(`${formatMoney(1_500, "JPY")} + ${formatMoney(20, "USD")}`);
  expect(formatStageTotal([])).toBe(formatMoney(0, "JPY"));
});
