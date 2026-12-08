// Test environment for the API and worker child processes.
//
// Every variable the app reads is set here, and the children run with a
// clean environment and a cwd that has no .env file, so nothing from a real
// .env (keys, node URLs, database) can leak into a test run.

// Well-known Hardhat development keys. Never use them for anything real.
// The prefix formats deliberately mirror production: some keys are
// configured with "0x", some without, and the code paths differ.
const KEYS = {
  OFF_CONTROLLER:
    "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  WILDCARDS_CONTROLLER:
    "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  MIRROR_CONTROLLER:
    "5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
  MEMORYFORMS_CONTROLLER:
    "7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
  CHARON_CONTROLLER:
    "47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a",
  GRAVEDIGGER_PRIV_KEY:
    "8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba",
};

// Distinct fake contract addresses, so the fake node can tell calls apart.
const CONTRACTS = {
  OFF_CONTRACT: "0x00000000000000000000000000000000000a0001",
  LIFEFORMS_CONTRACT: "0x00000000000000000000000000000000000a0002",
  WILDCARDS_CONTRACT: "0x00000000000000000000000000000000000a0003",
  MIRROR_CONTRACT: "0x00000000000000000000000000000000000a0004",
  MEMORYFORMS_CONTRACT: "0x00000000000000000000000000000000000a0005",
  CHARON_CONTRACT: "0x00000000000000000000000000000000000a0006",
};

const DATABASE_URL =
  process.env.TEST_DATABASE_URL ||
  "postgres://test:test@127.0.0.1:55432/metatest";
const REDIS_URL =
  process.env.TEST_REDIS_URL || "redis://:test@127.0.0.1:56379";

// 2026-01-15T12:00:00Z, used to freeze time in the API process.
const FROZEN_NOW = Date.UTC(2026, 0, 15, 12, 0, 0);

function childEnv({ port, polygonUrl, ethereumUrl, extra = {} }) {
  return {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    // Production containers run in UTC; dates rendered with toDateString()
    // etc. depend on it.
    TZ: "UTC",
    NODE_ENV: "production",
    PORT: String(port),
    DATABASE_URL,
    DATABASE_DIALECT: "postgres",
    REDIS_URL,
    REDIS_PASSWORD: "test",
    POLYGON_NODE: polygonUrl,
    ETHEREUM_NODE: ethereumUrl,
    POLYGON_NODE_WS: "ws://127.0.0.1:1",
    ETHEREUM_NODE_WS: "ws://127.0.0.1:1",
    BASE_PATH: "",
    DB_NAME: "unused",
    ...KEYS,
    ...CONTRACTS,
    ...extra,
  };
}

module.exports = {
  KEYS,
  CONTRACTS,
  DATABASE_URL,
  REDIS_URL,
  FROZEN_NOW,
  childEnv,
};
