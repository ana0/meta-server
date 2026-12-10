// Records what web3.js 1.10.4 returns (or throws) for many inputs to the
// helpers src/services/web3compat.js replaces, into
// test/fixtures/web3-parity.json. test/web3compat.test.js replays them.
//
// web3 is no longer a dependency. To re-record (only needed if you add cases):
//   npm install --no-save web3@1.10.4 && node test/tools/record-web3-parity.js
//
// Inputs are generated from a fixed seed, so re-recording is reproducible.

const fs = require("fs");
const path = require("path");
const Web3 = require("web3");
const { ethers } = require("ethers");

const web3 = new Web3();
const { utils } = web3;
const { accounts } = web3.eth;
const ABIS = path.join(__dirname, "../../src/abis");

// --- deterministic randomness ------------------------------------------------
let seed = 0x5eed;
function rand() {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x80000000;
}
const randInt = (n) => Math.floor(rand() * n);
const pick = (xs) => xs[randInt(xs.length)];
const randHex = (bytes) => {
  let s = "";
  for (let i = 0; i < bytes; i++) s += randInt(256).toString(16).padStart(2, "0");
  return s;
};
const randKey = () => {
  for (;;) {
    const k = `0x${randHex(32)}`;
    if (BigInt(k) > 0n && BigInt(k) < ethers.N) return k;
  }
};

// --- values that survive JSON --------------------------------------------------
function enc(v) {
  if (typeof v === "number") return { num: Object.is(v, -0) ? "-0" : String(v) };
  if (v === null) return { nil: true };
  if (v === undefined) return { undef: true };
  return v; // strings, booleans
}
function run(fn) {
  try {
    return { ok: normalize(fn()) };
  } catch (e) {
    return { error: e.message };
  }
}
function normalize(v) {
  if (v && typeof v === "object" && !Array.isArray(v)) {
    const out = {};
    Object.keys(v)
      .filter((k) => k !== "__length__")
      .forEach((k) => {
        out[k] = normalize(v[k]);
      });
    return out;
  }
  return v;
}

// --- input pools -------------------------------------------------------------------
const addr = () => ethers.getAddress(`0x${randHex(20)}`);
function addressVariants(a) {
  const lower = a.toLowerCase();
  const badChecksum = a.replace(/[a-f]/, (c) => c.toUpperCase()) === a
    ? a.replace(/[A-F]/, (c) => c.toLowerCase())
    : a.replace(/[a-f]/, (c) => c.toUpperCase());
  return [
    a,
    lower,
    `0x${lower.slice(2).toUpperCase()}`,
    lower.slice(2),
    a.slice(2),
    `0X${lower.slice(2)}`,
    badChecksum,
    `${lower}00`,
    lower.slice(0, 41),
  ];
}
const numbers = [0, 1, 7, 255, 256, 65535, 2 ** 31, 2 ** 32, 2 ** 53 - 1, 1700000000, -1, -7, -(2 ** 53 - 1), 1.5, -0, NaN, Infinity, 2 ** 64, 1e21];
const numericStrings = ["0", "7", "007", " 12 ", "", "1e3", "1.5", "-5", "-0", "Infinity", "12345678901234567890", "0b101"];
const texts = ["abc", "hello world", "remember me", "goodbye 🌱", "café", "記憶", "\u0000ab\u0000", "x\ud83dy", "a\r\nb", "test-wildcard-code", "mirror-used", " "];
const hexes = ["0x", "0x1", "0x01", "0xabc", "0xABCD", "0Xab", "-0x5", "-0X5", "0xzz", "0xc0de", `0x${"00".repeat(32)}`];
const pool = () => [
  ...numbers,
  ...numericStrings,
  ...texts,
  ...hexes,
  true,
  false,
  ...addressVariants(addr()),
];

const cases = {};

// soliditySha3 -------------------------------------------------------------------
cases.soliditySha3 = [];
for (const v of pool()) cases.soliditySha3.push({ args: [enc(v)], ...run(() => utils.soliditySha3(v)) });
for (let i = 0; i < 300; i++) {
  // memoryform seeds: (address, createdCount, killedCount, distributions)
  const a = pick(addressVariants(addr()).slice(0, 5));
  const args = [a, randInt(50), randInt(50), randInt(200)];
  cases.soliditySha3.push({ args: args.map(enc), ...run(() => utils.soliditySha3(...args)) });
}
for (let i = 0; i < 200; i++) {
  const t = pick([randInt(10000), String(randInt(10000)), randInt(2 ** 31)]);
  cases.soliditySha3.push({ args: [enc(t)], ...run(() => utils.soliditySha3(t)) });
}
for (let i = 0; i < 200; i++) {
  const all = pool();
  const args = [pick(all), pick(all)];
  cases.soliditySha3.push({ args: args.map(enc), ...run(() => utils.soliditySha3(...args)) });
}

// validators ----------------------------------------------------------------------
cases.validators = [];
const strs = [...pool().filter((v) => typeof v === "string")];
for (let i = 0; i < 100; i++) strs.push(...addressVariants(addr()));
for (const s of strs) {
  cases.validators.push({
    input: s,
    isAddress: run(() => utils.isAddress(s)),
    isHexStrict: run(() => utils.isHexStrict(s)),
    checkAddressChecksum: run(() => utils.checkAddressChecksum(s)),
  });
}

// hashMessage -------------------------------------------------------------------
cases.hashMessage = [];
const messages = [...strs];
for (let i = 0; i < 100; i++) messages.push(`0x${randHex(randInt(40))}`, `0x${randHex(32)}`);
for (const m of messages) cases.hashMessage.push({ input: m, ...run(() => accounts.hashMessage(m)) });

// sign ------------------------------------------------------------------------------
cases.sign = [];
const keys = [randKey(), randKey(), randKey()];
for (let i = 0; i < 150; i++) {
  const k = keys[i % 3];
  const key = i % 2 ? k : k.slice(2);
  const data = i % 5 === 0 ? pick(texts) : `0x${randHex(32)}`;
  cases.sign.push({ data, key, ...run(() => accounts.sign(data, key).signature) });
}
for (const key of ["0x1234", "", `0x${randHex(33)}`, `0x0x${randHex(32)}`]) {
  cases.sign.push({ data: `0x${randHex(32)}`, key, ...run(() => accounts.sign(`0x${randHex(32)}`, key).signature) });
}

// recover --------------------------------------------------------------------------
cases.recover = [];
const N = ethers.N;
for (let i = 0; i < 150; i++) {
  const wallet = new ethers.Wallet(randKey());
  const asBytes = i % 3 === 0;
  const message = asBytes ? `0x${randHex(randInt(3) ? 32 : 2)}` : pick([...texts.filter((t) => !t.includes("\ud83d")), "0xc0de"]);
  const sig = ethers.Signature.from(
    wallet.signingKey.sign(ethers.hashMessage(asBytes ? ethers.getBytes(message) : message))
  );
  const r = sig.r.slice(2);
  const s = sig.s.slice(2);
  const v = sig.v; // 27 or 28
  const flipped = (N - BigInt(sig.s)).toString(16).padStart(64, "0");
  const vh = (x) => x.toString(16).padStart(2, "0");
  const variants = [
    `0x${r}${s}${vh(v)}`,
    `0x${r}${s}${vh(v - 27)}`,
    `0x${r}${s}${vh(v + 2)}`,
    `0x${r}${s}${vh(v - 27 + 37)}`,
    `0x${r}${s}${vh(randInt(256))}`,
    `0x${r}${flipped}${vh(v === 27 ? 28 : 27)}`,
    `zz${r}${s}${vh(v)}`,
    `0x${r}${s}`,
    `0x${r}${s}${vh(v)}00`,
    `0x${r.toUpperCase()}${s}${vh(v)}`,
  ];
  for (const signature of variants) {
    cases.recover.push({ message, signature, ...run(() => accounts.recover(message, signature)) });
  }
}
for (const signature of ["0xdeadbeef", "", "0x", "not a signature", `0x${"00".repeat(65)}`, `0x${"ff".repeat(65)}`]) {
  cases.recover.push({ message: "abc", signature, ...run(() => accounts.recover("abc", signature)) });
}

// privateKeyToAccount ------------------------------------------------------------------
cases.privateKeyToAccount = [];
for (let i = 0; i < 20; i++) {
  const k = randKey();
  for (const key of [k, k.slice(2), `0x${k.slice(2).toUpperCase()}`]) {
    cases.privateKeyToAccount.push({ key, ...run(() => {
      const acct = accounts.privateKeyToAccount(key);
      return { address: acct.address, privateKey: acct.privateKey };
    }) });
  }
}
for (const key of ["0x1234", `0x0x${randHex(32)}`, `${randHex(31)}`]) {
  cases.privateKeyToAccount.push({ key, ...run(() => accounts.privateKeyToAccount(key).address) });
}

// contracts: address formatting, ABI encoding and decoding ------------------------------
const used = {
  Off: ["ownerOf", "getMessageHash", "getToken", "tokenURI", "forSale"],
  Lifeforms2: ["getSeed", "getLifeform", "gravediggerCleanup", "tokenURI", "gravedigger"],
  Wildcards: ["getMessageHash"],
  MirrorPiece: ["mintcodes", "mint"],
  Memoryforms: ["getMessageHash", "tokenURI"],
  Charon: ["getMessageHash"],
};
function argFor(type) {
  if (type === "address") return pick(addressVariants(addr()).slice(0, 7));
  if (type === "uint256") return pick([randInt(1e6), String(randInt(1e6)), 1700000000 + randInt(1e5), 0, `0x${randHex(2)}`]);
  if (type === "string") {
    return pick([
      `data:application/json;base64,${Buffer.from(randHex(randInt(200))).toString("base64")}`,
      ...texts.filter((t) => !t.includes("\ud83d")),
    ]);
  }
  if (type === "bytes32") return pick([`0x${randHex(32)}`, ethers.solidityPackedKeccak256(["string"], [pick(texts.slice(0, 4))]), `0x${randHex(4)}`]);
  throw new Error(`no generator for ${type}`);
}
function outputFor(type) {
  if (type === "address") return addr();
  if (type === "uint256") return BigInt(`0x${randHex(randInt(32) + 1)}`);
  if (type === "string") return pick(["", ...texts.filter((t) => !t.includes("\ud83d")), `ipfs://${randHex(20)}`]);
  if (type === "bytes32") return pick([`0x${randHex(32)}`, `0x${"00".repeat(32)}`]);
  if (type === "bool") return rand() < 0.5;
  throw new Error(`no output generator for ${type}`);
}

cases.contracts = [];
const coder = ethers.AbiCoder.defaultAbiCoder();
for (const [file, names] of Object.entries(used)) {
  const { abi } = require(path.join(ABIS, `${file}.json`));
  const addresses = [...addressVariants(addr()).slice(0, 7), undefined, "0x123"];
  for (const address of addresses) {
    cases.contracts.push({
      kind: "address",
      file,
      address: enc(address),
      ...run(() => new web3.eth.Contract(abi, address).options.address),
    });
  }
  const contract = new web3.eth.Contract(abi, addr());
  for (const name of names) {
    const fn = abi.find((e) => e.type === "function" && e.name === name);
    for (let i = 0; i < 25; i++) {
      const args = fn.inputs.map((p) => argFor(p.type));
      cases.contracts.push({
        kind: "encode",
        file,
        name,
        args: args.map(enc),
        ...run(() => contract.methods[name](...args).encodeABI()),
      });
    }
    cases.contracts.push({ kind: "encode", file, name, args: [], ...run(() => contract.methods[name]().encodeABI()) });
    const types = fn.outputs.map((o) => o.type);
    const returns = [null, "", "0x", "0x00"];
    for (let i = 0; i < 15; i++) returns.push(coder.encode(types, types.map(outputFor)));
    for (const ret of returns) {
      cases.contracts.push({
        kind: "decode",
        file,
        name,
        returnValue: enc(ret),
        ...run(() => contract._decodeMethodReturn(fn.outputs, ret)),
      });
    }
  }
}

const out = path.join(__dirname, "../fixtures/web3-parity.json");
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, `${JSON.stringify({ web3: require("web3/package.json").version, cases }, null, 1)}\n`);
const count = Object.values(cases).reduce((n, c) => n + c.length, 0);
console.log(`recorded ${count} cases to ${path.relative(process.cwd(), out)}`);
