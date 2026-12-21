import assert from "node:assert/strict";
import test from "node:test";
import {clipTokens, countTokens, TOKEN_LIMIT} from "../src/lib/contextTokens.js";

const gpt = "gpt-6.3-astra", deepseek = "deepseek-v4.1-flash";

test("plain text, code, punctuation and special-looking text follow each model vocabulary", async () => {
  const texts = [" 我👋👋喜欢吃 apples  [x] ! \n他 安慰我   🌧️", "<|endoftext|>", "\n\n",
    "海上灯塔，潮汐。", "const x = 12.3; // 维护\n", "🙂🚀🎶平安", "   abc  "];
  for (const model of [gpt, "gpt-6.2-sol", "custom-model"]) {
    assert.deepEqual(await countTokens(model, texts), [22,7,1,9,12,7,3]);
  }
  assert.deepEqual(await countTokens(deepseek, texts), [22,7,1,6,12,7,3]);
});

test("prefix and continuation clipping do not break Unicode or exceed the token budget", async () => {
  const text = "小岛 🚀🌅海边，让浪花涌上来。🙂\nend";
  for (const model of [gpt, deepseek]) {
    for (const end of [false, true]) {
      assert.equal(await clipTokens(model, text, 0, end), "");
      assert.equal(await clipTokens(model, text, 200, end), text);
      for (const limit of [2,3,4,5,6,7,8]) {
        const part = await clipTokens(model, text, limit, end);
        assert.ok(part && (end ? text.endsWith(part) : text.startsWith(part)));
        assert.ok(!part.includes("�"));
        assert.ok((await countTokens(model, [part]))[0] <= limit);
      }
    }
  }
});

test("a 250k token text can span a million bytes and still be measured exactly", async () => {
  const text = " cat".repeat(TOKEN_LIMIT);
  assert.deepEqual(await countTokens(gpt, [text]), [250000]);
  assert.equal(await clipTokens(gpt, text, 32768, true), " cat".repeat(32768));
});
