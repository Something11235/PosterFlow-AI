import test from "node:test";
import assert from "node:assert/strict";
import {prepareLaunch,applyDirection} from "../src/lib/agent/automaticPlan.js";
import {directionHint,parseDirection,directionLocks} from "../src/lib/agent/filmDirection.js";
import {manifest} from "../src/lib/agent/server.js";
import {checkPlan} from "../src/lib/agent/state.js";
import {filmMediaPrompt} from "../src/lib/agent/filmPrompts.js";

const model="gpt-6.3-astra", configs={chat:{models:[{id:model}]},tts:{tts_configured:true,tts_voices:[{id:"narrator"}]}};
const load=async name=>configs[name]||{};
const coast="帮我搭个画布，做一条 15 秒的竖屏海岸短片，3 镜，先拍潮汐，再拍礁石，最后海鸟飞远。视频用 Seedance 2.6，1080p";
const make=(goal=coast,options={},config=load)=>prepareLaunch({goal,options,chatModel:model},config);
const choice={count:3,seconds:15,ratio:"9:16",voice:true,captions:true,music:false,effects:false};
const answer=(patch={})=>{
  const direction={...choice,...patch};
  return {direction,style:"蓝色逆光",shots:Array.from({length:direction.count},(_,i)=>
    ({title:"海岸"+i,description:"清晨"+i,camera:"远景",narration:direction.voice||direction.captions?"看远方。":""}))};
};
function settled(task){
  const paid=task.steps.at(-1);
  return {...task,status:"completed",spent:2000,approved:true,steps:task.steps.map(s=>({...s,status:"done",
    ...(s===paid?{receipt:{rid:s.rid,status:"completed",units:2000},dispatched:true}:{}),
    outputs:[{id:crypto.randomUUID(),kind:s===paid?"shots":"brief",stepId:s.id,taskId:task.id,size:10,hash:"a".repeat(64)}]}))};
}

test("one script request retains the user's locks, then reuses the same receipt and task in the video plan",async()=>{
  const {task}=await make();
  const split=task.steps.at(-1);
  assert.deepEqual(task.steps.map(s=>s.tool),["brief","split"]);
  assert.deepEqual(split.params.direction.menu,[[3,15,"9:16"]]);
  assert.equal(split.params.direction.cap,null);
  assert.match(directionHint(split.params.direction),/3\/15\/9:16/);
  const ready=settled(task),next=await applyDirection(ready,answer(),{},load);
  checkPlan(next);
  assert.equal(next.id,ready.id);
  assert.equal(next.version,2);
  assert.equal(next.approved,false);
  assert.equal(next.spent,ready.spent);
  assert.deepEqual(manifest(next).steps.slice(0,2),manifest(ready).steps);
  assert.equal(next.steps.filter(s=>s.tool==="split").length,1);
  assert.equal(next.steps.filter(s=>s.tool==="speech").length,3);
  assert.equal(next.steps.filter(s=>s.tool==="animate"&&s.model==="seedance-2-6"&&s.params.settings.resolution==="1080p").length,3);
  const image=next.steps.find(s=>s.tool==="generate");
  const ctx={step:image,task:next,refs:ready.steps.at(-1).outputs,data:async()=>answer()};
  assert.match(await filmMediaPrompt(ctx),/清晨0/);
  await assert.rejects(filmMediaPrompt({...ctx,data:async()=>answer({voice:false})}),/不一致/);
  await assert.rejects(applyDirection(ready,answer({count:4}),{},load),/不符合/);
  await assert.rejects(applyDirection(ready,answer({ratio:"16:9"}),{},load),/不符合/);
});

test("unconstrained choices are real model decisions, without permitting other tools or unrelated data",async()=>{
  const seen=new Map();
  const {task}=await make("做一支风帆回港的短片",{},async key=>{
    seen.set(key,(seen.get(key)||0)+1);return load(key);
  });
  const spec=task.steps.at(-1).params.direction;
  assert.ok(spec.menu.length>=4);
  assert.ok([...seen.values()].every(n=>n===1));
  const short=await applyDirection(settled(task),answer({count:2,seconds:10,ratio:"16:9",voice:false,captions:false}),{},load);
  assert.equal(short.steps.filter(s=>s.tool==="speech").length,0);
  assert.equal(short.steps.at(-1).params.filmCaptions,false);
  const long=await applyDirection(settled(task),answer({count:4,seconds:20,music:true,effects:true}),{},load);
  assert.ok(long.steps.some(s=>s.tool==="score")&&long.steps.some(s=>s.tool==="foley"));
  assert.equal(long.steps.filter(s=>s.tool==="animate").length,4);
  for(const patch of [{voice:"false"},{count:11},{ratio:"1:1"},{seconds:3},{budget:800},{publish:true},{tools:["web"]},{path:"disk"}])
    assert.throws(()=>parseDirection(answer(patch),spec));
  assert.throws(()=>parseDirection({...answer(),url:"https://invalid.test/"},spec));
  assert.throws(()=>parseDirection({...answer(),shots:[]},spec));
});

test("explicit choices, opt outs and credit limits supersede a model's proposal",async()=>{
  const {task}=await make(coast+"，不要配音和字幕，加上背景音乐，不要音效");
  const spec=task.steps.at(-1).params.direction;
  assert.deepEqual(spec.locks,{voice:false,captions:false,music:true,effects:false});
  assert.throws(()=>parseDirection(answer(),spec),/不符合/);
  const manual=await make(coast,{film:{count:3,seconds:15,ratio:"9:16",voice:false,captions:false}});
  assert.ok(manual.task.steps.at(-1).params.filmCount===3);
  assert.ok(!manual.task.steps.some(s=>s.tool==="speech"||s.params.direction));
  assert.deepEqual(directionLocks("静音短片，保留字幕",[]),{voice:false,captions:true,music:false,effects:false});
  await assert.rejects(make(coast,{budget:"0"}),/积分/);
  await assert.rejects(make(coast+"，预算1积分"),/预算/);
  await assert.rejects(make(coast,{budget:"0.12345"}),/四位/);
  await assert.rejects(make("我想问一下如何做视频？"),/提问/);
  await assert.rejects(make("帮我做一条短片，不要扣费"),/执行/);
  const fixed=await make("做一条 3 镜海边短片，竖屏，视频用 Seedance 2.6");
  assert.ok(fixed.task.steps.at(-1).params.direction.menu.every(([n,,r])=>n===3&&r==="9:16"));
});
test("director uses the real text ceiling and excludes unavailable voice choices before spending",async()=>{
  const offline=async key=>key==="tts"?{}:load(key);
  const {task}=await make(coast,{},offline);
  assert.equal(task.steps.at(-1).limit,1000000);
  assert.equal(task.steps.at(-1).params.direction.locks.voice,false);
  await assert.rejects(applyDirection(settled(task),answer(),{},offline),/不符合/);
  const muted=await applyDirection(settled(task),answer({voice:false}),{},offline);
  assert.ok(!muted.steps.some(s=>s.tool==="speech"));
  await assert.rejects(make(coast+"，需要旁白",{},offline),/音色|朗读|配音/);
  const fixed=muted.policy.budget-muted.spent;
  const bounded=await make(coast,{budget:String((fixed+4000)/10000)},offline);
  assert.equal(bounded.task.steps.at(-1).limit,4000);
  const ready=await applyDirection(settled(bounded.task),answer({voice:false}),{},offline);
  assert.equal(ready.policy.budget,fixed+2000);
  await assert.rejects(make(coast,{budget:String((fixed+99)/10000)},offline),/预算/);
});
