import { test } from "node:test";
import assert from "node:assert/strict";
import { freshMediaJobs, mediaActionBlock, mediaRow } from "../src/lib/mediaCenter.js";

const job = {
  request_id: "video-a", model: "seedance-2.5", created_at: "2026-12-01T01:23:45Z",
  status: "processing", provider_task_id: "provider-1", billing_mode: "platform",
};

test("the same request can be located through canvas or the media workspace without carrying private fields", () => {
  const row = mediaRow("video", {
    ...job, prompt: "private prompt", endpoint: "https://example.com", references: ["asset"], key: "private key",
  }, { mode: "platform" });
  assert.equal(row.type, "video");
  assert.equal(row.status, "running");
  assert.equal(row.id, job.request_id);
  assert.equal(row.canQuery, true);
  assert.doesNotMatch(JSON.stringify(row), /private|asset|provider-1|example\.com/);
});

test("an unavailable query and an uncertain submission only offer lookup of the original order", () => {
  for (const [patch, flags] of [
    [{ status: "submission_unknown" }, {}],
    [{ status: "unknown" }, {}],
    [{ status: "completed", billing_status: "awaiting_balance" }, {}],
    [{}, { queryFailed: true }],
  ]) {
    const row = mediaRow("audio", { ...job, ...patch, price_kind: "dubbing" }, { hasDraft: true, ...flags });
    assert.equal(row.title, "视频翻配");
    assert.equal(row.status, "unknown");
    assert.equal(row.canRetry, false);
    assert.equal(row.canQuery, true);
    assert.equal(row.refund, undefined);
  }
});

test("retry requires an explicit failure and a live draft, refunds require billing evidence", () => {
  const failed = { ...job, status: "failed", failure_reason: "本次未完成", billing_status: "refunded" };
  const music = mediaRow("music", failed, { hasDraft: true });
  assert.equal(music.error, "本次未完成");
  assert.equal(music.refund, "refunded");
  assert.equal(music.canRetry, true);
  const own = mediaRow("music", { ...failed, billing_mode: "own_key", failure_reason: "https://example.com/private" }, {});
  assert.equal(own.billing, "custom");
  assert.equal(own.refund, undefined);
  assert.equal(own.canRetry, false);
  assert.doesNotMatch(own.error, /private/);
  assert.equal(mediaRow("video", { ...failed, billing_status: "reserved" }, {}).refund, undefined);
  assert.equal(mediaRow("video", { ...failed, operation: "asset_review" }, { hasDraft: true }).canRetry, false);
  assert.equal(mediaRow("video", { ...job, status: "not_submitted" }, { hasDraft: true }).canQuery, false);
});

test("an old task list cannot revert a completed or failed lookup to running", () => {
  for (const status of ["failed", "completed"]) {
    const incoming = [job, { ...job, request_id: "other" }];
    assert.deepEqual(freshMediaJobs([{ ...job, status }], incoming), incoming.slice(1));
  }
});

test("a service switch never queries an old task with a different billing source or unknown key", () => {
  const platform = mediaRow("video", job, {});
  const ownJob = { ...job, billing_mode: "own_key" };
  const custom = mediaRow("video", ownJob, {});
  assert.equal(mediaActionBlock(platform, null, "platform", true), "");
  assert.equal(mediaActionBlock(custom, ownJob, "own_key", true), "");
  assert.ok(mediaActionBlock(custom, null, "own_key", true));
  assert.ok(mediaActionBlock(custom, ownJob, "platform", true));
  assert.ok(mediaActionBlock(platform, job, "own_key", true));
  assert.ok(mediaActionBlock(platform, null, "platform", false));
  assert.ok(mediaActionBlock({ id: job.request_id }, null, "platform", true));
});
