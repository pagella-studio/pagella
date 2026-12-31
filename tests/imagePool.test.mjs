import test from "node:test";
import assert from "node:assert/strict";
import { ImagePool, imageBudget } from "../src/utils/imagePool.ts";

test("one read per flight, bounded LRU by bytes and count", async () => {
  const pool = new ImagePool(7, 2);
  let reads = 0;
  const get = key => pool.load(key, async () => { reads++; return key; }, s => s.length);
  await Promise.all([get("aa"), get("aa")]);
  await get("bb");
  await get("aa");
  await get("cc");
  await get("aa");
  assert.equal(reads, 3);
  await get("bb");
  assert.equal(reads, 4);
  await get("123456");
  assert.equal(pool.bytes, 6);
  await get("12345678");
  assert.equal(pool.bytes, 6);
  pool.trim(2);
  assert.equal(pool.bytes, 0);
});

test("late reads cannot refill a cleared pool or replace a newer flight", async () => {
  const pool = new ImagePool(8, 3);
  let finish;
  const stale = pool.load("k", () => new Promise(resolve => { finish = resolve; }), () => 2);
  await Promise.resolve();
  pool.clear();
  const read = () => pool.load("k", async () => "new", () => 3);
  await read();
  finish("old");
  assert.equal(await stale, "old");
  assert.equal(await read(), "new");
  assert.equal(pool.bytes, 3);
  await assert.rejects(pool.load("bad", async () => { throw Error("missing"); }, () => 1));
  assert.equal(await pool.load("bad", async () => "retry", () => 1), "retry");
});

test("resource pressure reduces source bytes and decode concurrency", () => {
  for (const key of ["bytes", "decodedBytes", "concurrent", "margin"]) {
    assert.ok(imageBudget(8, 8, false)[key] > imageBudget(4, 8, false)[key]);
    assert.ok(imageBudget(4, 8, false)[key] > imageBudget(8, 8, true)[key]);
  }
});
