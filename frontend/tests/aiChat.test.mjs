import test from "node:test";
import assert from "node:assert/strict";
import { unzipSync, strFromU8 } from "fflate";
import { contextFor, makeFile, replyParts } from "../src/lib/aiChat.js";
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

test("HTML file contains the page alone, from old answers and explicit HTML output", async () => {
  const page = '<!DOCTYPE html>\n<html><body><h1>这是一个大标题</h1></body></html>';
  const fence = "\x60\x60\x60";
  for (const reply of [page, ["说明",fence+"html",page,fence,"保存为 index.html"].join("\n"), "示例\n"+page+"\n说明"]) {
    const file = makeFile({text:"标题",reply},"html");
    assert.equal(file.name,"index.html");
    assert.equal(await file.text(),page);
    assert.match(file.type,/^text\/html/);
  }
  assert.match(contextFor([], {text:"做网页",format:"html"})[0].content,/HTML/);
  assert.throws(()=>makeFile({reply:"普通文字"},"html"));
});

test("each code block keeps indentation and internal shorter fences", () => {
  const f = "\x60\x60\x60";
  const reply = ["intro",f+"\x60md","  first",f,"second",f+"\x60","~~~python","    print(1)","~~~"].join("\r\n");
  assert.deepEqual(replyParts(reply).filter(p=>p.code).map(p=>p.text),["  first\n"+f+"\nsecond","    print(1)"]);
});
