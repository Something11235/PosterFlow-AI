import { test } from "node:test";
import assert from "node:assert/strict";
import { textBalanceMessage, textChargeNote, textTransactionName } from "../src/lib/textBilling.js";
import { researchContext, searchFailure } from "../src/lib/webSearch.js";
import { chatDiagnostic } from "../src/lib/adminUsage.js";
import { fetchCanvasText, finishCanvasText } from "../src/lib/creationCanvasText.js";
import { finishPptRequest, getPptChat, newPptProject, requestPpt, setPptChatDraft } from "../src/lib/pptProject.js";
import { finishPptStep, resumePptGeneration, startPptGeneration } from "../src/lib/pptGeneration.js";
import { requestTavernReply } from "../src/lib/tavernClient.js";
import { tavernFailureNotSubmitted, usageAfterTavernFailure } from "../src/lib/tavernUsage.js";

const refunded = { status:"refunded", charged_credits:"0.0000", reserved_credits:"0.2000" };
const settled = { status:"settled", charged_credits:"0.1284", reserved_credits:"0.2000" };
const stream = (...events) => new Response(events.map(event => JSON.stringify(event) + "\n").join(""),
  { headers:{ "Content-Type":"application/x-ndjson" } });

test("text billing distinguishes an empty account, a mid-generation stop and an unknown balance", () => {
  assert.doesNotMatch(textBalanceMessage("INSUFFICIENT_CREDITS"), /已停止/);
  for (const prefix of ["AI_CHAT", "CANVAS_AI", "PPT", "TAVERN"]) {
    assert.match(textBalanceMessage(prefix + "_BALANCE_EXHAUSTED"), /积分不足.*停止/);
    assert.match(textBalanceMessage(prefix + "_BUDGET_UNAVAILABLE"), /暂时无法核对/);
  }
  assert.equal(textBalanceMessage("AI_CHAT_TIMEOUT"), "");
  assert.equal(chatDiagnostic("AI_CHAT_OUTPUT_LIMIT"), "达到单次输出上限");
  assert.match(chatDiagnostic("AI_CHAT_BALANCE_EXHAUSTED"), /积分不足/);
  assert.match(chatDiagnostic("AI_CHAT_BUDGET_UNAVAILABLE"), /暂时无法核对/);
  assert.equal(textChargeNote(refunded), "预留积分已退回");
  assert.equal(textChargeNote(settled, true), "实扣 0.1284 积分");
  assert.equal(textChargeNote(settled), "实扣 0.1 积分");
  assert.equal(textChargeNote({status:"held", reserved_credits:1}), "");
  assert.equal(textChargeNote(undefined), "");
});

test("text transaction labels also cover PPT, canvas and assistant charges without relabelling media", () => {
  for (const [media_type, kind, name] of [
    ["ppt","page","PPT 生成"], ["canvas","storyboard","剧本拆镜"], ["canvas","image-analysis","提示词反推"],
    ["ai_chat","3d_free","3D 创作"], ["ai_chat","game_demo","游戏创作"], ["ai_chat","blender","Blender AI 助手"],
    ["tavern","summary","酒馆剧情摘要"], ["audio","tts",""], ["video","game_demo",""], ["image","prompt",""],
  ]) assert.equal(textTransactionName({media_type, kind}), name);
});

test("a stopped search never submits the next model or promises an unconfirmed refund", async () => {
  let calls = 0;
  const result = { status:"failed", error_code:"AI_CHAT_BALANCE_EXHAUSTED", billing:settled };
  await assert.rejects(researchContext({}, "搜索今日新闻", async () => { calls++; return result; }), error => {
    assert.equal(error.rejected, true);
    assert.match(error.message, /积分不足.*实扣.*未提交给 DeepSeek/);
    assert.doesNotMatch(error.message, /释放|已退/);
    return true;
  });
  assert.equal(calls, 1);
  assert.match(searchFailure({...result,billing:refunded}), /已退回/);
  assert.doesNotMatch(searchFailure({status:"failed"}), /释放|已退/);
  await assert.rejects(researchContext({}, "查询新闻", async () => {
    calls++;
    throw Object.assign(new Error(), {code:"INSUFFICIENT_CREDITS"});
  }), /积分不足/);
  assert.equal(calls, 2);
  await assert.rejects(researchContext({}, "查新闻", async () => ({
    status:"succeeded", balance_exhausted:true, billing:settled, reply:JSON.stringify({text:"片段",sources:[{url:"https://example.org"}]}),
  })), /积分不足.*实扣.*未提交给 DeepSeek/);
});

test("canvas, prompt assistant and image analysis stop on the original failure and keep source content", async t => {
  const code = "CANVAS_AI_BALANCE_EXHAUSTED";
  const fetch = t.mock.method(globalThis, "fetch", async (_, options) => options.method === "POST"
    ? Response.json({code, billing:refunded}, {status:409})
    : Response.json({request_id:"task", status:"failed", error:{code}, billing:refunded}));
  for (const action of ["split", "polish", "image-analysis"]) {
    const task = {id:"task", input:{action, text:"原稿", script:"原稿"}};
    const project = {textRequest:task, nodes:[{text:"原稿"}]};
    for (const submit of [true, false]) {
      const result = await fetchCanvasText({}, task, submit);
      const done = finishCanvasText(project, task, result);
      assert.match(done.textError, /积分不足.*已退回/);
      assert.equal(done.textRequest, null);
      assert.equal(done.nodes, project.nodes);
      assert.equal(done.textProposal, undefined);
    }
  }
  assert.equal(fetch.mock.callCount(), 6);
});

test("PPT stops before the next page and resumes manually on a fresh step, preserving delivered charges", async t => {
  const start = startPptGeneration(newPptProject(), "演示");
  const outline = {title:"演示",slides:[{title:"一"}, {title:"二"}]};
  const planned = finishPptStep(start, start.pending.id, {status:"succeeded",outline,billing:settled});
  const partial = finishPptStep(planned, planned.pending.id, {status:"succeeded",slide:{id:"1",elements:[{id:"a"}]},billing:settled});
  const id = partial.pending.id;
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    stream({type:"progress",text:"草稿"}, {type:"error",code:"PPT_BALANCE_EXHAUSTED", billing:refunded}));
  const result = await requestPpt("page", {}, {request_id:id}, () => {});
  const paused = finishPptStep(partial, id, result);
  assert.equal(paused.generation.status, "paused");
  assert.equal(paused.pending, null);
  assert.equal(paused.deck, partial.deck);
  assert.equal(paused.generation.chargedUnits, 2568);
  assert.match(paused.generation.error, /积分不足/);
  assert.equal(finishPptStep(paused, id, result), paused);
  const resumed = resumePptGeneration(paused);
  assert.notEqual(resumed.pending.id, id);
  assert.equal(resumed.generation.completed, 1);
  assert.equal(fetch.mock.callCount(), 1);
});

test("PPT chat keeps its question when the original request is recovered with a balance stop", () => {
  const pending = {id:"chat",action:"chat",body:{message:"提问"}};
  const project = setPptChatDraft({...newPptProject(),pending}, "initial", "提问");
  const stopped = finishPptRequest(project, pending.id, {status:"failed",error:{code:"PPT_BALANCE_EXHAUSTED"},billing:refunded});
  assert.match(stopped.lastTask.error, /积分不足/);
  assert.equal(stopped.lastTask.billing.status, "refunded");
  assert.equal(getPptChat(stopped).draft, "提问");
  assert.equal(getPptChat(stopped).turns.length, 0);
});

test("tavern retains a known streamed receipt and only restores an uncharged draft", async t => {
  const requestId = crypto.randomUUID();
  let receipt;
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    stream({type:"error",success:false,code:"TAVERN_BALANCE_EXHAUSTED",submission_unknown:false,
      billing:{request_id:requestId,...receipt}}));
  for (receipt of [refunded, settled]) {
    const restore = receipt === refunded;
    await assert.rejects(requestTavernReply({requestId,messages:[{role:"user",content:"你好"}],onDelta:()=>{}}), error => {
      assert.match(error.message, restore ? /积分不足.*已退回/ : /积分不足.*实扣/);
      assert.equal(tavernFailureNotSubmitted(error,true), restore);
      const usage = usageAfterTavernFailure([{id:requestId,outcome:"unknown"}], requestId, error, restore);
      assert.equal(usage[0].billing.charged_credits, receipt.charged_credits);
      assert.equal(usage[0].outcome, restore ? "rejected" : "completed");
      return true;
    });
  }
  assert.equal(fetch.mock.callCount(), 2);
});
