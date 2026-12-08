// Black-box safety net for the background worker (build/worker.js).
//
// Jobs are put on the real Bull queues in Redis; the worker processes them
// against the fake chain. Each case records the contract reads, the signed
// transactions broadcast (raw and decoded) and the resulting database rows.

const { test, before, after } = require("node:test");
const Queue = require("bull");

const { childEnv, REDIS_URL } = require("./helpers/env");
const { startFakeNode, decodeTx } = require("./helpers/fakeRpc");
const { ADDR, resetDatabase, resetRedis, query } = require("./helpers/state");
const { freePort, startChild } = require("./helpers/proc");
const { golden } = require("./helpers/golden");

const G = golden("worker");

let worker;
let polygon;
let ethereum;
const queues = {};

// Same names and connection the app uses.
const QUEUE_NAMES = {
  mintMirrors: "Mint mirrors",
  gravedig: "Dig graves",
  checkOnProspectives: "Check on prospectives",
};

before(async () => {
  await resetDatabase();
  await resetRedis();
  polygon = await startFakeNode("polygon", 137);
  ethereum = await startFakeNode("ethereum", 1);
  worker = startChild({
    entry: "worker.js",
    env: childEnv({
      port: await freePort(),
      polygonUrl: polygon.url,
      ethereumUrl: ethereum.url,
      extra: { WORKER: "true" },
    }),
    ready: ["Database connection has been established"],
  });
  await worker.started;
  for (const [k, name] of Object.entries(QUEUE_NAMES)) {
    queues[k] = new Queue(name, REDIS_URL);
  }
});

after(async () => {
  G.save();
  await Promise.all(Object.values(queues).map((q) => q.close()));
  if (worker) await worker.stop();
  if (polygon) await polygon.close();
  if (ethereum) await ethereum.close();
});

// Put one job on a queue (as submitJob does), wait for it, and record what
// it did on chain.
async function runJob(name, queueKey, id, data) {
  const p0 = { calls: polygon.calls.length, txs: polygon.rawTxs.length };
  const e0 = { calls: ethereum.calls.length, txs: ethereum.rawTxs.length };
  const job = await queues[queueKey].add({ id, ...data }, { jobId: id });
  let outcome;
  try {
    outcome = { completed: true, returnValue: (await job.finished()) ?? null };
  } catch (err) {
    outcome = { completed: false, error: String(err && err.message) };
  }
  const record = {
    outcome,
    contractCalls: [
      ...polygon.calls.slice(p0.calls),
      ...ethereum.calls.slice(e0.calls),
    ],
    transactions: [
      ...polygon.rawTxs.slice(p0.txs).map((raw) => ({ net: "polygon", ...decodeTx(raw) })),
      ...ethereum.rawTxs.slice(e0.txs).map((raw) => ({ net: "ethereum", ...decodeTx(raw) })),
    ],
  };
  G.check(name, record);
  return record;
}

test("mint mirrors", { timeout: 60000 }, async () => {
  await runJob("mint mirror-free", "mintMirrors", "mirror-free", {
    mintcode: "mirror-free",
    address: ADDR.mirror,
  });
});

test("dig graves", { timeout: 60000 }, async () => {
  // Lifeform 7 is gone on chain: the gravedigger cleans it up.
  await runJob("dig grave for dead lifeform 7", "gravedig", "7-Lifeform #7", { tokenId: 7 });
  // Lifeform 5 is alive on chain: nothing is sent.
  await runJob("dig grave for living lifeform 5", "gravedig", "5-Lifeform #5", { tokenId: 5 });
  G.check(
    "lifeforms after digging",
    await query('SELECT "tokenId", alive FROM lifeforms ORDER BY id')
  );
});

test("check on prospectives", { timeout: 60000 }, async () => {
  // The fake chain reports ADDR.buyer as owner: becomes a buyer.
  await runJob("prospective that bought", "checkOnProspectives", `20+${ADDR.buyer}`, {
    tokenId: 20,
    address: ADDR.buyer,
  });
  // Someone else owns it and the deadline passed: expires.
  await runJob(
    "prospective that expired",
    "checkOnProspectives",
    "30+0x000000000000000000000000000000000000dEaD",
    { tokenId: 30, address: "0x000000000000000000000000000000000000dEaD" }
  );
  const strip = (rows) => rows.map(({ createdAt, updatedAt, ...rest }) => rest);
  G.check("prospect tables after checks", {
    prospectives: strip(await query("SELECT * FROM prospectives ORDER BY id")),
    buyers: strip(await query("SELECT * FROM buyers ORDER BY id")),
    expireds: strip(await query("SELECT * FROM expireds ORDER BY id")),
  });
});
