import { test } from "node:test";
import assert from "node:assert/strict";
import { exampleDraft, PROMPT_CHARACTER_LIMIT } from "../src/lib/imageInspiration.js";

test("examples fill empty prompts and preserve existing references and spacing verbatim", () => {
  const idea = "以柔和的晨光逆光拍摄";
  for (const prompt of ["", "\n "]) {
    assert.deepEqual(exampleDraft(prompt, idea), { next: idea, exceeds: false, filled: false });
  }
  const before = "   @图1 保留边缘  \n@图2 的材质";
  const { next } = exampleDraft(before, idea);
  assert.equal(next, before + "\n" + idea);
  assert.equal(exampleDraft(next + " \n", idea).filled, true);
  assert.equal(exampleDraft(next + " 后续补充", idea).filled, false);
});

test("image prompt length counts a non-BMP character once and includes the separator", () => {
  const before = "🌙".repeat(PROMPT_CHARACTER_LIMIT - 2);
  assert.equal(exampleDraft(before, "图").exceeds, false);
  assert.equal(exampleDraft(before, "图案").exceeds, true);
});
