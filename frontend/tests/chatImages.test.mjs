import test from "node:test";
import {countTokens} from "../src/lib/contextTokens.js";
import assert from "node:assert/strict";
import { strFromU8, unzipSync } from "fflate";
import { chatBudget, chatAcceptsImages, chatRequest, chatTextBudget, contentFor, historyArchive, historyReserve, prepareContext } from "../src/lib/aiChat.js";
import { encodeChatImage, isChatImage, maxChatImages, pastedChatImages } from "../src/lib/chatImages.js";

const picture = "data:image/jpeg;base64,aW1hZ2U=";
const images = Array(maxChatImages).fill(picture);

test("clipboard preserves plain text and accepts file or DataTransferItem screenshots once", async () => {
  const png = {name:"shot.png", type:"image/png"};
  const text = {name:"readme.txt", type:"text/plain"};
  const items = [{kind:"string", type:"text/plain"}, {kind:"file", type:"image/png", getAsFile:()=>png}];
  assert.deepEqual(pastedChatImages({files:[text]}),[]);
  assert.deepEqual(pastedChatImages({files:[text,png],items}),[png]);
  assert.deepEqual(pastedChatImages({files:[],items}),[png]);
  assert.deepEqual(pastedChatImages(null),[]);
  assert.equal(isChatImage({name:"a.JPEG",type:""}),true);
  assert.equal(isChatImage({name:"phone.HEIC",type:"application/octet-stream"}),true);
  await assert.rejects(encodeChatImage({type:"image/png",size:101*1024*1024}),/图片超过/);
  await assert.rejects(encodeChatImage({type:"image/svg+xml"}), /格式不受支持/);
});

test("vision is enabled for Astra, Sol and user-provided endpoints", async () => {
  assert.equal(chatAcceptsImages("gpt-6.3-astra",false),true);
  assert.equal(chatAcceptsImages("gpt-6.2-sol",false),true);
  assert.equal(chatAcceptsImages("deepseek-v4.1-flash",false),false);
  assert.equal(chatAcceptsImages("vision-xyz",true),true);
  assert.equal(maxChatImages,4);
  assert.deepEqual((await prepareContext([],{text:"",images:[picture]})).messages,[{role:"user",content:"请分析这张图片"}]);
});

test("image budget leaves room for four images after compression, including UTF-8 files", async () => {
  const history = Array.from({length:24},(_,i)=>({text:"第"+i+"轮",reply:"内容".repeat(2300),images:[picture],imageCount:1}));
  const next = {text:"分析",images,files:[{name:"notes.txt",text:"内容".repeat(260000)}]};
  const result = await prepareContext(history,next);
  assert.equal(chatTextBudget(),chatBudget);
  assert.equal(chatTextBudget(images.length),chatBudget-4*8192);
  assert.ok(result.files[0].partial && result.compressed > 0);
  assert.ok((await countTokens(null,[contentFor({...next,files:result.files})]))[0] <= chatBudget-4*8192-historyReserve);
  assert.ok(result.tokens <= chatBudget-4*8192);
  assert.ok(!JSON.stringify(result).includes('base64'));
  assert.equal(await prepareContext([],{text:" red".repeat(chatBudget-8192+1),images:[picture]}),null);
});

test("custom and platform requests send only this turn's images, query recovery sends no body", async t => {
  const requests = [];
  t.mock.method(globalThis,"fetch",async (url,init)=>{
    requests.push({url,body:init.body && JSON.parse(init.body)});
    return Response.json({status:"succeeded",reply:"ok"});
  });
  const prior = [{text:"分析",reply:"图片已分析",images:[picture]}];
  const user = {text:"继续",images:[picture,picture]};
  const messages = (await prepareContext(prior,user)).messages;
  await chatRequest({},"1",{messages,images:user.images});
  await chatRequest({},"2",{messages,images:user.images},undefined,{apiKey:"sk-demo",endpoint:"https://api.example.com/v1",model:"vision"});
  await chatRequest({},"3",{messages});
  await chatRequest({},"3",null);
  assert.equal(requests[0].url,"/api/chat/messages");
  assert.equal(requests[1].url,"/api/chat/custom");
  for (const req of requests.slice(0,2)) {
    assert.deepEqual(req.body.images,user.images);
    assert.ok(!JSON.stringify(req.body.messages).includes("base64"));
  }
  assert.equal(requests[2].body.images,undefined);
  assert.equal(requests[3].body,null);
});

test("export keeps the attachment count but omits all screenshot bytes", async () => {
  const file = historyArchive([{turns:[{text:"分析",reply:"好",images,imageCount:4}]}]);
  const archive = unzipSync(new Uint8Array(await file.arrayBuffer()));
  for (const value of Object.values(archive)) assert.doesNotMatch(strFromU8(value),/data:image/);
  assert.equal(JSON.parse(strFromU8(archive["对话记录.json"])).chats[0].turns[0].imageCount,4);
  assert.match(strFromU8(archive[Object.keys(archive).find(key=>key.endsWith(".md"))]),/附图 4 张/);
});
