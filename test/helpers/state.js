// Resets Postgres and Redis to a known state before each test file.
// Fixture data is synthetic: no real mintcodes, emails or addresses.

const net = require("net");
const { Client, types } = require("pg");

// Read DATE columns as plain "YYYY-MM-DD" strings so results do not depend on
// the timezone of the machine running the tests.
types.setTypeParser(1082, (v) => v);
const { ethers } = require("ethers");

const { DATABASE_URL, REDIS_URL } = require("./env");

const T = "2025-06-01T00:00:00.000Z";

// Checksummed and lowercase forms are both used on purpose: web3's
// soliditySha3 infers argument types from the value, so the exact string
// stored matters for the generated seeds.
const ADDR = {
  memoryformA: ethers.getAddress("0x00000000000000000000000000000000c0ffee01"),
  memoryformB: "0x00000000000000000000000000000000c0ffee02",
  buyer: ethers.getAddress("0x00000000000000000000000000000000000b0b01"),
  mirror: ethers.getAddress("0x00000000000000000000000000000000000d0d01"),
};

const FIXTURES = {
  lifeforms: [
    { id: 1, tokenId: 1, name: "Lifeform #1", description: "db description 1", image: "db-image-1", alive: true, birth: "1735689600000", archetypes: ["Wanderer"], totalCaretakers: 2, totalTransfers: 3, minTransfers: 1 },
    { id: 2, tokenId: 5, name: "Lifeform #5", description: "Gentle Moss", image: "img-5", alive: true, birth: "1735689600000", death: null, ageAtDeath: null, archetypes: ["Wanderer", "Hoarder"], totalCaretakers: 4, totalTransfers: 6, minTransfers: 2 },
    { id: 3, tokenId: 7, name: "Lifeform #7", description: "Quiet Fern", image: "img-7", alive: true, birth: "1730000000000", death: "1736000000000", ageAtDeath: "6000000000", archetypes: ["Nomad"], totalCaretakers: 1, totalTransfers: 1, minTransfers: 1 },
  ],
  memoryforms: [
    { id: 1, address: ADDR.memoryformA, createdCount: 3, killedCount: 1, killedNotCreatedCount: 0, distributions: 4, uniqueDistributions: 3, carePatterns: ["Creator", "Gentle", "Forgetful"], message: "remember me", approveForExhibition: false },
    { id: 2, address: ADDR.memoryformB, createdCount: 0, killedCount: 2, killedNotCreatedCount: 2, distributions: 1, uniqueDistributions: 1, carePatterns: ["Killer"], message: null, approveForExhibition: false },
  ],
  memoryforms2lifeforms: [
    { id: 1, memoryformId: 1, lifeformId: 2, created: true, shortHold: false, killed: false, nearDeathExperience: true, interactionCount: 5, nearDeathDuration: "3600", shortHoldDuration: "0", shortHoldRepeat: false, nearDeathRepeat: false },
    { id: 2, memoryformId: 1, lifeformId: 3, created: false, shortHold: true, killed: true, nearDeathExperience: false, interactionCount: 2, nearDeathDuration: "0", shortHoldDuration: "60", shortHoldRepeat: true, nearDeathRepeat: false },
    { id: 3, memoryformId: 2, lifeformId: 3, created: false, shortHold: false, killed: true, nearDeathExperience: false, interactionCount: 1, nearDeathDuration: "0", shortHoldDuration: "0", shortHoldRepeat: false, nearDeathRepeat: false },
  ],
  wildcards: [
    { id: 1, tokenId: 3, name: "Wildcard #3", description: "A test card", image: "https://example.test/3.jpg" },
  ],
  mintcodes: [
    { id: 1, tokenId: 3, mintcode: "test-wildcard-code" },
    // Hex-looking code: web3 treats hex strings as raw bytes when recovering.
    { id: 2, tokenId: 8, mintcode: "0xc0de" },
  ],
  mirrors: [
    { id: 1, description: "mirror one", image: "mirror-1.png" },
    { id: 2, description: "mirror two", image: "mirror-2.png" },
  ],
  mirrorcodes: [
    { id: 1, address: ADDR.mirror, mintcode: "mirror-free", email: null },
    { id: 2, address: ADDR.mirror, mintcode: "mirror-used", email: null },
  ],
  burned: [
    { id: 1, email: "burn1@example.test", tokenId: 4, address: ADDR.buyer },
    { id: 2, email: "burn2@example.test", tokenId: 9, address: ADDR.buyer },
  ],
  // Synthetic tracker entries (no real health data).
  entries: [
    { id: 1, date: "2025-12-20", energy: 4, mood: 5, cognition: 6, libido: 3, sleep: 7, note: null, cycleDay: null, isPeriodStart: false, lhResult: null, temperatureDeviation: null, loggedAt: null },
    { id: 2, date: "2026-01-01", energy: 5, mood: 6, cognition: 5, libido: 4, sleep: 8, note: 'synthetic, "quoted"\nsecond line', cycleDay: 1, isPeriodStart: true, lhResult: "low", temperatureDeviation: "0.12", loggedAt: "2026-01-01T08:30:00.000Z" },
    { id: 3, date: "2026-01-05", energy: 7, mood: 7, cognition: 8, libido: 6, sleep: 6, note: "", cycleDay: 5, isPeriodStart: false, lhResult: "peak", temperatureDeviation: "-0.30", loggedAt: null },
  ],
  prospectives: [
    ...Array.from({ length: 5 }, (_, i) => ({
      id: i + 1,
      email: "limit@example.com",
      tokenId: 20 + i,
      address: ADDR.buyer,
      country: "DE",
    })),
    // Never became the owner and is long past the deadline: expires.
    { id: 6, email: "late@example.com", tokenId: 30, address: "0x000000000000000000000000000000000000dEaD", country: "FR" },
  ],
};

const TABLES = [
  "entries",
  "ouraTokens",
  "memoryforms2lifeforms",
  "recordings",
  "lifeforms",
  "memoryforms",
  "wildcards",
  "mintcodes",
  "mirrors",
  "mirrorcodes",
  "burned",
  "buyers",
  "expireds",
  "prospectives",
];

async function resetDatabase() {
  const db = new Client(DATABASE_URL);
  await db.connect();
  try {
    await db.query(
      `TRUNCATE ${TABLES.map((t) => `"${t}"`).join(", ")} RESTART IDENTITY CASCADE`
    );
    for (const [table, rows] of Object.entries(FIXTURES)) {
      for (const row of rows) {
        const full = { createdAt: T, updatedAt: T, ...row };
        const cols = Object.keys(full);
        await db.query(
          `INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(", ")}) VALUES (${cols
            .map((_, i) => `$${i + 1}`)
            .join(", ")})`,
          Object.values(full)
        );
      }
      // Keep serial ids in step with the explicit ids inserted above.
      await db.query(
        `SELECT setval(pg_get_serial_sequence('"${table}"', 'id'), (SELECT MAX(id) FROM "${table}"))`
      );
    }
  } finally {
    await db.end();
  }
}

async function query(sql, params) {
  const db = new Client(DATABASE_URL);
  await db.connect();
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    await db.end();
  }
}

// Minimal RESP client, so the harness does not depend on the app's redis
// library version.
function redisCommand(...commands) {
  const url = new URL(REDIS_URL);
  const encode = (args) =>
    `*${args.length}\r\n${args.map((a) => `$${Buffer.byteLength(String(a))}\r\n${a}\r\n`).join("")}`;
  return new Promise((resolve, reject) => {
    const sock = net.connect(Number(url.port), url.hostname);
    let buf = "";
    const all = url.password ? [["AUTH", decodeURIComponent(url.password)], ...commands] : commands;
    sock.on("connect", () => sock.write(all.map(encode).join("")));
    sock.on("data", (d) => {
      buf += d;
      const lines = buf.split("\r\n").filter(Boolean);
      if (lines.length >= all.length) {
        sock.end();
        const errs = lines.filter((l) => l.startsWith("-"));
        if (errs.length) reject(new Error(errs.join("; ")));
        else resolve(lines);
      }
    });
    sock.on("error", reject);
  });
}

async function resetRedis() {
  await redisCommand(["FLUSHALL"]);
}

module.exports = { ADDR, FIXTURES, resetDatabase, resetRedis, query };
