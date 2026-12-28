// Runs Supabase SQL against a disposable in-memory PostgreSQL instance only.
import {readFileSync, readdirSync} from "node:fs";

const root = new URL("../../supabase/", import.meta.url);
const source = path => readFileSync(new URL(path, root), "utf8").replaceAll("\r\n", "\n");
const list = dir => readdirSync(new URL(dir, root)).filter(name => name.endsWith(".sql")).sort();
const migrations = list("migrations/");
const suites = list("tests/");

// These suites assert contracts of the indicated releases. Run them before the next migration.
const history = new Map([
  ["20261022164535", "music_generation.sql"],
  ["20261023150637", "music_prompt_history.sql"],
  ["20261024160106", "merged_music_history.sql"],
  ["20261024162034", "suno_audio_operations.sql"],
]);
const current = suites.filter(name => ![...history.values()].includes(name));
const fixture = name => new URL(name, import.meta.url);
const mockExtensions = /^create extension if not exists (?:pg_cron|http|supabase_vault)\b[^;\n]*;/gim;

async function verify(historical) {
  const {PGlite} = await import("@electric-sql/pglite");
  const {pgcrypto} = await import("@electric-sql/pglite/contrib/pgcrypto");
  const db = new PGlite({extensions: {pgcrypto}});
  const checked = new Set();
  async function execute(path, sql = source(path)) {
    try {
      await db.exec(sql);
    } catch (error) {
      throw new Error(String(path) + " — " + error.message + (error.where ? "\n" + error.where : ""));
    }
  }
  async function test(name) {
    if (checked.has(name)) throw new Error("Repeated historical migration for " + name);
    if (name === "image_reference_delivery_retention.sql") {
      await execute(name, "create table private.mock_http_calls(path_count integer)");
    }
    await execute("tests/" + name);
    checked.add(name);
  }
  try {
    await execute(fixture("fixtures.sql"));
    for (const name of migrations) {
      const version = name.substring(0, 14);
      if (historical && version > [...history.keys()].at(-1)) break;
      if (historical && version === "20261024160106") await execute(fixture("music-before-merge.sql"));
      const path = "migrations/" + name;
      await execute(path, source(path).replace(mockExtensions, ""));
      if (historical && history.has(version)) await test(history.get(version));
    }
    if (!historical) for (const name of current) await test(name);
    const expected = historical ? history.values() : current;
    for (const name of expected) {
      if (!checked.has(name)) throw new Error("No matching migration for " + name);
    }
    return checked.size;
  } finally {
    await db.close();
  }
}

try {
  if (!migrations.length || !current.length) throw new Error("Missing migrations or test suites");
  const active = await verify(false);
  const prior = await verify(true);
  console.log("SQL PASS (in-memory mocks) migrations=%d current=%d historical=%d", migrations.length, active, prior);
} catch (error) {
  console.error("SQL FAIL", error.message);
  if (error.code === "ERR_MODULE_NOT_FOUND") console.error("Run npm ci --prefix scripts/sql-regression --ignore-scripts");
  process.exitCode = 1;
}
