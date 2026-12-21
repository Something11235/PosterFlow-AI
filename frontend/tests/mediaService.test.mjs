import test from "node:test";
import assert from "node:assert/strict";
import { mediaServiceSettings } from "../src/lib/mediaService.js";

const video = { key: "  video-key  ", endpoint: " https://example.org/v1/videos/generations " };

test("video service saves only connection fields and lets the server infer the query URL", () => {
  assert.deepEqual(mediaServiceSettings({ ...video, prompt: "draft" }), {
    mode: "own_key", key: "video-key", endpoint: video.endpoint.trim(), queryTemplate: "", remember: false,
  });
});

test("music service keeps the chosen auth scheme, persistence and query template", () => {
  const music = {
    key: "music-key", endpoint: "https://example.org/v1/music/generations",
    authType: "x-api-key", remember: true, queryTemplate: "https://example.org/v1/tasks/{task_id}",
  };
  assert.deepEqual(mediaServiceSettings(music), { ...music, mode: "own_key" });
});

test("incomplete credentials or incompatible endpoint templates cannot replace a working profile", () => {
  for (const key of ["", "key with spaces"]) assert.throws(() => mediaServiceSettings({ ...video, key }), /API Key/);
  for (const endpoint of ["http://example.org", "https://user@example.org", "https://example.org?api=1", "https://example.org/{id}"]) {
    assert.throws(() => mediaServiceSettings({ ...video, endpoint }), /HTTPS/);
  }
  for (const queryTemplate of ["https://example.org/tasks/", "https://example.org/{task_id}/{task_id}", "https://elsewhere.org/{task_id}", "https://example.org/{task_id}?id=1"]) {
    assert.throws(() => mediaServiceSettings({ ...video, queryTemplate }), /查询/);
  }
});
