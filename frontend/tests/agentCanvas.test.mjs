import assert from "node:assert/strict";
import test from "node:test";
import {buildAgentCanvas,appendAgentCanvas,undoAgentCanvas} from "../src/lib/agent/canvasBuild.js";
import {getShotNodes,canvasNodePrompt} from "../src/lib/creationCanvasStoryboard.js";
import {canvasNodeBox,incomingNodes} from "../src/components/creationCanvasLayout.js";
import {canvasGenerationSettings,imageRoles} from "../src/lib/creationCanvasGeneration.js";
import {shareWorkflow,restoreWorkflow} from "../src/lib/canvasWorkflow.js";
import {canvasModelOptions} from "../src/lib/creationCanvasGeneration.js";
import {KLING45} from "../src/lib/kling45.js";
import {SEEDANCE26} from "../src/lib/seedance25.js";
const clips=(p,type)=>p.nodes.filter(n=>n.type===type);
const refs=(p,n)=>incomingNodes(p,n.id).filter(s=>s.type!=="prompt");
const images=["茶杯","茶叶","茶几"].map((name,i)=>({filename:name+".png",assetKind:"image",assetId:"private-"+i}));
const request="帮我在创作画布上搭一个15秒的竖屏海边视频，3个镜头，先是礁石，再拍海浪，最后一只海鸟飞远。用 GPT Image 2.6 Flare 生图，视频用 Seedance 2.6，1080p";

test("a brief creates editable storyboard and graph with exact settings, no dispatch or extra work",()=>{
  const p=buildAgentCanvas({goal:request});
  assert.equal(p.canvasView,"graph");
  assert.equal(p.storyboard.shots.length,3);
  assert.equal(p.nodes.length,12);
  assert.equal(p.edges.length,9);
  assert.ok(!p.nodes.some(n=>n.run));
  const visual=new Set();
  for(const [i,shot] of p.storyboard.shots.entries()){
    const {image,video}=getShotNodes(p,shot);
    assert.equal(image.model,"gpt-image-2.6-flare");
    assert.equal(image.params.size,"portrait_9_16");
    assert.equal(video.params.duration,5);
    assert.equal(video.params.resolution,"1080p");
    assert.equal(video.model,SEEDANCE26);
    assert.deepEqual(refs(p,video),[image]);
    assert.match(canvasNodePrompt(p,video.id),[/礁石/,/海浪/,/海鸟/][i]);
    visual.add(canvasNodePrompt(p,image.id));
  }
  assert.equal(visual.size,3);
  const copy=restoreWorkflow(shareWorkflow(p));
  assert.equal(copy.edges.length,p.edges.length);
  assert.ok(!copy.agentDraft);
});
test("typed and AI-drafted shots retain their scenes, durations, camera and per-shot models",()=>{
  const p=buildAgentCanvas({goal:"茶园短片，总共12秒，第二镜用可灵 4.5。\n第1镜｜5秒｜晨雾升起｜缓慢推进\n第2镜｜7秒｜水珠落下｜微距跟拍"});
  const shots=p.storyboard.shots;
  assert.equal(shots.length,2);
  assert.equal(shots[0].description,"晨雾升起");
  assert.equal(shots[1].camera,"微距跟拍");
  assert.equal(getShotNodes(p,shots[1]).video.model,KLING45);
  assert.equal(getShotNodes(p,shots[0]).video.model,SEEDANCE26);
  assert.deepEqual(clips(p,"video").map(v=>v.params.duration),[5,7]);
  assert.doesNotMatch(canvasNodePrompt(p,shots[0].videoNodeId),/水珠落下/);
  assert.equal(buildAgentCanvas({goal:"做一支两镜短片，每镜六秒，竖版"}).agentDraft.seconds,12);
  assert.equal(buildAgentCanvas({goal:"做一支十二秒的短片，三镜"}).agentDraft.seconds,12);
});
test("ordered production images have exactly the requested purposes, no unused images are generated",()=>{
  for(const [goal,expected,roles] of [
    ["用可灵4.5，图二做首帧，图一做尾帧，5秒茶杯视频",[1,0],["first_frame","last_frame"]],
    ["用 Seedance 2.6 做多图参考视频，顺序为图三、图一、图二",[2,0,1],[undefined,undefined,undefined]],
  ]){
    const p=buildAgentCanvas({goal,assets:images});
    assert.equal(clips(p,"image").length,0);
    const [v]=clips(p,"video"),references=refs(p,v);
    assert.deepEqual(references.map(n=>n.assetId),expected.map(i=>images[i].assetId));
    assert.deepEqual(imageRoles(canvasGenerationSettings({...v,kind:"video"}),references.map(()=>({kind:"image"}))),roles);
    assert.doesNotMatch(JSON.stringify(shareWorkflow(p)),/private-|茶杯\.png/);
  }
});
test("text-only, image references, generated endpoints and continuation each use the correct dependency graph",()=>{
  const text=buildAgentCanvas({goal:"文生视频，雨后，横屏，8秒"});
  assert.deepEqual(text.nodes.map(n=>n.type).sort(),["prompt","video"]);
  const p=buildAgentCanvas({goal:"生成分镜图再做视频，2个镜头，沿用参考图",assets:images.slice(0,1)});
  for(const image of clips(p,"image"))assert.equal(refs(p,image)[0].assetId,"private-0");
  const pair=buildAgentCanvas({goal:"用可灵4.5，自动生成首尾帧做5秒茶园短片"});
  assert.deepEqual(refs(pair,clips(pair,"video")[0]).map(n=>n.type),["image","image"]);
  const chain=buildAgentCanvas({goal:"清晨海边，3个镜头共15秒，上一镜尾帧接下一镜"});
  assert.equal(clips(chain,"frame").length,2);
  assert.equal(clips(chain,"image").length,1);
  const [first,second]=clips(chain,"video");
  const [frame]=refs(chain,second);
  assert.equal(frame.type,"frame");
  assert.equal(refs(chain,frame)[0].id,first.id);
  for(const graph of [chain,pair,p,text]){
    const boxes=graph.nodes.map(canvasNodeBox);
    boxes.forEach((b,i)=>boxes.slice(i+1).forEach(c=>{
      assert.ok(b.x+b.width<=c.x||c.x+c.width<=b.x||b.y+b.height<=c.y||c.y+c.height<=b.y,"overlapping nodes");
    }));
  }
});
test("unsupported scopes, model conflicts and unattainable parameters never become a silent fallback",()=>{
  for(const [goal,pattern] of [
    ["做个3秒视频，指定 Seedance 2.6",/时长|秒/],
    ["视频用可灵4.5，指定720p，10秒",/清晰度|720p/],
    ["0个镜头短片",/镜头/],["两个镜头，第一镜｜5秒｜海边｜俯视",/镜头|镜号/],
    ["用可灵4.5做多图参考视频，顺序为图三、图一、图二",/多图|参考/],
    ["图四作为首帧，图一作为尾帧",/图号/],
    ["做视频，用可灵4.5和Seedance 2.6",/模型/],
    ["给我做一条短片，横版和竖版",/画幅/],
  ])assert.throws(()=>buildAgentCanvas({goal,assets:/图[三四]/.test(goal)?images:[]}),pattern,goal);
  const p=buildAgentCanvas({goal:"做一个视频，最多花50积分",options:{budget:80},context:{authHeaders:{Authorization:"secret"},providerHeaders:{"X-Provider-Api-Key":"secret"}}});
  assert.equal(p.agentDraft.maxUnits,500000);
  assert.doesNotMatch(JSON.stringify(p),/secret/);
});
test("appending preserves a previous graph and undo cannot erase edits or in-flight work",()=>{
  const base={...buildAgentCanvas({goal:"文生视频，黄昏"}),id:"current",revision:4,name:"旧项目",film:{ratio:"16:9",clips:[{id:"old"}]}};
  const copy=structuredClone(base);
  const extra=buildAgentCanvas({goal:"做一支新的10秒视频"});
  const joined=appendAgentCanvas(base,extra);
  assert.deepEqual(base,copy);
  assert.deepEqual(joined.nodes.slice(0,base.nodes.length),base.nodes);
  assert.equal(joined.name,base.name);
  assert.deepEqual(joined.film,base.film);
  assert.deepEqual(undoAgentCanvas(joined),base);
  joined.nodes.at(-1).run={status:"pending",requestId:"one"};
  assert.throws(()=>undoAgentCanvas(joined),/变化|任务/);
});
test("agent shot labels, prompts and project name separate visual direction from service instructions",()=>{
  const goal="帮我搭个画布，做一条 15 秒的竖屏海岸短片，3 镜，先拍潮汐，再拍礁石，最后海鸟飞远。视频用 Seedance 2.6，1080p";
  const p=buildAgentCanvas({goal});
  assert.equal(p.name,"海岸短片 · Agent");
  assert.equal(p.storyboard.script,goal);
  assert.deepEqual(p.storyboard.shots.map(s=>s.description),["潮汐","礁石","海鸟飞远"]);
  assert.deepEqual(p.storyboard.shots.map(s=>s.title),["01 · 潮汐","02 · 礁石","03 · 海鸟飞远"]);
  for(const job of p.nodes.filter(n=>n.type==="image"||n.type==="video"))
    assert.doesNotMatch(canvasNodePrompt(p,job.id),/搭个|视频用|Seedance|1080p/);
  const all=buildAgentCanvas({goal:"晨雾笼罩茶园，做15秒短片，上一镜尾帧接下一镜"});
  assert.equal(clips(all,"video").length,3);
  const pair=buildAgentCanvas({goal:"海边日落，生成首尾帧。第1镜｜5秒｜海鸟掠过水面｜拉近"});
  for(const img of clips(pair,"image"))assert.match(canvasNodePrompt(pair,img.id),/海鸟掠过水面/);
});
test("canvas model and resolution selection respects stage, alternatives, explicit and excluded models",()=>{
  const p=buildAgentCanvas({goal:"做短片，Kling 4.5，生图 4K，视频 1080p"});
  assert.equal(clips(p,"video")[0].model,KLING45);
  assert.equal(clips(p,"video")[0].params.resolution,"1080p");
  assert.equal(clips(p,"image")[0].params.resolution.toLowerCase(),"4k");
  const excluded=buildAgentCanvas({goal:"做一个茶园视频，不要用 Seedance 2.6"});
  assert.notEqual(clips(excluded,"video")[0].model,SEEDANCE26);
  assert.throws(()=>buildAgentCanvas({goal:"做短片，使用可灵"}),/完整名称|版本/);
});
test("natural language shots set the count and keep the subject when the model leads the sentence",()=>{
  for(const request of [
    "帮我在创作画布做一段日出，先拍海面，然后拍早市，最后拍路人",
    "在画布做一段日出，第一镜拍海面，第二镜拍早市，第三镜拍路人",
    "日出。镜头1：海面；镜头2：早市；镜头3：路人",
  ]){
    const p=buildAgentCanvas({goal:request});
    assert.deepEqual(p.storyboard.shots.map(s=>s.description),["海面","早市","路人"]);
  }
  const p=buildAgentCanvas({goal:"用Seedance 2.6做一个15秒的中式国风短片"});
  assert.match(p.name,/中式国风/);
  for(const n of clips(p,"video"))assert.match(canvasNodePrompt(p,n.id),/中式国风/);
  assert.throws(()=>buildAgentCanvas({goal:"帮我搭画布，做3镜茶园宣传片，先拍茶田，最后拍招牌"}),/镜头|数量/);
  const chained=buildAgentCanvas({goal:"清晨流云，15秒，上一镜尾帧接下一镜"});
  assert.equal(clips(chained,"video").length,3);
});
test("each live platform video model can be selected on its own terms without substituting a different model",()=>{
  const options=canvasModelOptions("video",{});
  assert.ok(options.length>0);
  for(const {label,value} of options){
    const goal="视频用 "+label+"，晨光下的竹林，拍一个短片";
    const p=buildAgentCanvas({goal});
    assert.equal(clips(p,"video")[0].model,value);
    if(value==="gemini-omni-1.1-flash"){
      assert.equal(p.agentDraft.seconds,null);
      assert.doesNotMatch(canvasNodePrompt(p,p.agentDraft.videoIds[0]),/5 秒内/);
      assert.throws(()=>buildAgentCanvas({goal:goal+"，5秒"}),/时长/);
    }
  }
});
