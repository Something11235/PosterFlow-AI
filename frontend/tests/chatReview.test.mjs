import test from "node:test";
import assert from "node:assert/strict";
import { prepareContext } from "../src/lib/aiChat.js";
import { chatBody, decodeChatSegment } from "../src/lib/chatContinuation.js";
import { finishChatTurn, parseChatReview, reviewReference } from "../src/lib/chatReview.js";

const turn = {text:"核对资料并总结", model:"gpt-6.3-astra", effort:"high", reply:"上一次答复",
  files:[{name:"参考.txt",text:"附件原文"}], sources:[{title:"出处",url:"https://example.com/"}],
  reference:"已查到的资料", format:"chat", persistentRound:2, persistentRounds:3};
const revision = text => "[[PF_REVISE]]\n" + text + "\n[[PF_END]]";

test("a review uses the current answer, evidence and attachments, without another search", async () => {
  const images = ["data:image/png;base64,AA"];
  const prepared = await prepareContext([], {...turn,images});
  const body = await chatBody({...turn, imageCount:1, reference:reviewReference(turn)},prepared,images);
  assert.equal(body.web_search,undefined);
  assert.equal(body.model,turn.model);
  assert.equal(body.reasoning_effort,turn.effort);
  assert.deepEqual(body.images,images);
  for (const value of [turn.text,turn.reply,turn.files[0].text,turn.reference,turn.sources[0].url]) {
    assert.ok(body.messages.at(-1).content.includes(value));
  }
  assert.ok(!prepared.messages.at(-1).content.includes("[[PF_"));
});

test("goal met, malformed, truncated and unchanged reviews end with the previous version", () => {
  for (const value of ["[[PF_OK]]", "别的回答", "[[PF_REVISE]]\n半段",revision(""),revision(turn.reply),
    revision("~~~python\nprint(1)"), revision("[[PF_OK]]")]) {
    const result = parseChatReview(turn,value);
    assert.equal(result.done,true);
    assert.equal(result.reply,turn.reply);
  }
  assert.equal(parseChatReview(turn,"[[PF_OK]]").note,"已完成复核");
});

test("a complete revision replaces the previous answer and is the only answer sent as history", async () => {
  const first = "[[PF_REVISE]]\n修改";
  const segment = decodeChatSegment({...turn,charge:0.1,incomplete:first,prefixLength:first.length},
    {reply:"完整\n[[PF_END]]",billing:{status:"settled",charged_credits:"0.2"}});
  const review = parseChatReview(turn,segment.reply);
  assert.equal(review.done,false);
  assert.equal(review.reply,"修改完整");
  const finished = finishChatTurn({...turn,pending:true,incomplete:first,reviewPrefix:first,charge:segment.charge},
    review.reply,review.note);
  assert.equal(finished.charge,0.3);
  assert.equal(finished.pending,false);
  assert.equal(finished.reviewPrefix,undefined);
  assert.equal(finished.reference,undefined);
  assert.deepEqual(finished.sources,turn.sources);
  const {messages} = await prepareContext([finished],{text:"下一句",model:turn.model});
  assert.equal(messages[1].content,review.reply);
  assert.ok(!JSON.stringify(messages).includes("[[PF_"));
});

test("reviews can mark a complete edit final and cannot revert to earlier copies", () => {
  const final = "[[PF_REVISE]]\n最终答复\n[[PF_DONE]]";
  assert.equal(parseChatReview(turn,final).done,true);
  assert.equal(parseChatReview(turn,final).reply,"最终答复");
  const repeated = parseChatReview(turn,final,value=>value==="最终答复");
  assert.equal(repeated.done,true);
  assert.equal(repeated.reply,turn.reply);
  assert.equal(parseChatReview(turn,revision(final)).reply,turn.reply);
  assert.equal(parseChatReview({...turn,format:"html"},final).reply,turn.reply);
});

test("missing or broken files cannot displace a previous downloadable answer", () => {
  const file = text => "<<<file:test.html>>>\n<html>"+text+"</html>\n<<<endfile>>>";
  const original = {...turn,format:"html",reply:file("原网页")};
  for (const body of ["已修复",file("丢失").replace("</html>","")]) {
    assert.equal(parseChatReview(original,revision(body)).reply,original.reply);
  }
  assert.equal(parseChatReview(original,revision(file("完成"))).reply,file("完成"));
});
