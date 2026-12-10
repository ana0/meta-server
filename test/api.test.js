// Black-box safety net for the HTTP API.
//
// Every case records the full response (status, headers, body) and the
// contract reads the request caused, and compares them with
// test/golden/api.json. Cases run in order and share state (nonces, rows
// created by earlier cases), exactly as a live server would.

const { test, before, after } = require("node:test");
const fs = require("fs");
const path = require("path");
const { ethers } = require("ethers");

const { childEnv, FROZEN_NOW, KEYS } = require("./helpers/env");
const { startFakeNode } = require("./helpers/fakeRpc");
const { ADDR, resetDatabase, resetRedis, query } = require("./helpers/state");
const { ROOT, freePort, startChild, request, json, multipart } = require("./helpers/proc");
const { golden } = require("./helpers/golden");

const G = golden("api");
const UPLOAD_DIR = path.join(ROOT, "uploads", "recordings");

let api;
let port;
let polygon;
let ethereum;
let uploadsBefore;

// A wallet standing in for an end user.
const user = new ethers.Wallet(`0x${"42".repeat(32)}`);

before(async () => {
  await resetDatabase();
  await resetRedis();
  polygon = await startFakeNode("polygon", 137);
  ethereum = await startFakeNode("ethereum", 1);
  port = await freePort();
  uploadsBefore = new Set(fs.existsSync(UPLOAD_DIR) ? fs.readdirSync(UPLOAD_DIR) : []);
  api = startChild({
    entry: "index.js",
    preload: [path.join(__dirname, "helpers", "freezeTime.js")],
    env: childEnv({
      port,
      polygonUrl: polygon.url,
      ethereumUrl: ethereum.url,
      extra: { TEST_FROZEN_NOW: String(FROZEN_NOW) },
    }),
    ready: ["Server up on", "Database connection has been established"],
  });
  await api.started;
});

after(async () => {
  G.save();
  if (api) await api.stop();
  if (polygon) await polygon.close();
  if (ethereum) await ethereum.close();
  // Remove files the upload cases wrote into the repo's uploads folder.
  if (fs.existsSync(UPLOAD_DIR)) {
    for (const f of fs.readdirSync(UPLOAD_DIR)) {
      if (!uploadsBefore.has(f)) fs.unlinkSync(path.join(UPLOAD_DIR, f));
    }
  }
});

// Which signer and which message encoding a signature verifies against.
// Pins how messages are hashed before signing (raw bytes vs UTF-8 text).
function describeSignature(signature, message) {
  const out = {};
  try {
    out.asBytes = ethers.verifyMessage(ethers.getBytes(message), signature);
  } catch (e) {
    out.asBytes = null;
  }
  try {
    out.asText = ethers.verifyMessage(message, signature);
  } catch (e) {
    out.asText = null;
  }
  return out;
}

const CONTROLLERS = Object.fromEntries(
  Object.entries(KEYS).map(([k, v]) => [
    new ethers.Wallet(v.startsWith("0x") ? v : `0x${v}`).address,
    k,
  ])
);

function annotateAuth(body, calls, results) {
  const auth = body && body.data && body.data.auth;
  if (!auth || calls.length === 0) return undefined;
  const hash = results[results.length - 1];
  const who = describeSignature(auth, hash);
  return {
    asBytes: who.asBytes && (CONTROLLERS[who.asBytes] || who.asBytes),
    asText: who.asText && (CONTROLLERS[who.asText] || who.asText),
  };
}

// Run one request, record the response plus the contract reads it caused.
async function run(name, req) {
  const p0 = polygon.calls.length;
  const e0 = ethereum.calls.length;
  const res = await request(port, req);
  const calls = [...polygon.calls.slice(p0), ...ethereum.calls.slice(e0)];
  const record = { response: res, contractCalls: calls };
  if (res.body && res.body.data && res.body.data.auth) {
    // The message hash the fake node returned for the last getMessageHash.
    const last = calls[calls.length - 1];
    const hash = ethers.keccak256(
      ethers.concat([ethers.toUtf8Bytes("messageHash"), last.data])
    );
    record.authVerifiesAs = annotateAuth(res.body, calls, [hash]);
  }
  G.check(name, record);
  return res;
}

const ORIGIN = (o) => ({ origin: o });

test("root and unknown routes", async () => {
  await run("GET /api", { path: "/api" });
  await run("GET /api (gzip accepted)", { path: "/api", headers: { "accept-encoding": "gzip" } });
  await run("GET /api/does-not-exist", { path: "/api/does-not-exist" });
  await run("GET / (outside /api)", { path: "/" });
  await run("POST /api malformed JSON", json("POST", "/api/buyers", "{not json"));
  await run("PUT /api/buyers via _method override", {
    ...json("POST", "/api/buyers", { email: "x" }),
    headers: {
      "content-type": "application/json",
      "content-length": Buffer.byteLength(JSON.stringify({ email: "x" })),
      "x-http-method-override": "PUT",
    },
  });
});

test("CORS and security headers", async () => {
  const origins = [
    "https://off.supply",
    "https://www.lifeforms.supply",
    "https://gooddeath.lifeforms.supply",
    "http://localhost:3000",
    "https://mirrorpiece.isthisa.com",
    "https://evil.example",
    // Matches the unanchored, unescaped origin regexes today.
    "https://evil-off.supply.attacker.example",
  ];
  for (const o of origins) {
    await run(`GET /api origin ${o}`, { path: "/api", headers: ORIGIN(o) });
  }
  await run("OPTIONS preflight allowed origin", {
    method: "OPTIONS",
    path: "/api/buyers",
    headers: {
      origin: "https://off.supply",
      "access-control-request-method": "PUT",
      "access-control-request-headers": "Content-Type",
    },
  });
  await run("OPTIONS preflight disallowed origin", {
    method: "OPTIONS",
    path: "/api/buyers",
    headers: {
      origin: "https://evil.example",
      "access-control-request-method": "PUT",
    },
  });
});

test("static files", async () => {
  await run("GET static json", { path: "/api/static/1.json" });
  await run("GET static image (headers only)", {
    method: "HEAD",
    path: "/api/static/images/Ace-of-Clubs.jpg",
  });
  await run("GET static missing", { path: "/api/static/nope.json" });
  await run("GET static traversal attempt", { path: "/api/static/..%2f..%2fpackage.json" });
});

test("buyers", async () => {
  const good = { email: "new@example.com", address: ADDR.buyer, tokenId: 12, country: "NL" };
  await run("PUT /api/buyers valid", json("PUT", "/api/buyers", good));
  await run("PUT /api/buyers valid lowercase address", json("PUT", "/api/buyers", { ...good, tokenId: 13, address: ADDR.buyer.toLowerCase() }));
  await run("PUT /api/buyers over purchase limit", json("PUT", "/api/buyers", { ...good, email: "limit@example.com" }));
  await run("PUT /api/buyers bad address", json("PUT", "/api/buyers", { ...good, address: "0x1234" }));
  // Mixed case with a wrong checksum, and all-uppercase (no checksum).
  await run("PUT /api/buyers bad checksum", json("PUT", "/api/buyers", { ...good, address: "0x00000000000000000000000000000000c0FFEE01" }));
  await run("PUT /api/buyers all-uppercase address", json("PUT", "/api/buyers", { ...good, tokenId: 15, address: "0x00000000000000000000000000000000C0FFEE01" }));
  await run("PUT /api/buyers email with .test TLD", json("PUT", "/api/buyers", { ...good, tokenId: 14, email: "new@example.test" }));
  await run("PUT /api/buyers missing fields", json("PUT", "/api/buyers", { email: "nope" }));
  await run("PUT /api/buyers negative tokenId", json("PUT", "/api/buyers", { ...good, tokenId: -1 }));
  await run("PUT /api/buyers extra field", json("PUT", "/api/buyers", { ...good, admin: true }));
});

test("wildcards", async () => {
  await run("GET /api/wildcards/3", { path: "/api/wildcards/3" });
  await run("GET /api/wildcards/99 missing", { path: "/api/wildcards/99" });
  const sig = await user.signMessage("test-wildcard-code");
  await run("PUT /api/wildcards/mintcodes valid", json("PUT", "/api/wildcards/mintcodes", { mintcode: "test-wildcard-code", signature: sig }));
  const hexSig = await user.signMessage(ethers.getBytes("0xc0de"));
  await run("PUT /api/wildcards/mintcodes hex-like code signed as bytes", json("PUT", "/api/wildcards/mintcodes", { mintcode: "0xc0de", signature: hexSig }));
  const hexTextSig = await user.signMessage("0xc0de");
  await run("PUT /api/wildcards/mintcodes hex-like code signed as text", json("PUT", "/api/wildcards/mintcodes", { mintcode: "0xc0de", signature: hexTextSig }));
  await run("PUT /api/wildcards/mintcodes unknown code", json("PUT", "/api/wildcards/mintcodes", { mintcode: "nope", signature: sig }));
  await run("PUT /api/wildcards/mintcodes garbage signature", json("PUT", "/api/wildcards/mintcodes", { mintcode: "test-wildcard-code", signature: "0xdeadbeef" }));
  await run("PUT /api/wildcards/mintcodes missing signature", json("PUT", "/api/wildcards/mintcodes", { mintcode: "test-wildcard-code" }));
});

test("lifeforms", async () => {
  await run("GET /api/lifeforms/count", { path: "/api/lifeforms/count" });
  await run("GET /api/lifeforms/1 (static override)", { path: "/api/lifeforms/1" });
  await run("GET /api/lifeforms/5 from db", { path: "/api/lifeforms/5" });
  await run("GET /api/lifeforms/31 from chain, created", { path: "/api/lifeforms/31" });
  await run("GET /api/lifeforms/31 again, now from db", { path: "/api/lifeforms/31" });
  await run("GET /api/lifeforms/404 not on chain", { path: "/api/lifeforms/404" });
  await run("POST /api/lifeforms/mint new", json("POST", "/api/lifeforms/mint", { tokenId: 32 }));
  await run("POST /api/lifeforms/mint existing", json("POST", "/api/lifeforms/mint", { tokenId: 32 }));
  await run("POST /api/lifeforms/mint not on chain", json("POST", "/api/lifeforms/mint", { tokenId: 404 }));
  await run("POST /api/lifeforms/mint invalid", json("POST", "/api/lifeforms/mint", { tokenId: "abc" }));
  await run("GET /api/lifeforms/count after creates", { path: "/api/lifeforms/count" });
});

test("mirrors", async () => {
  await run("GET /api/mirrors/17", { path: "/api/mirrors/17" });
  await run("PUT /api/mirrors/mintcodes free", json("PUT", "/api/mirrors/mintcodes", { mintcode: "mirror-free", email: "m@example.test" }));
  await run("PUT /api/mirrors/mintcodes used", json("PUT", "/api/mirrors/mintcodes", { mintcode: "mirror-used" }));
  await run("PUT /api/mirrors/mintcodes unknown", json("PUT", "/api/mirrors/mintcodes", { mintcode: "nope" }));
  await run("PUT /api/mirrors/mintcodes invalid", json("PUT", "/api/mirrors/mintcodes", {}));
});

test("memoryforms", async () => {
  const q = (a, extra = "") => ({ path: `/api/memoryforms?address=${a}${extra}` });
  await run("GET memoryform checksummed address", q(ADDR.memoryformA));
  await run("GET memoryform svg", q(ADDR.memoryformA, "&svg=true"));
  await run("GET memoryform svg gzip", { ...q(ADDR.memoryformA, "&svg=true"), headers: { "accept-encoding": "gzip" } });
  await run("GET memoryform svg br accepted", { ...q(ADDR.memoryformA, "&svg=true"), headers: { "accept-encoding": "gzip, deflate, br" } });
  await run("GET memoryform lowercase address", q(ADDR.memoryformB));
  await run("GET memoryform lowercase lookup of checksummed row", q(ADDR.memoryformA.toLowerCase()));
  await run("GET memoryform unknown", q("0x00000000000000000000000000000000c0ffee99"));
  await run("GET memoryform invalid address", q("0xnothex"));
  await run("GET memoryform missing address", { path: "/api/memoryforms" });
  await run("PUT memoryform valid", json("PUT", "/api/memoryforms", { address: ADDR.memoryformA, msg: "for the archive", approve: true }));
  await run("PUT memoryform lowercase row", json("PUT", "/api/memoryforms", { address: ADDR.memoryformB, msg: "x", approve: false }));
  await run("PUT memoryform unknown", json("PUT", "/api/memoryforms", { address: "0x00000000000000000000000000000000c0ffee99", msg: "x", approve: true }));
  await run("PUT memoryform invalid", json("PUT", "/api/memoryforms", { address: ADDR.memoryformA }));
  await run("GET memoryform after message saved", q(ADDR.memoryformA));
  // Non-BMP characters (emoji) go through svg64 into the signed, onchain image; the
  // exact bytes must not change (svg64 2.1.0 encodes these differently from 2.0.0).
  await run("PUT memoryform emoji message", json("PUT", "/api/memoryforms", { address: ADDR.memoryformB, msg: "goodbye 🌱 ❤️ café", approve: true }));
  await run("GET memoryform svg emoji message", { ...q(ADDR.memoryformB, "&svg=true"), headers: { "accept-encoding": "gzip" } });
});

test("gooddeath", async () => {
  await run("GET gooddeath 7", { path: "/api/gooddeath/7" });
  await run("GET gooddeath 7 svg", { path: "/api/gooddeath/7?svg=true" });
  await run("GET gooddeath 5", { path: "/api/gooddeath/5" });
  await run("GET gooddeath missing", { path: "/api/gooddeath/999" });
  await run("GET gooddeath invalid id", { path: "/api/gooddeath/abc" });
  await run("PUT gooddeath with message", json("PUT", "/api/gooddeath", { tokenId: 7, address: ADDR.buyer, msg: "  goodbye friend  " }));
  await run("PUT gooddeath message with punctuation", json("PUT", "/api/gooddeath", { tokenId: 5, address: ADDR.buyer, msg: "farewell!" }));
  await run("PUT gooddeath empty message", json("PUT", "/api/gooddeath", { tokenId: 5, address: ADDR.buyer, msg: "" }));
  await run("PUT gooddeath missing lifeform", json("PUT", "/api/gooddeath", { tokenId: 999, address: ADDR.buyer, msg: "x" }));
  await run("PUT gooddeath invalid", json("PUT", "/api/gooddeath", { tokenId: 7 }));
  await run("PUT gooddeath emoji message", json("PUT", "/api/gooddeath", { tokenId: 5, address: ADDR.buyer, msg: "rest 🌙🕊️ 記憶" }));
});

test("lickworks", async () => {
  for (const id of ["1", "5", "10", "11", "0", "abc"]) {
    await run(`GET /api/lickworks/${id}`, { path: `/api/lickworks/${id}` });
  }
});

test("uploads", async () => {
  await run("GET /api/uploads", { path: "/api/uploads" });
  const normalise = (res) => {
    // Upload file names contain Date.now() and Math.random(); mask them.
    const s = JSON.stringify(res).replace(/\d{14,}\.(mp3|mpga|wav|webm|weba)/g, "<RANDOM>.$1");
    const out = JSON.parse(s);
    // ETag and Content-Length depend on the random name (its length varies).
    if (out.headers && out.headers.etag) out.headers.etag = "<MASKED>";
    if (out.headers && out.status === 201) out.headers["content-length"] = "<MASKED>";
    return out;
  };
  const ok = await request(port, multipart("/api/uploads/recordings", [
    { name: "mintcodeId", value: "1" },
    { name: "file", filename: "a.wav", type: "audio/wav", value: Buffer.from("RIFF....WAVEfmt ") },
  ]));
  G.check("POST /api/uploads/recordings wav", normalise(ok));
  const bad = await request(port, multipart("/api/uploads/recordings", [
    { name: "mintcodeId", value: "1" },
    { name: "file", filename: "a.txt", type: "text/plain", value: Buffer.from("hello") },
  ]));
  G.check("POST /api/uploads/recordings wrong type", normalise(bad));
  const wrongField = await request(port, multipart("/api/uploads/recordings", [
    { name: "other", filename: "a.wav", type: "audio/wav", value: Buffer.from("RIFF") },
  ]));
  G.check("POST /api/uploads/recordings unexpected field", normalise(wrongField));
});

test("database state after all requests", async () => {
  const tables = {
    prospectives: 'SELECT * FROM prospectives ORDER BY id',
    lifeforms: 'SELECT * FROM lifeforms ORDER BY id',
    memoryforms: 'SELECT * FROM memoryforms ORDER BY id',
    mirrorcodes: 'SELECT * FROM mirrorcodes ORDER BY id',
    recordings: 'SELECT * FROM recordings ORDER BY id',
  };
  const state = {};
  for (const [t, sql] of Object.entries(tables)) {
    state[t] = await query(sql);
  }
  const s = JSON.stringify(state).replace(/\d{14,}\.(mp3|mpga|wav|webm|weba)/g, "<RANDOM>.$1");
  G.check("database", JSON.parse(s));
});

test("buyers count", async () => {
  await run("GET /api/buyers/count", { path: "/api/buyers/count" });
});
