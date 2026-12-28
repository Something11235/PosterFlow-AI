import test from "node:test";
import assert from "node:assert/strict";
import { CREATION_LINKS, CREATION_SECTIONS, SHORTCUTS, restoreNavSections } from "../src/components/studio/studioNavSections.js";

test("the always-visible shortcuts and grouped sections expose every creation destination once on mobile", () => {
  assert.deepEqual(SHORTCUTS.map(item => item.id), ["home", "agent", "canvas"]);
  assert.deepEqual(CREATION_SECTIONS.map(({ number, label, items }) => [number, label, items.map(item => item.id)]), [
    ["01", "多媒体创作", ["image", "video", "music", "audio", "3d", "game"]],
    ["02", "AI 应用", ["chat", "tavern", "ppt"]],
  ]);
  assert.deepEqual(CREATION_LINKS.map(item => item.label), ["创作总览", "Agent", "创作画布", "图像创作", "视频创作", "音乐创作",
    "音频创作", "3D 创作", "游戏创作", "AI 对话", "AI 酒馆", "一键 PPT"]);
  assert.ok(CREATION_LINKS.every(item => item.icon));
});

test("both sections inherit the old workspace preference once and can then fold independently", () => {
  assert.deepEqual(restoreNavSections(null), { primary: false, applications: false, community: false, secondary: false });
  const legacy = { primary: true, community: true, secondary: false };
  assert.deepEqual(restoreNavSections(legacy), { ...legacy, applications: true });
  for (const primary of [true, false]) {
    const saved = { ...legacy, primary, applications: !primary, secondary: true };
    assert.deepEqual(restoreNavSections(saved), saved);
  }
});
