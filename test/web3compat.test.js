// Replays test/fixtures/web3-parity.json, outputs recorded from web3.js
// 1.10.4 (see test/tools/record-web3-parity.js), against the ports in
// src/services/web3compat.js. Results AND error messages must match.

const test = require("node:test");
const assert = require("node:assert");
const path = require("path");

const compat = require("../build/services/web3compat");
const { cases } = require("./fixtures/web3-parity.json");

const ABIS = path.join(__dirname, "../src/abis");

function dec(v) {
  if (v && typeof v === "object" && "num" in v) return Number(v.num);
  if (v && typeof v === "object" && v.nil) return null;
  if (v && typeof v === "object" && v.undef) return undefined;
  return v;
}
function run(fn) {
  try {
    return { ok: fn() };
  } catch (e) {
    return { error: e.message };
  }
}
async function runAsync(fn) {
  try {
    return { ok: await fn() };
  } catch (e) {
    return { error: e.message };
  }
}
const pick = (c) => JSON.parse(JSON.stringify({ ok: c.ok, error: c.error }));
const same = (actual, c) => JSON.stringify(JSON.parse(JSON.stringify(actual))) === JSON.stringify(pick(c));

function report(name, failures, total) {
  assert.strictEqual(
    failures.length,
    0,
    `${failures.length}/${total} ${name} cases differ from web3, e.g.:\n${failures
      .slice(0, 5)
      .map((f) => JSON.stringify(f))
      .join("\n")}`
  );
}

test("soliditySha3 matches web3", () => {
  const failures = [];
  for (const c of cases.soliditySha3) {
    const actual = run(() => compat.soliditySha3(...c.args.map(dec)));
    if (!same(actual, c)) failures.push({ args: c.args, expected: pick(c), actual });
  }
  report("soliditySha3", failures, cases.soliditySha3.length);
});

test("validators match web3", () => {
  const failures = [];
  for (const c of cases.validators) {
    for (const fn of ["isAddress", "isHexStrict", "checkAddressChecksum"]) {
      const actual = run(() => compat[fn](c.input));
      if (!same(actual, c[fn])) failures.push({ fn, input: c.input, expected: pick(c[fn]), actual });
    }
  }
  report("validator", failures, cases.validators.length * 3);
});

test("hashMessage matches web3", () => {
  const failures = [];
  for (const c of cases.hashMessage) {
    const actual = run(() => compat.hashMessage(c.input));
    if (!same(actual, c)) failures.push({ input: c.input, expected: pick(c), actual });
  }
  report("hashMessage", failures, cases.hashMessage.length);
});

test("sign matches web3", () => {
  const failures = [];
  for (const c of cases.sign) {
    const actual = run(() => compat.sign(c.data, c.key));
    if (!same(actual, c)) failures.push({ data: c.data, expected: pick(c), actual });
  }
  report("sign", failures, cases.sign.length);
});

test("recover matches web3", () => {
  const failures = [];
  for (const c of cases.recover) {
    const actual = run(() => compat.recover(c.message, c.signature));
    if (!same(actual, c)) failures.push({ message: c.message, signature: c.signature, expected: pick(c), actual });
  }
  report("recover", failures, cases.recover.length);
});

test("privateKeyToAccount matches web3", () => {
  const failures = [];
  for (const c of cases.privateKeyToAccount) {
    const actual = run(() => {
      const acct = compat.privateKeyToAccount(c.key);
      return typeof c.ok === "string" ? acct.address : { address: acct.address, privateKey: acct.privateKey };
    });
    if (!same(actual, c)) failures.push({ key: c.key, expected: pick(c), actual });
  }
  report("privateKeyToAccount", failures, cases.privateKeyToAccount.length);
});

test("contract address, encoding and decoding match web3", async () => {
  const failures = [];
  const abis = {};
  const abiOf = (file) => {
    abis[file] = abis[file] || require(path.join(ABIS, `${file}.json`)).abi;
    return abis[file];
  };
  const someAddress = "0x00000000000000000000000000000000000a0001";
  for (const c of cases.contracts) {
    let actual;
    if (c.kind === "address") {
      actual = run(() => compat.makeContract(abiOf(c.file), dec(c.address), null).options.address);
    } else if (c.kind === "encode") {
      const contract = compat.makeContract(abiOf(c.file), someAddress, null);
      actual = run(() => contract.methods[c.name](...c.args.map(dec)).encodeABI());
    } else {
      const rpc = { request: async () => dec(c.returnValue) };
      const contract = compat.makeContract(abiOf(c.file), someAddress, rpc);
      const fn = abiOf(c.file).find((e) => e.type === "function" && e.name === c.name);
      const args = fn.inputs.map((p) => (p.type === "address" ? someAddress : p.type === "string" ? "" : p.type === "bytes32" ? `0x${"00".repeat(32)}` : 1));
      actual = await runAsync(() => contract.methods[c.name](...args).call());
    }
    if (!same(actual, c)) failures.push({ ...c, ok: undefined, error: undefined, expected: pick(c), actual });
  }
  report("contract", failures, cases.contracts.length);
});
