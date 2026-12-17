import test from "node:test";
import assert from "node:assert/strict";
import { unzipSync, strFromU8 } from "fflate";
import { importPptFile } from "../src/lib/pptFiles.js";
import { buildChatFile, chatArchive, chatBudget, chatFiles, chatRequest, chatConnection, historyArchive, contentFor, contextFor, fitAttachments, makeFile,
  prepareContext, replyParts, requestedFiles } from "../src/lib/aiChat.js";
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

test("plain chat requests produce typed files, unique flat names and a ZIP without executing contents", async () => {
  const text = "生成一个 HTML 文件和两个 Python 脚本，打包下载";
  const html = "<html><body>作品</body></html>";
  const py = "def run():\n    print('中文')";
  const reply = ["说明","<<<file:../demo.html>>>",html,"<<<endfile>>>",
    "<<<file:run.py>>>",py,"<<<endfile>>>","<<<file:RUN.py>>>",py,"<<<endfile>>>",
    "<<<file:extra.exe>>>","bad","<<<endfile>>>"].join("\n");
  const items = chatFiles({text,reply});
  assert.deepEqual(items.map(x=>x.name),["demo.html","run.py","RUN-2.py"]);
  const files = await Promise.all(items.map(buildChatFile));
  assert.equal(await files[0].text(),html);
  assert.equal(await files[1].text(),py);
  const zip = await chatArchive(files);
  const contents = unzipSync(new Uint8Array(await zip.arrayBuffer()));
  assert.deepEqual(Object.keys(contents),files.map(f=>f.name));
  assert.equal(strFromU8(contents["run.py"]),py);
  assert.match(contentFor({text}),/<<<file:/);
  assert.deepEqual(requestedFiles({text:"请把这份 PDF 转换成 Word 文档"}),["docx"]);
  assert.deepEqual(requestedFiles({text:"如何生成 py 文件？"}),[]);
  assert.deepEqual(requestedFiles({text:"生成一个网页"}),["html"]);
  assert.deepEqual(requestedFiles({text:"做一个项目，输出为 PDF",format:"py"}),["py"]);
  assert.deepEqual(chatFiles({text:"生成 PDF 文件",reply:"<<<file:document.pdf>>>\n部分"}),[]);
  assert.deepEqual(chatFiles({text:"生成 py 文件",reply:"~~~python\nprint('unfinished')"}),[]);
  assert.equal(chatFiles({text:"生成 py 文件",reply:"说明\n~~~python\n"+py+"\n~~~"})[0].source,py);
});

test("chat attachment extraction exceeds 12k, retains PPT defaults and allocates remaining UTF-8 budget fairly",async()=>{
  const file = new File(["甲".repeat(18000)],"资料.txt");
  assert.equal((await importPptFile(file)).source.text.length,12000);
  assert.equal((await importPptFile(file,"chat",{limit:chatBudget})).source.text.length,18000);
  for (const name of ["example.html","run.py"]) {
    const code = new File(["print(42)"],name);
    assert.equal((await importPptFile(code,"chat")).source.text,"print(42)");
    await assert.rejects(importPptFile(code));
  }
  const short = Array.from({length:100},(_,i)=>({name:i+".txt",text:"保留"+i}));
  const long = {name:"long.md",text:"文字🙂".repeat(60000)};
  const input = {text:"分析资料",files:[long,...short,long]};
  const files = fitAttachments(input);
  assert.deepEqual(files.slice(1,-1),short);
  assert.ok(files[0].partial && files.at(-1).partial);
  assert.ok(Math.abs(files[0].text.length-files.at(-1).text.length)<5);
  assert.ok(!files[0].text.includes("\ufffd"));
  assert.ok(Buffer.byteLength(contentFor({...input,files}))<=chatBudget);
  assert.equal(fitAttachments(input,50),null);
  assert.equal(input.files[0].text.length,240000);
});

test("long conversations keep original turns, early goals, outstanding work and recent pairs",()=>{
  const turns=Array.from({length:26},(_,i)=>({text:"问题"+i,reply:"结果"+i}));
  turns[0]={text:"要求使用海蓝色",reply:"已完成布局。\n待办是调整标题。",files:[{name:"参考.txt",text:"样式要求"}]};
  const original=structuredClone(turns);
  const next={text:"继续处理"};
  const result=prepareContext(turns,next);
  assert.equal(result.compressed,11);
  assert.equal(result.messages.length,31);
  for(const s of ["要求使用海蓝色","待办是调整标题","已完成布局","参考.txt"]) assert.ok(result.summary.includes(s));
  assert.deepEqual(result.messages.slice(-3).map(m=>m.content),["问题25","结果25","继续处理"]);
  assert.deepEqual(turns,original);
  assert.equal(prepareContext(turns.slice(0,2),next).summary,"");
  const big={text:"太长",files:[{name:"旧.txt",text:"字".repeat(68000)}],reply:"确认要求"};
  const first=prepareContext([big],next);
  assert.equal(first.compressed,1);
  const huge=prepareContext([...turns,big],{text:"继续分析",files:[{name:"新.txt",text:"内容".repeat(150000)}]});
  assert.ok(huge.files[0].partial);
  assert.ok(huge.summary.includes("要求使用海蓝色"));
  assert.ok(huge.messages.at(-1).content.includes("继续分析"));
  assert.ok(huge.messages.reduce((n,m)=>n+Buffer.byteLength(m.content)+80,1250)<=240000);
});

test("selected history archive contains only listed threads, preserves attachments, excludes connection settings", async()=>{
  const make = id=>({id,turns:[{text:"../../相同标题",reply:id,apiKey:"DO-NOT-EXPORT",endpoint:"PRIVATE",
    files:[{name:"笔记.txt",text:"原文",apiKey:"DO-NOT-EXPORT"}]}]});
  const rows = [make("a"),make("omit-this"),make("b")];
  for (const selected of [[rows[2]], [rows[0],rows[2]], rows]) {
    const archive = historyArchive(selected);
    const files = unzipSync(new Uint8Array(await archive.arrayBuffer()));
    assert.equal(Object.keys(files).length, selected.length+1);
    const json = strFromU8(files["对话记录.json"]);
    assert.deepEqual(JSON.parse(json).chats.map(c=>c.turns[0].reply),selected.map(t=>t.id));
    for (const [name,data] of Object.entries(files)) {
      assert.doesNotMatch(name,/[\\/]/);
      assert.doesNotMatch(strFromU8(data),/DO-NOT-EXPORT|PRIVATE/);
      assert.match(strFromU8(data),/原文/);
      if (selected.length<3) assert.doesNotMatch(strFromU8(data),/omit-this/);
    }
  }
  assert.throws(()=>historyArchive([]));
});

test("custom endpoint normalization and failed requests do not fall back to paid messages",async t=>{
  const config = {apiKey:"fixture-only",endpoint:"https://relay.example",model:"custom-model"};
  for (const suffix of ["","/","/v1/","/v1/chat/completions/"]) {
    assert.equal(chatConnection({...config,endpoint:config.endpoint+suffix}).endpoint,config.endpoint+"/v1/chat/completions");
  }
  for (const endpoint of ["http://example.com","https://x:y@example.com","https://example.com/?key=x"]) {
    assert.throws(()=>chatConnection({...config,endpoint}));
  }
  const mock=t.mock.method(globalThis,"fetch",async (url,options)=>{
    assert.equal(url,"/api/chat/custom");
    assert.equal(options.headers.get("X-Chat-Api-Key"),config.apiKey);
    assert.equal(JSON.parse(options.body).model,config.model);
    assert.doesNotMatch(options.body,/fixture-only|reasoning_effort/);
    return Response.json({message:"服务拒绝"},{status:502});
  });
  await assert.rejects(chatRequest({},"id",{messages:[],reasoning_effort:"high"},()=>{},config),/服务拒绝/);
  await assert.rejects(chatRequest({},"id",null,()=>{},config));
  assert.equal(mock.mock.callCount(),1);
});

test("prompt editing takes priority over file keywords only in normal chat", () => {
  for (const text of ["帮我优化一下这个生图提示词：生成一个 HTML 网页插画", "请把这个提示词润色一下：给我写一份 Python 脚本", "Improve my prompt: create an HTML file"]) {
    const turn = {text,format:"chat"};
    assert.deepEqual(requestedFiles(turn), []);
    const context = prepareContext([], turn);
    assert.equal(context.promptEdit,true);
    assert.equal(context.messages[0].content,text);
    assert.deepEqual(requestedFiles({...turn,format:"html"}), ["html"]);
  }
  for (const text of ["帮我做一个优化提示词的网页", "优化提示词并生成 HTML 文件", "用 JS 绘制天使", "请优化这段绘图代码"]) {
    assert.equal(prepareContext([], {text}).promptEdit, false);
  }
  const next = prepareContext([{text:"优化提示词",reply:"ok"}], {text:"解释这个文件",files:[{name:"a.txt",text:"优化提示词"}]});
  assert.equal(next.promptEdit,false);
});

test("interrupted drafts never enter future messages or become finished files", async () => {
  const interrupted = {text:"之前的问题",incomplete:"未完成的回答",error:"模型响应超时"};
  assert.deepEqual(contextFor([interrupted],{text:"第二条"}), [{role:"user",content:"第二条"}]);
  const archive = unzipSync(new Uint8Array(await historyArchive([{turns:[interrupted]}]).arrayBuffer()));
  const markdown = Object.keys(archive).find(k=>k.endsWith(".md"));
  assert.match(strFromU8(archive[markdown]),/未完成的回答/);
});
