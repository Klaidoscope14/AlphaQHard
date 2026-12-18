import assert from "node:assert/strict";
import { test } from "node:test";
import { totalSaved } from "../src/lib/savings.ts";

const result = (saved_usd, low, high) => ({ saved_usd, saving_low_pct: low, saving_high_pct: high });

test("losses count, unconfirmed switches do not", () => {
  assert.equal(totalSaved([result(5, 10, 20), result(-2, -30, -5), result(100, null, null)]), 3);
  assert.equal(totalSaved([]), 0);
});
