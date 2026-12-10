# Safety-net tests

Black-box tests that pin the server's current behaviour, so dependency and
runtime upgrades can be checked for "no behaviour change".

They run the **built** API and worker (`build/index.js`, `build/worker.js`) as
child processes, as production does, against:

- real Postgres and Redis (the versions production runs),
- a fake Ethereum JSON-RPC node (`helpers/fakeRpc.js`) that answers contract
  reads deterministically and records signed transactions,
- a fake Oura API (`entries.test.js`); a test-only preload redirects the
  app's `fetch` calls to `*.ouraring.com` to it,
- a frozen clock and `TZ=UTC` in the children (as in the production
  containers), and well-known development keys.

All data is synthetic, including the tracker entries.

Every response (status, headers, body), contract read, signature, broadcast
transaction and resulting database row is compared with `golden/*.json`.

## Running

Start throwaway databases (once):

```sh
sudo docker run -d --name ms-test-pg -e POSTGRES_USER=test -e POSTGRES_PASSWORD=test \
  -e POSTGRES_DB=metatest -p 127.0.0.1:55432:5432 postgres:12.2-alpine
sudo docker run -d --name ms-test-redis -p 127.0.0.1:56379:6379 redis:6.0.1-alpine --requirepass test
npm run test:db:migrate
```

Then:

```sh
npm test
```

Override the connections with `TEST_DATABASE_URL` / `TEST_REDIS_URL`, and set
`TEST_VERBOSE=1` to see the server's output.

## Golden files

`npm run test:record` rewrites `golden/*.json` from the current code. Only do
that on a commit whose behaviour is known-good, and review the diff: a change
to a golden file is a change in behaviour.

Values that legitimately vary between runs are masked: random upload file
names (and the ETag / Content-Length derived from them) and the mtime-based
ETag / Last-Modified of static files.

## Current behaviour worth knowing

The golden files record behaviour as it is, including some that looks wrong.
These are preserved on purpose, and fixing them is a separate decision:

- `?svg=true` responses set `Content-Length` to the SVG's length in
  characters, not bytes, so a message with non-ASCII text produces a malformed
  response unless it is compressed (the compression middleware drops the
  header; browsers always ask for gzip or br). The emoji case uses gzip.
- Compression is negotiated: since compression 1.8, clients that accept `br`
  get Brotli, others gzip.
- `svg64` is pinned to exactly 2.0.0. Its output is embedded in signed, onchain
  metadata, and 2.1.0 encodes characters outside the BMP (emoji) differently.
  The emoji message cases guard this.
- Validation failures, unknown routes and most errors return `500` with an
  HTML body: `errors()` from celebrate is registered before the routes, and
  `APIError` sets `code`, not `status`.
- The CORS origin regexes are unanchored with an unescaped dot, so e.g.
  `https://evil-off.supply.attacker.example` is allowed.
- Signing: contract message hashes are signed as raw bytes (EIP-191 over the
  32-byte hash). Wildcard mintcodes that look like hex are recovered as bytes.
- The worker sends legacy (type 0) transactions priced from `eth_gasPrice`.
- `PUT /api/entries` answers `200` even when it creates a row (Sequelize
  returns `created = null` on Postgres).
- Without `TRACKING_ORIGIN`, the Oura callback puts the `error` query
  parameter into its HTML response unescaped (the global CSP blocks inline
  scripts, which limits the impact).
