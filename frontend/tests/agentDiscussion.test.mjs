import test from "node:test";
import assert from "node:assert/strict";
import {DISCUSSION_CONTEXT,discussionBrief} from "../src/lib/agent/discussion.js";
import {shouldSendMessage} from "../src/lib/chatControls.js";
import {chatFiles,prepareContext,contentFor} from "../src/lib/aiChat.js";
import {chatBody} from "../src/lib/chatContinuation.js";
import {fileIntent,isPromptEdit} from "../src/lib/chatFileRequests.js";

const turn={model:"deepseek-v4.1-flash",text:"我想做一款通勤产品，可能做 PPT 和海报。该从哪入手？",context:DISCUSSION_CONTEXT,discussion:true};

test("Agent sends one current instruction, preserves text history and does not request a file",async()=>{
  const prior={...turn,text:"我需要一个通勤产品",reply:"你更关心安静还是防雨？"};
  const prepared=await prepareContext([prior],turn);
  const body=await chatBody(turn,prepared,[]);
  assert.deepEqual(body.messages,[
    {role:"user",content:prior.text},{role:"assistant",content:prior.reply},
    {role:"user",content:DISCUSSION_CONTEXT+"\n\n"+turn.text},
  ]);
  assert.equal(body.model,turn.model);
  for(const key of ["images","web_search","assistant","studio","files"])assert.equal(key in body,false);
  assert.deepEqual(fileIntent(turn),[]);
  assert.deepEqual(chatFiles({...turn,reply:"<<<file:提案.md>>>\n提案\n<<<endfile>>>"}),[]);
  assert.doesNotMatch(contentFor(turn),/交付可下载文件/);
});
test("an explicit download request in Agent uses the ordinary chat file handler",()=>{
  const explicit={...turn,text:"请帮我做一个 PPT 文件"};
  assert.deepEqual(fileIntent(explicit),["pptx"]);
  assert.match(contentFor(explicit),/交付可下载文件/);
  const markdown={...turn,text:"请写一份可下载的 Markdown 文件",reply:"<<<file:提案.md>>>\n提案\n<<<endfile>>>"};
  assert.equal(chatFiles(markdown)[0].source,"提案");
});
test("Agent supports the same prompt rewriting route as normal chat",async()=>{
  const text="帮我优化提示词，怎么把画面描述清楚？";
  assert.ok(isPromptEdit({text}));
  assert.equal((await prepareContext([],{...turn,text})).promptEdit,true);
  assert.equal((await prepareContext([],{model:turn.model,text})).promptEdit,true);
});
test("the last completed brief can be used without silently shortening long replies",()=>{
  assert.equal(discussionBrief("先看【制作要求】旧稿\n**【制作要求】**：\n新版方案"),"新版方案");
  assert.equal(discussionBrief("  没有结构标记的回复  "),"没有结构标记的回复");
  assert.equal(discussionBrief("正文【制作要求】"),"正文【制作要求】");
  assert.equal(discussionBrief("长".repeat(6200)).length,6200);
});
test("keyboard sending ignores composition, held keys and intentional line breaks",()=>{
  assert.ok(shouldSendMessage({key:"Enter"}));
  for(const input of [{key:"Tab"},{repeat:true},{isComposing:true},{keyCode:229},{shiftKey:true}])
    assert.equal(shouldSendMessage({key:"Enter",...input}),false);
});
