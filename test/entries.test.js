// Safety net for the tracking entries API and the Oura integration.
//
// Two API instances run:
//   - "tracking": TRACKING_ORIGIN and Oura credentials set (redirect flows),
//   - "bare": neither set (HTML responses, unconfigured Oura).
// Outbound Oura calls go to a fake Oura server in this process; every request
// the app makes to it is recorded alongside the response.

const { test, before, after } = require("node:test");
const http = require("http");
const path = require("path");

const { childEnv, FROZEN_NOW } = require("./helpers/env");
const { startFakeNode } = require("./helpers/fakeRpc");
const { resetDatabase, resetRedis, query } = require("./helpers/state");
const { freePort, startChild, request, json } = require("./helpers/proc");
const { golden } = require("./helpers/golden");

const G = golden("entries");

const PASSWORD = "test-tracking-password";
const ORIGIN = "https://tracker.example.com";
const AUTH = { "x-auth-token": PASSWORD };

// ---------------------------------------------------------------- fake Oura

const oura = {
  requests: [],
  // Test-controlled behaviour.
  rejectNextReadiness: false, // reply 401 once, to exercise refresh + retry
  readinessStatus: 200,
  refreshFails: false,
};

const READINESS = [
  { day: "2026-01-05", temperature_deviation: -0.25 }, // existing entry
  { day: "2026-01-07", temperature_deviation: 0.4 }, // new entry
  { day: "2026-01-08", temperature_deviation: null }, // skipped
];

function startFakeOura() {
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => {
      body += c;
    });
    req.on("end", () => {
      const url = new URL(req.url, "http://x");
      const form = req.headers["content-type"] === "application/x-www-form-urlencoded"
        ? Object.fromEntries(new URLSearchParams(body))
        : undefined;
      oura.requests.push({
        method: req.method,
        path: url.pathname,
        query: Object.fromEntries(url.searchParams),
        contentType: req.headers["content-type"] || null,
        authorization: req.headers.authorization || null,
        form,
      });
      const send = (status, obj) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(obj));
      };

      if (req.method === "POST" && url.pathname === "/oauth/token") {
        if (form.grant_type === "authorization_code") {
          if (form.code === "good-code") {
            return send(200, { access_token: "access-1", refresh_token: "refresh-1", expires_in: 3600, scope: "daily" });
          }
          return send(400, { error: "invalid_grant" });
        }
        if (form.grant_type === "refresh_token") {
          if (oura.refreshFails) return send(400, { error: "invalid_grant" });
          // No refresh_token in the reply: the app must keep the old one.
          return send(200, { access_token: "access-2", expires_in: 7200 });
        }
        return send(400, { error: "unsupported_grant_type" });
      }

      if (req.method === "GET" && url.pathname === "/v2/usercollection/daily_readiness") {
        if (oura.rejectNextReadiness) {
          oura.rejectNextReadiness = false;
          return send(401, { detail: "expired" });
        }
        if (oura.readinessStatus !== 200) {
          return send(oura.readinessStatus, { detail: "upstream trouble" });
        }
        return send(200, { data: READINESS, next_token: null });
      }

      return send(404, { detail: "not found" });
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve({ url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) });
    });
  });
}

// ---------------------------------------------------------------- setup

let fakeOura;
let polygon;
let ethereum;
const apis = {};

async function startApi(name, extra) {
  const port = await freePort();
  const child = startChild({
    entry: "index.js",
    preload: [
      path.join(__dirname, "helpers", "freezeTime.js"),
      path.join(__dirname, "helpers", "redirectOura.js"),
    ],
    env: childEnv({
      port,
      polygonUrl: polygon.url,
      ethereumUrl: ethereum.url,
      extra: {
        TEST_FROZEN_NOW: String(FROZEN_NOW),
        TEST_OURA_URL: fakeOura.url,
        TRACKING_PASSWORD: PASSWORD,
        ...extra,
      },
    }),
    ready: ["Server up on", "Database connection has been established"],
  });
  await child.started;
  apis[name] = { port, child };
}

before(async () => {
  await resetDatabase();
  await resetRedis();
  fakeOura = await startFakeOura();
  polygon = await startFakeNode("polygon", 137);
  ethereum = await startFakeNode("ethereum", 1);
  await startApi("tracking", {
    TRACKING_ORIGIN: `${ORIGIN}/`,
    TRACKING_OURA_CLIENT_ID: "test-client-id",
    TRACKING_OURA_CLIENT_SECRET: "test-client-secret",
    TRACKING_OURA_REDIRECT_URI: "https://api.example.com/api/entries/oura/callback",
  });
  await startApi("bare", {});
});

after(async () => {
  G.save();
  await Promise.all(Object.values(apis).map((a) => a.child.stop()));
  if (fakeOura) await fakeOura.close();
  if (polygon) await polygon.close();
  if (ethereum) await ethereum.close();
});

async function run(name, api, req, mask = (r) => r) {
  const o0 = oura.requests.length;
  const res = await request(apis[api].port, req);
  G.check(name, mask({ response: res, ouraRequests: oura.requests.slice(o0) }));
  return res;
}

const tokens = () =>
  query('SELECT id, "accessToken", "refreshToken", "expiresAt", scope FROM "ouraTokens" ORDER BY id');

// ---------------------------------------------------------------- cases

test("auth guard", async () => {
  await run("list without token", "tracking", { path: "/api/entries" });
  await run("list with wrong token", "tracking", { path: "/api/entries", headers: { "x-auth-token": "nope" } });
  await run("export without token", "tracking", { path: "/api/entries/export.csv" });
  await run("CORS preflight from tracking origin", "tracking", {
    method: "OPTIONS",
    path: "/api/entries",
    headers: {
      origin: ORIGIN,
      "access-control-request-method": "PUT",
      "access-control-request-headers": "Content-Type, X-Auth-Token",
    },
  });
  await run("GET with tracking origin", "tracking", { path: "/api", headers: { origin: ORIGIN } });
  await run("GET with tracking-origin lookalike", "tracking", { path: "/api", headers: { origin: "https://eviltracker.example.com.attacker.example" } });
});

test("entries", async () => {
  await run("list all", "tracking", { path: "/api/entries", headers: AUTH });
  await run("list from/to", "tracking", { path: "/api/entries?from=2026-01-01&to=2026-01-04", headers: AUTH });
  await run("list invalid date", "tracking", { path: "/api/entries?from=yesterday", headers: AUTH });
  await run("upsert new entry", "tracking", json("PUT", "/api/entries", {
    date: "2026-01-10", energy: 8, mood: 7, cognition: 9, libido: 5, sleep: 6,
    note: "synthetic", cycleDay: 10, isPeriodStart: false, lhResult: "high",
    loggedAt: "2026-01-10T07:00:00Z",
  }, AUTH));
  await run("upsert existing entry", "tracking", json("PUT", "/api/entries", { date: "2026-01-05", energy: 2, note: null }, AUTH));
  await run("upsert new period start", "tracking", json("PUT", "/api/entries", { date: "2026-01-12", isPeriodStart: true }, AUTH));
  await run("upsert rejects temperatureDeviation (not in schema)", "tracking", json("PUT", "/api/entries", { date: "2026-01-13", temperatureDeviation: 9 }, AUTH));
  await run("upsert score out of range", "tracking", json("PUT", "/api/entries", { date: "2026-01-14", energy: 11 }, AUTH));
  await run("upsert bad lhResult", "tracking", json("PUT", "/api/entries", { date: "2026-01-14", lhResult: "maybe" }, AUTH));
  await run("upsert missing date", "tracking", json("PUT", "/api/entries", { energy: 3 }, AUTH));
  await run("list after upserts", "tracking", { path: "/api/entries", headers: AUTH });
  await run("export csv", "tracking", { path: "/api/entries/export.csv", headers: AUTH });
});

test("oura before connecting", async () => {
  await run("status not connected", "tracking", { path: "/api/entries/oura/status", headers: AUTH });
  await run("sync not connected", "tracking", { method: "POST", path: "/api/entries/sync/oura", headers: AUTH });
  await run("authorize-url unconfigured", "bare", { path: "/api/entries/oura/authorize-url", headers: AUTH });
});

test("oura connect flow", async () => {
  // The state nonce is random: use it, but mask it in the golden file.
  const res = await request(apis.tracking.port, { path: "/api/entries/oura/authorize-url", headers: AUTH });
  const url = new URL(res.body.data.url);
  const state = url.searchParams.get("state");
  const masked = JSON.parse(JSON.stringify(res).split(state).join("<STATE>"));
  if (masked.headers.etag) masked.headers.etag = "<MASKED>";
  G.check("authorize-url", { response: masked, stateLooksRandom: /^[0-9a-f]{32}$/.test(state) });

  const maskState = (r) => JSON.parse(JSON.stringify(r).split(state).join("<STATE>"));
  await run("callback bad code", "tracking", { path: `/api/entries/oura/callback?code=bad-code&state=${state}` }, maskState);
  // The failed exchange already consumed the state, so get a fresh one.
  const res2 = await request(apis.tracking.port, { path: "/api/entries/oura/authorize-url", headers: AUTH });
  const state2 = new URL(res2.body.data.url).searchParams.get("state");
  const maskState2 = (r) => JSON.parse(JSON.stringify(r).split(state2).join("<STATE>"));
  await run("callback good code", "tracking", { path: `/api/entries/oura/callback?code=good-code&state=${state2}` }, maskState2);
  G.check("tokens after connect", await tokens());
  await run("callback replayed state", "tracking", { path: `/api/entries/oura/callback?code=good-code&state=${state2}` }, maskState2);
  await run("callback unknown state", "tracking", { path: "/api/entries/oura/callback?code=good-code&state=deadbeef" });
  await run("callback provider error", "tracking", { path: "/api/entries/oura/callback?error=access_denied" });
  await run("callback missing params", "tracking", { path: "/api/entries/oura/callback" });
  await run("status connected", "tracking", { path: "/api/entries/oura/status", headers: AUTH });
});

test("oura callback without TRACKING_ORIGIN (HTML responses)", async () => {
  await run("bare callback provider error", "bare", { path: "/api/entries/oura/callback?error=access_denied" });
  // The error text is put into the HTML unescaped.
  await run("bare callback error with markup", "bare", { path: "/api/entries/oura/callback?error=%3Cb%3Ehi%3C%2Fb%3E" });
  await run("bare callback missing params", "bare", { path: "/api/entries/oura/callback" });
});

test("oura sync", async () => {
  await run("sync explicit range", "tracking", { method: "POST", path: "/api/entries/sync/oura?from=2026-01-01&to=2026-01-09", headers: AUTH });
  await run("sync default range", "tracking", { method: "POST", path: "/api/entries/sync/oura", headers: AUTH });
  await run("sync invalid range", "tracking", { method: "POST", path: "/api/entries/sync/oura?from=nope", headers: AUTH });

  oura.rejectNextReadiness = true;
  await run("sync token rejected, refreshed, retried", "tracking", { method: "POST", path: "/api/entries/sync/oura?from=2026-01-01&to=2026-01-09", headers: AUTH });
  G.check("tokens after refresh", await tokens());

  oura.readinessStatus = 500;
  await run("sync upstream error", "tracking", { method: "POST", path: "/api/entries/sync/oura?from=2026-01-01&to=2026-01-09", headers: AUTH });
  oura.readinessStatus = 200;

  oura.rejectNextReadiness = true;
  oura.refreshFails = true;
  await run("sync refresh revoked", "tracking", { method: "POST", path: "/api/entries/sync/oura?from=2026-01-01&to=2026-01-09", headers: AUTH });
  oura.refreshFails = false;

  await run("list after sync", "tracking", { path: "/api/entries", headers: AUTH });
});

test("entries table after all requests", async () => {
  G.check("entries", await query("SELECT * FROM entries ORDER BY id"));
});
