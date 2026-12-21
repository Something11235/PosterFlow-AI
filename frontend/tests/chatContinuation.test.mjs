import test from "node:test";
import {countTokens} from "../src/lib/contextTokens.js";
import assert from "node:assert/strict";
import { chatFiles, chatRequest, chatTextBudget, prepareContext } from "../src/lib/aiChat.js";
import { appendChatSegment, chatBody, chatTail, confirmChatSegment, decodeChatSegment } from "../src/lib/chatContinuation.js";

test("continuation sends a bounded Unicode-safe tail, including code whitespace", async () => {
  const huge = "💡项目".repeat(15000) + "return\n    ";
  const tail = await chatTail(huge);
  const [size] = await countTokens(null,[tail]);
  assert.ok(size <= 32768 && size >= 32765);
  assert.ok(Buffer.byteLength(tail) > 32768);
  assert.ok(huge.endsWith(tail));
  assert.ok(tail.endsWith("return\n    "));
  assert.equal(await chatTail("a "), "a ");
});

test("original context, attachments, model settings and images persist without another search", async () => {
  const images = ["data:image/png;base64,AA"];
  const turn = {model:"gpt-6.3-astra", effort:"high", search:"answer", imageCount:1,
    text:"请搜索资料并写程序", format:"py", files:[{name:"参考.txt",text:"用户资料"}]};
  const prepared = await prepareContext(Array.from({length:30},(_,i)=>({text:"问题"+i,reply:"回答"+i})), {...turn, images});
  const original = await chatBody(turn, prepared, images);
  const next = await chatBody(turn, prepared, images, undefined, "def main():\n    ");
  assert.equal(original.auto_continue, true);
  assert.equal(original.web_search, "answer");
  assert.equal(original.messages.length, 61);
  assert.deepEqual(next.messages, original.messages);
  assert.match(next.messages.at(-1).content, /用户资料/);
  assert.deepEqual(next.images, images);
  assert.equal(next.model, turn.model);
  assert.equal(next.reasoning_effort, "high");
  assert.ok(!("web_search" in next));
  assert.equal(next.continuation, "def main():\n    ");
  assert.equal(await chatBody(turn, prepared, [], undefined, "a"), null);
});

test("oversized history and documents shrink within the token budget without changing the stored file", async () => {
  const images = Array(4).fill("test");
  const turn = {text:"写一篇文章", format:"md", imageCount:4, files:[{name:"长文.txt",text:"🪐".repeat(135000)}]};
  const prepared = await prepareContext([{text:"旧消息",reply:"旧回答".repeat(6000)}],{...turn, images});
  const continuation = await chatTail("稿件".repeat(60000));
  const next = await chatBody({...turn, files:prepared.files}, prepared, images, undefined, continuation);
  const costs = await countTokens(null,[...next.messages.map(m=>m.content),next.continuation]);
  assert.ok(costs.reduce((sum,n)=>sum+n+8,0) + 128 < chatTextBudget(images.length));
  assert.equal(next.messages.length,1);
  assert.ok(next.messages[0].content.includes("写一篇文章"));
  assert.ok(next.messages[0].content.endsWith("🪐"));
  assert.equal(turn.files[0].text.length, 270000);
});

test("a nearly full draft retains the original user prompt and shortens only the reply suffix", async () => {
  const turn = {text:" red".repeat(240000), model:"gpt-6.3-astra", search:"auto"};
  const prepared = await prepareContext([],turn);
  const response = " blue".repeat(65000)+"  末尾\n   ";
  const body = await chatBody(turn,prepared,[],undefined,response);
  assert.equal(body.messages[0].content,turn.text);
  assert.ok(response.endsWith(body.continuation));
  assert.ok(body.continuation.endsWith("  末尾\n   "));
  const [suffix] = await countTokens(turn.model,[body.continuation]);
  assert.ok(suffix > 9000 && suffix < 10000);
  assert.ok(prepared.tokens + suffix + 128 + 16 <= chatTextBudget());
  assert.equal(body.web_search,undefined);
});

test("Blender and an independent reference lookup keep their input without duplicating it", async () => {
  const turn = {model:"deepseek-v4.1-flash",text:"继续完善",context:"场景摘要", reference:"\n参考内容"};
  const prepared = await prepareContext([], turn);
  const initial = await chatBody(turn, prepared, [], "blender");
  const next = await chatBody(turn, prepared, [], "blender", "前文");
  assert.equal(next.assistant, "blender");
  assert.deepEqual(next.messages, initial.messages);
  assert.equal(next.messages[0].content, "场景摘要\n\n继续完善\n参考内容");
});

test("a recovered response replaces streamed bytes once, preserving citations, file markers and total charge", () => {
  const turn = {search:"answer",text:"写 Python 文件",format:"py"};
  const text = "<<<file:main.py>>>\ndef add(a,b):\n    ";
  const sources = [{url:"https://example.org/docs"}];
  const first = decodeChatSegment(turn, {reply:JSON.stringify({text,sources}), continuation_reason:"length",billing:{charged_credits:"0.1001"}});
  assert.ok(first.interrupted && first.advanced);
  const recovered = decodeChatSegment({...turn, prefixLength:text.length, incomplete:text+"return a",sources:first.sources,charge:first.charge},
    {reply:"return a+b\n<<<endfile>>>",billing:{charged_credits:"0.2002"}});
  assert.equal(recovered.charge, 0.3003);
  assert.deepEqual(recovered.sources,sources);
  assert.ok(!recovered.interrupted && recovered.advanced);
  assert.equal(chatFiles({...turn,reply:recovered.reply})[0].source,"def add(a,b):\n    return a+b");
});

test("remove repeat echoes but keep deliberate indentation, adjacent brackets and data", () => {
  assert.equal(appendChatSegment("abc\n    ", "    code"),"abc\n        code");
  assert.equal(appendChatSegment("if(x) { if(y) {f()}\n", "}\n"),"if(x) { if(y) {f()}\n}\n");
  assert.equal(appendChatSegment("长篇叙述中最后一段", "最后一段继续"), "长篇叙述中最后一段继续");
  assert.equal(appendChatSegment("const a = 1234567890", "1234567890;\n"),"const a = 1234567890;\n");
  assert.equal(appendChatSegment("x".repeat(100000), "x".repeat(32768)+"Z"), "x".repeat(100000)+"Z");
  const turn = {incomplete:"已经输出过的文本",prefixLength:8};
  assert.equal(decodeChatSegment(turn,{reply:"输出过的文本",continuation_reason:"timeout"}).advanced,false);
  assert.equal(decodeChatSegment(turn,{reply:"新内容",continuation_reason:"interrupted"}).interrupted,true);
  assert.equal(decodeChatSegment(turn,{reply:"新内容",balance_exhausted:true}).stopped,true);
});

test("ambiguous network errors use read-only confirmation, never a second POST", async () => {
  const calls = [];
  const options = {active:()=>true,checking:()=>{}};
  const result = await confirmChatSegment(async body => {
    calls.push(body);
    if (body) throw new Error("connection closed");
    return calls.length === 2 ? {status:"processing"} : {status:"succeeded"};
  }, {request:"sample"}, options, [0,0]);
  assert.deepEqual(calls, [{request:"sample"},null,null]);
  assert.equal(result.status, "succeeded");
  for (const [code,custom] of [["INSUFFICIENT_CREDITS",false],["AI_CHAT_BALANCE_EXHAUSTED",false],["CUSTOM",true]]) {
    let count = 0;
    await assert.rejects(confirmChatSegment(async () => {
      count++; throw Object.assign(new Error(code), {code});
    }, {}, {...options,custom},[0]),{code});
    assert.equal(count,1);
  }
  const unknown = await confirmChatSegment(async () => { throw new Error(); }, {}, options,[0]);
  assert.equal(unknown.status,"unknown");
  const existing = await confirmChatSegment(async body => {
    if (body) throw Object.assign(new Error("duplicate"), {rejected:true, code:"AI_CHAT_REQUEST_CONFLICT"});
    return {status:"succeeded",reply:"原消息"};
  }, {}, options, [0]);
  assert.equal(existing.reply, "原消息");
  let sent = 0;
  const unmounted = await confirmChatSegment(async () => {
    sent++; throw new Error("lost");
  }, {}, {...options,active:()=>false}, [0]);
  assert.equal(unmounted.status, "unknown");
  assert.equal(sent, 1);
});

test("custom chat retains its connection, without platform fields or keys in the request body",async t=>{
  const original = globalThis.fetch;
  t.after(()=>{ globalThis.fetch=original; });
  globalThis.fetch = async (url, options) => {
    assert.equal(url,"/api/chat/custom");
    const sent=JSON.parse(options.body);
    assert.equal(sent.auto_continue,true);
    assert.equal(sent.continuation,"一段代码");
    assert.equal(sent.model,"fixture");
    assert.ok(!options.body.includes("fixture-key"));
    assert.ok(!("web_search" in sent));
    return Response.json({status:"succeeded",reply:"完成"});
  };
  await chatRequest({}, "rid", {auto_continue:true,continuation:"一段代码",messages:[]}, null, {
    model:"fixture", apiKey:"fixture-key", endpoint:"https://example.org/v1",
  });
});
