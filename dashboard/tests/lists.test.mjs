import assert from "node:assert/strict";
import { test } from "node:test";
import { alertHref, spikeFacts } from "../src/lib/alerts.ts";
import { alertText } from "../src/lib/format.ts";
import { fits, gpuAccess, memoryGb, rankGpus } from "../src/lib/gpus.ts";
import { pageNumbers, pageOf } from "../src/lib/pages.ts";

const gpu = (instance_type, gpus, gpu_memory, vcpus, usd_per_hour) => ({
  instance_type, gpus, gpu_memory, vcpus, memory: "", usd_per_hour, usd_per_month: usd_per_hour * 730, quota_group: instance_type.startsWith("p") ? "P" : "G and VT",
});
// Real prices in Mumbai, 20 Dec 2026.
const CARDS = [
  gpu("g6f.large", 0.125, "3 GB", 2, 0.24), gpu("g4dn.xlarge", 1, "16 GB", 4, 0.579), gpu("g4dn.2xlarge", 1, "16 GB", 8, 0.828), gpu("g6.xlarge", 1, "24 GB", 4, 0.9664),
  gpu("g5.xlarge", 1, "24 GB", 4, 1.208), gpu("p2.xlarge", 1, "NA", 4, 1.718), gpu("g6e.xlarge", 1, "48 GB", 4, 2.235), gpu("g7e.2xlarge", 1, "96 GB", 8, 5.493),
];
const names = (r) => r.map((x) => x.card.instance_type);

test("pages: the right items, never past the end", () => {
  const items = Array.from({ length: 23 }, (_, i) => i);
  assert.deepEqual(pageOf(items, 3, 10), { page: 3, items: [20, 21, 22] });
  assert.equal(pageOf(items, 9, 10).page, 3); // the list got shorter
  assert.deepEqual(pageOf([], 1, 10), { page: 1, items: [] });
  assert.deepEqual(pageNumbers(1, 3), [1, 2, 3]);
  assert.deepEqual(pageNumbers(7, 20), [1, null, 6, 7, 8, null, 20]);
  assert.deepEqual(pageNumbers(4, 5), [1, 2, 3, 4, 5]);
});

test("GPU servers: best value first, one of each size, then by price", () => {
  const ranked = rankGpus(CARDS, null);
  assert.deepEqual(names(ranked.filter((r) => r.recommended)), ["g4dn.xlarge", "g6.xlarge", "g6e.xlarge"]);
  assert.deepEqual(names(ranked.slice(3)), ["g6f.large", "g4dn.2xlarge", "g5.xlarge", "p2.xlarge", "g7e.2xlarge"]);
  assert.equal(memoryGb(gpu("p5en.48xlarge", 8, "141 GB HBM3e", 192, 75.96)), 1128);
});

test("GPU access follows the account's limits", () => {
  const none = { g_and_vt_vcpus: 0, p_vcpus: 0 };
  assert.equal(gpuAccess(CARDS, null), null);
  assert.equal(gpuAccess(CARDS, none), false);
  assert.equal(gpuAccess(CARDS, { g_and_vt_vcpus: 4, p_vcpus: 0 }), true);
  assert.equal(fits(CARDS[1], none), false);
  // With a small limit, only servers it allows are recommended.
  assert.deepEqual(names(rankGpus(CARDS, { g_and_vt_vcpus: 2, p_vcpus: 0 }).filter((r) => r.recommended)), []);
});

test("every alert leads to where it can be dealt with", () => {
  const at = (kind, extra) => alertHref({ app: "gift shop", kind, ts_ms: 5, extra });
  assert.equal(at("spike", { current_minutes: 9, baseline_minutes: 60 }), "/overview?why=gift+shop&at=5&now=9&before=60#why");
  assert.equal(at("release_cost"), "/apps/gift%20shop#releases");
  assert.equal(at("loop"), "/control#loops");
  assert.equal(at("unpriced", { models: ["a/b"] }), "/settings?price=a%2Fb");
  assert.equal(at("something new"), "/apps/gift%20shop");
});

test("a spike alert is a few facts, also for old alerts", () => {
  const now = spikeFacts({ extra: { ratio: 4, current_usd_per_min: 0.04, usual_usd_per_min: 0.01, reason: "Main reason: x." } });
  assert.deepEqual(now, { facts: [["Now", "$2.40 an hour"], ["Usually", "$0.60 an hour"]], reason: "Main reason: x." });
  assert.deepEqual(spikeFacts({ extra: { ratio: null, current_usd_per_min: 0.04 } }).facts[1], ["Usually", "almost nothing"]);
  assert.equal(alertText("v2 costs 38% more per request than v1 (likely 25% to 55%, 40 requests measured)."), "v2 costs 38% more per request than v1.");
});
