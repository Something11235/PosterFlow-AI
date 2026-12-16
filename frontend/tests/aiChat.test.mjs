import test from "node:test";
import assert from "node:assert/strict";
import { unzipSync, strFromU8 } from "fflate";
import { contextFor, makeFile } from "../src/lib/aiChat.js";
import { ASSIST_MODEL_NAME, canvasTextReceipt } from "../src/lib/creationCanvasText.js";

test("assistant displays primary and actual models separately", () => {
  assert.equal(ASSIST_MODEL_NAME, "GPT-6.3 Astra");
  assert.equal(canvasTextReceipt({model:"gpt-6.3-astra"}), "回复模型 GPT-6.3 Astra");
  assert.match(canvasTextReceipt({model:"gpt-6.2-sol", requested_model:"gpt-6.3-astra"}), /GPT-6.2 Sol（由 GPT-6.3 Astra 自动切换）/);
});
test("only complete pairs and bounded extracted text enter chat", () => {
  const next = {text:"分析",format:"docx",files:[{name:"data.txt",text:"数据"}]};
  const messages = contextFor([{text:"失败"},{text:"问题",reply:"答案"}],next);
  assert.deepEqual(messages.map(m=>m.role),["user","assistant","user"]);
  assert.match(messages.at(-1).content,/Word.*\n+参考资料 "data.txt"\n数据/);
  assert.equal(contextFor(Array(20).fill({text:"问题",reply:"答案"}),next).length,31);
});
test("Word output is a real package with escaped content", async () => {
  const turn={text:"文稿",reply:"# 标题\nA & <B>"};
  const doc = makeFile(turn,"docx");
  const parts = unzipSync(new Uint8Array(await doc.arrayBuffer()));
  assert.match(strFromU8(parts["word/document.xml"]),/A &amp; &lt;B&gt;/);
  assert.ok(parts["_rels/.rels"]);
  assert.equal(await makeFile(turn,"md").text(),turn.reply);
});
