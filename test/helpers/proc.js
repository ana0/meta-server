// Starts the built API or worker (build/*.js, as production runs it) as a
// child process, and a raw HTTP client that records exactly what the server
// sends back.

const { spawn } = require("child_process");
const http = require("http");
const net = require("net");
const path = require("path");
const zlib = require("zlib");

const ROOT = path.resolve(__dirname, "..", "..");

function freePort() {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

// Runs from test/ as cwd: there is no .env there, so dotenv loads nothing.
function startChild({ entry, env, ready, preload = [] }) {
  const args = [...preload.flatMap((p) => ["-r", p]), path.join(ROOT, "build", entry)];
  const child = spawn(process.execPath, args, {
    cwd: path.join(ROOT, "test"),
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  const onData = (d) => {
    output += d;
    if (process.env.TEST_VERBOSE) process.stderr.write(d);
  };
  child.stdout.on("data", onData);
  child.stderr.on("data", onData);

  const started = new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${entry} did not start in time. Output:\n${output}`)),
      30000
    );
    const check = () => {
      if (ready.every((r) => output.includes(r))) {
        clearTimeout(timer);
        child.stdout.off("data", check);
        resolve();
      }
    };
    child.stdout.on("data", check);
    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`${entry} exited with ${code}. Output:\n${output}`));
    });
  });

  return {
    child,
    started,
    output: () => output,
    stop: () =>
      new Promise((resolve) => {
        if (child.exitCode !== null) return resolve();
        child.removeAllListeners("exit");
        child.on("exit", () => resolve());
        child.kill("SIGKILL");
      }),
  };
}

// Headers that legitimately differ between runs.
const VOLATILE_HEADERS = new Set(["date", "connection", "keep-alive"]);

function request(port, { method = "GET", path: p, headers = {}, body }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port, method, path: p, headers },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          let raw = Buffer.concat(chunks);
          const enc = res.headers["content-encoding"];
          if (enc === "gzip") raw = zlib.gunzipSync(raw);
          else if (enc === "deflate") raw = zlib.inflateSync(raw);
          else if (enc === "br") raw = zlib.brotliDecompressSync(raw);
          const text = raw.toString("utf8");
          let parsed = text;
          if ((res.headers["content-type"] || "").includes("application/json")) {
            try {
              parsed = JSON.parse(text);
            } catch (e) {
              parsed = text;
            }
          }
          const kept = {};
          for (const k of Object.keys(res.headers).sort()) {
            if (!VOLATILE_HEADERS.has(k)) kept[k] = res.headers[k];
          }
          // Static files: ETag and Last-Modified come from the file's mtime,
          // which changes on every build. Keep that they are sent, not values.
          if (kept["last-modified"]) {
            kept["last-modified"] = "<MTIME>";
            if (kept.etag) kept.etag = "<MTIME-BASED>";
          }
          resolve({ status: res.statusCode, headers: kept, body: parsed });
        });
      }
    );
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

function json(method, p, data, headers = {}) {
  const body = typeof data === "string" ? data : JSON.stringify(data);
  return {
    method,
    path: p,
    body,
    headers: {
      "content-type": "application/json",
      "content-length": Buffer.byteLength(body),
      ...headers,
    },
  };
}

function multipart(p, parts, headers = {}) {
  const boundary = "----metaservertestboundary";
  const chunks = [];
  for (const part of parts) {
    let head = `--${boundary}\r\nContent-Disposition: form-data; name="${part.name}"`;
    if (part.filename) head += `; filename="${part.filename}"`;
    head += "\r\n";
    if (part.type) head += `Content-Type: ${part.type}\r\n`;
    chunks.push(Buffer.from(`${head}\r\n`), Buffer.from(part.value), Buffer.from("\r\n"));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  const body = Buffer.concat(chunks);
  return {
    method: "POST",
    path: p,
    body,
    headers: {
      "content-type": `multipart/form-data; boundary=${boundary}`,
      "content-length": body.length,
      ...headers,
    },
  };
}

function waitFor(predicate, { timeout = 20000, interval = 100, what = "condition" } = {}) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const tick = async () => {
      try {
        const value = await predicate();
        if (value) return resolve(value);
      } catch (e) {
        // keep polling
      }
      if (Date.now() - start > timeout) return reject(new Error(`Timed out waiting for ${what}`));
      setTimeout(tick, interval);
    };
    tick();
  });
}

module.exports = { ROOT, freePort, startChild, request, json, multipart, waitFor };
