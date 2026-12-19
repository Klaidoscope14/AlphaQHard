import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { every, forget, read } from "../src/lib/live.ts";

let asked = 0;
let status = 200;
let onBack;
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

beforeEach(() => {
  asked = 0;
  status = 200;
  forget();
  globalThis.fetch = async () => new Response(JSON.stringify({ n: ++asked }), { status });
  globalThis.document = { hidden: false, addEventListener: (_, f) => (onBack = f), removeEventListener: () => (onBack = undefined) };
});

test("parts of a page asking for the same thing share one request", async () => {
  const got = await Promise.all([read("/a"), read("/a"), read("/a")].map(async (r) => (await r).json()));
  assert.deepEqual([got, asked], [[{ n: 1 }, { n: 1 }, { n: 1 }], 1]);
  await read("/b");
  assert.equal(asked, 2, "another address is another request");
});

test("old answers, failures and answers from before a change are not reused", async () => {
  await read("/a", 20);
  await wait(30);
  await read("/a", 20);
  assert.equal(asked, 2);
  forget();
  await read("/a");
  assert.equal(asked, 3);
  forget();
  status = 503;
  await read("/a");
  await read("/a");
  assert.equal(asked, 5);
});

test("a hidden tab stops asking and catches up when it is back", async () => {
  let runs = 0;
  const end = every(20, () => runs++);
  await wait(10);
  assert.equal(runs, 1, "at once");
  document.hidden = true;
  await wait(70);
  assert.equal(runs, 1);
  document.hidden = false;
  onBack();
  assert.equal(runs, 2);
  end();
  await wait(50);
  assert.equal(runs, 2);
});
