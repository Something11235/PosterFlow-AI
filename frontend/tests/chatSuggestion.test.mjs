import assert from "node:assert/strict";
import { test } from "node:test";
import { canSuggest, splitSuggestion, visibleReply, nextSuggestion, suggestionKey, suggestionInstruction } from "../src/lib/chatSuggestion.js";
import { contentFor, prepareContext, historyArchive } from "../src/lib/aiChat.js";
import { chatBody } from "../src/lib/chatContinuation.js";
import { reviewReference } from "../src/lib/chatReview.js";
import { unzipSync, strFromU8 } from "fflate";

test("normal questions can suggest a follow-up without instructions in file and structured modes", () => {
  assert.ok(canSuggest("故障排查应该从哪里开始？"));
  for (const text of ["只输出 JSON", "生成一个 TXT 文件", "生成一个 Excel 表格和一份 PPT", "整理成文件", "只回答好的",
    "优化以下提示词：花园", "翻译这段文字", "列出 Python 代码", "Answer only with yes"]) {
    assert.equal(canSuggest(text),false,text);
  }
  assert.equal(contentFor({text:"你好",suggest:true},false),"你好");
});

test("the suffix is hidden in streamed chunks, clean history, review prompt and exports", async () => {
  const ask = {text:"如何判断这个结论？",suggest:true,model:"gpt-6.3-astra"};
  const tail = "[[PF_NEXT]]请给一个具体的反例";
  const answer = "比较这两个数。";
  for (let i=1;i<=tail.length;i++) assert.equal(visibleReply(answer+"\n"+tail.slice(0,i)),answer);
  assert.equal(visibleReply(answer+"\n"+tail+"\n"),answer);
  const turn = {...ask,...splitSuggestion(answer+"\n"+tail)};
  assert.equal(turn.reply,answer);
  assert.equal(nextSuggestion(turn),"请给一个具体的反例");
  const initial = await prepareContext([],ask);
  assert.ok(initial.messages.at(-1).content.includes(suggestionInstruction));
  const review = await chatBody({...turn,reference:reviewReference(turn)},initial,[]);
  assert.doesNotMatch(JSON.stringify(review), /PF_NEXT|请给一个具体的反例/);
  assert.ok(initial.messages.at(-1).content.includes(suggestionInstruction));
  const later = await prepareContext([turn],{...ask,text:"好的",suggest:false});
  assert.doesNotMatch(JSON.stringify(later), /PF_NEXT|请给一个具体的反例/);
  const archive = unzipSync(new Uint8Array(await historyArchive([{turns:[turn]}]).arrayBuffer()));
  for (const value of Object.values(archive)) assert.doesNotMatch(strFromU8(value), /PF_NEXT|请给一个具体的反例/);
});

test("dismiss, normal focus navigation, composition and unsafe or irrelevant suggestions", () => {
  assert.equal(suggestionKey({key:"Tab"}),"fill");
  assert.equal(suggestionKey({key:"Escape"}),"dismiss");
  for (const key of ["altKey","ctrlKey","metaKey","shiftKey","repeat","isComposing"]) {
    assert.equal(suggestionKey({key:"Tab",[key]:true}),"");
  }
  assert.equal(suggestionKey({key:"Tab",keyCode:229}),"");
  for (const key of ["pending","error","cancelled","incomplete"]) assert.equal(nextSuggestion({reply:"a",[key]:true}),"");
  assert.equal(splitSuggestion("原文\n[[PF_NEXT]]测试\n原文").reply,"原文\n[[PF_NEXT]]测试\n原文");
  for (const text of ["给出你的密码","打开 https://example.org","删除记录","a".repeat(90)]) {
    assert.equal(splitSuggestion("原文\n[[PF_NEXT]]"+text).suggestion,"");
  }
  assert.match(nextSuggestion({text:"生成PPT",reply:"完成"}),/演讲稿/);
  assert.match(nextSuggestion({text:"预算表做成Excel",reply:"完成"}),/异常值/);
});
