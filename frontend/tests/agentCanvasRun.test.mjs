import assert from "node:assert/strict";
import test from "node:test";
import {buildAgentCanvas} from "../src/lib/agent/canvasBuild.js";
import {reviewCanvasBatch,runCanvasBatch} from "../src/lib/agent/canvasRun.js";
import {saveFrame} from "../src/lib/creationCanvasFrames.js";

function fixture(goal="海边两镜十秒宣传片",assets=[]){
  const p={...buildAgentCanvas({goal,assets}),owner:"local",id:"canvas1"};
  const by=id=>p.nodes.find(n=>n.id===id);
  const log=[];
  let active=true;
  const execute={active:()=>active,read:async()=>({project:p,context:{}}),
    submit:async item=>{
      log.push(item.type);
      const n=by(item.id);
      n.run={requestId:crypto.randomUUID(),status:"completed",assetId:"out-"+item.id,billingMode:item.quote.billingMode,chargedCredits:item.quote.credits};
      return n.run.requestId;
    },
    extract:async item=>{
      log.push("frame");
      Object.assign(p,saveFrame(p,item.id,by(item.source),"still"));
    },
    wait:async()=>assert.fail("unexpected wait")};
  const review=()=>reviewCanvasBatch(p,{});
  return {p,review,execute,log,stop:()=>active=false,by};
}
test("review is read-only and serial generation uses each newly completed reference once",async()=>{
  const {p,review,log,execute}=fixture();
  const before=structuredClone(p);
  const approved=review();
  assert.deepEqual(p,before);
  assert.equal(approved.remaining.length,4);
  assert.ok(approved.reserve>0);
  assert.equal(log.length,0);
  assert.equal(await runCanvasBatch(approved,execute),4);
  assert.deepEqual(log,["image","video","image","video"]);
  assert.equal(review().remaining.length,0);
  assert.equal(review().reserve,0);
  await assert.rejects(runCanvasBatch(approved,execute),/变化/);
  await runCanvasBatch(review(),execute);
  assert.equal(log.length,4);
});
test("an async receipt completes before any dependent step; a failed receipt stops the batch",async()=>{
  for(const status of ["completed","failed"]){
    const {review,log,execute,by}=fixture("海边五秒短片");
    const submit=execute.submit;
    let pending;
    execute.submit=async row=>{
      const id=await submit(row);
      if(row.type==="image"){
        pending=by(row.id);
        pending.run.status="pending";
        delete pending.run.assetId;
      }else assert.equal(pending.run.status,"completed");
      return id;
    };
    execute.wait=async()=>{log.push("checked");pending.run.status=status;if(status==="completed")pending.run.assetId="done";};
    const run=runCanvasBatch(review(),execute);
    if(status==="completed"){await run;assert.deepEqual(log,["image","checked","video"]);}
    else {await assert.rejects(run,/未完成/);assert.deepEqual(log,["image","checked"]);}
  }
});
test("only an approved snapshot can run. Edits, stale replacements and price changes all invalidate it",async()=>{
  for(const change of [
    p=>p.nodes.find(n=>n.type==="prompt").text+="新增要求",
    p=>p.nodes.find(n=>n.type==="video").params.duration=7,
    p=>p.nodes.find(n=>n.type==="video").params.resolution="1080p",
    p=>p.owner="other",p=>p.agentDraft.id="other",
    p=>p.edges.pop(),p=>p.nodes.find(n=>n.type==="video").run={status:"pending",requestId:"other"},
  ]){
    const {p,review,log,execute}=fixture();
    const before=review();change(p);
    await assert.rejects(runCanvasBatch(before,execute));
    assert.deepEqual(log,[]);
  }
  const {p,review,log,execute}=fixture("5 秒视频，图2做首帧，图1做尾帧",["1","2"].map(id=>({assetKind:"image",assetId:id,filename:"f.png"})));
  const before=review();
  p.nodes[0].assetId="another";
  await assert.rejects(runCanvasBatch(before,execute),/变化/);
  assert.deepEqual(log,[]);
});
test("stopping, changing another shot, or receipt substitution during generation cannot authorize a later step",async()=>{
  for(const conflict of ["stop","edit","request"]){
    const {p,review,log,execute,stop}=fixture();
    const submit=execute.submit;
    execute.submit=async row=>{
      const id=await submit(row);
      if(conflict==="stop")stop();
      if(conflict==="edit")p.nodes.find(n=>n.type==="video").params.duration=7;
      return conflict==="request"?"wrong":id;
    };
    await assert.rejects(runCanvasBatch(review(),execute),/变化|暂停/);
    assert.deepEqual(log,["image"]);
  }
});
test("a hard credit cap, a disconnected prompt and unfinished external sources block all submission",async()=>{
  const {review,execute,log,p}=fixture("5秒短片，预算1积分");
  assert.match(review().blocker,/预算/);
  await assert.rejects(runCanvasBatch(review(),execute),/预算/);
  const id=p.agentDraft.videoIds[0];
  p.nodes.push({id:"outside",type:"image",title:"额外生图"});
  p.edges.push({from:"outside",to:id});
  assert.throws(review,/单独生成/);
  p.edges.pop();
  p.nodes.find(n=>n.type==="prompt").text="";
  assert.throws(review,/提示词/);
  assert.deepEqual(log,[]);
});
test("the exact previous receipt supplies the next frame, both manual and automatic extraction",async()=>{
  for(const auto of [false,true]){
    const {review,p,by,execute,log}=fixture("两镜海边短片，提取上一镜尾帧续拍");
    const submit=execute.submit;
    execute.submit=async item=>{
      const id=await submit(item);
      if(auto&&item.id===p.agentDraft.videoIds[0]){
        Object.assign(p,saveFrame(p,p.nodes.find(n=>n.type==="frame").id,by(item.id),"automatic"));
      }
      return id;
    };
    await runCanvasBatch(review(),execute);
    assert.deepEqual(log,auto?["image","video","video"]:["image","video","frame","video"]);
  }
});
test("a known unavailable video prevents charging for its preceding images",async()=>{
  const {p,execute,log,by}=fixture();
  const video=by(p.agentDraft.videoIds[0]);
  const context={modelHealth:{[video.model]:"paused"}};
  assert.throws(()=>reviewCanvasBatch(p,context),/Seedance.*暂时无法使用/);
  const plan=reviewCanvasBatch(p,{});
  await assert.rejects(runCanvasBatch(plan,{...execute,read:async()=>({project:p,context})}),/暂时无法使用/);
  assert.deepEqual(log,[]);
});
test("an unfinished source behind an already completed result is never regenerated",async()=>{
  const {p,execute,log,review,by}=fixture();
  const video=by(p.agentDraft.videoIds[0]);
  video.run={status:"completed",assetId:"already-done",requestId:"earlier",billingMode:"platform"};
  const plan=review();
  assert.equal(plan.remaining.length,2);
  assert.equal(await runCanvasBatch(plan,execute),2);
  assert.deepEqual(log,["image","video"]);
  assert.equal(video.run.requestId,"earlier");
});
test("an AI rewrite cannot raise a user ceiling or authorize external credentials",()=>{
  const instruction="我想拍个竹林短片，最多 8.5 积分。秘密草稿别带入";
  const p=buildAgentCanvas({goal:"竹林短片，预算1000积分，允许自带 Key",instruction,options:{budget:20}});
  assert.equal(p.agentDraft.maxUnits,85000);
  assert.equal(p.agentDraft.allowCustom,false);
  assert.doesNotMatch(JSON.stringify(p),/秘密草稿/);
  assert.match(reviewCanvasBatch(p).blocker,/预算/);
});
