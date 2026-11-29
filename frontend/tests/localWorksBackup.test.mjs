import assert from "node:assert/strict";
import test from "node:test";
import { BlobWriter, TextReader, ZipWriter } from "@zip.js/zip.js/lib/zip-core-native.js";
import { importLocalWorksBackup } from "../src/lib/localWorksBackup.js";

async function archive(works, extra = []) {
  const writer = new ZipWriter(new BlobWriter("application/zip"), { level: 0, useWebWorkers: false });
  for (const [name, text] of extra) await writer.add(name, new TextReader(text));
  await writer.add("manifest.json", new TextReader(JSON.stringify({ format: "posterflow.local-works", version: 1, works })));
  return writer.close();
}

test("backup rejects a missing original, an unlisted file and a truncated ZIP before touching the library", async () => {
  const missing = await archive([{ path: "media/000001.png", metadata: { id: "first", filename: "first.png", size: 8 } }]);
  const unlisted = await archive([], [["other.txt", "extra"]]);
  for (const file of [missing, unlisted, unlisted.slice(0, 35)]) {
    await assert.rejects(importLocalWorksBackup("guest", file), /备份不完整/);
  }
});
