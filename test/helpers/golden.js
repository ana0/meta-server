// Golden-file assertions. Results are compared with test/golden/<name>.json.
// Run with UPDATE_GOLDEN=1 to (re)record them: only do that on a commit whose
// behaviour is known to be correct, and review the diff.

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const DIR = path.join(__dirname, "..", "golden");

function golden(name) {
  const file = path.join(DIR, `${name}.json`);
  const update = process.env.UPDATE_GOLDEN === "1";
  const existing = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  const recorded = {};

  return {
    check(key, actual) {
      // Round-trip through JSON so the comparison sees exactly what is stored.
      const value = JSON.parse(JSON.stringify(actual));
      recorded[key] = value;
      if (update) return;
      assert.ok(key in existing, `No golden value for "${key}" in ${name}.json; run with UPDATE_GOLDEN=1 to record it`);
      assert.deepStrictEqual(value, existing[key], `Behaviour changed for "${key}"`);
    },
    save() {
      if (!update) return;
      fs.mkdirSync(DIR, { recursive: true });
      fs.writeFileSync(file, `${JSON.stringify(recorded, null, 2)}\n`);
    },
  };
}

module.exports = { golden };
