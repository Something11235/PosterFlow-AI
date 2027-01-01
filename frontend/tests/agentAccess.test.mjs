import test from "node:test";
import assert from "node:assert/strict";
import {prepareAccess,accessTicket,consumeAccess} from "../src/lib/agent/autoAccess.js";
import {checkPlan} from "../src/lib/agent/state.js";
import {unitLabel} from "../src/lib/agent/catalog.js";
import {planGoal} from "../src/lib/agent/plan.js";

const coast="帮我搭个画布，做一条 15 秒的竖屏海岸短片，3 镜，先拍潮汐，再拍礁石，最后海鸟飞远。视频用 Seedance 2.6，1080p";
const configs={chat:{models:[{id:"gpt-6.3-astra",label:"GPT-6.3 Astra"}]},tts:{tts_configured:true,tts_voices:[{id:"one",name:"系统女声"}]}};
const prepare=(goal=coast,options={},assets=[],load=async r=>configs[r]||{})=>prepareAccess({goal,options,assets,context:{},chatModel:"gpt-6.3-astra"},load);

test("one authorized task can run from script through final edit, without changing manual defaults",async()=>{
  const {task,total}=await prepare();
  assert.deepEqual(task.steps.map(s=>s.tool),["brief","split","generate","generate","generate","animate","animate","animate","speech","speech","speech","timeline"]);
  assert.equal(task.approved,false);
  assert.ok(task.steps.filter(s=>s.tool==="animate").every(s=>s.model==="seedance-2-6"&&s.params.settings.resolution==="1080p"&&s.params.settings.duration===5));
  assert.ok(task.steps.filter(s=>s.tool==="speech").every(s=>s.params.voice==="one"));
  assert.equal(task.steps.at(-1).params.ratio,"9:16");
  assert.ok(task.steps.filter(s=>s.source==="platform").every(s=>s.limit>0&&s.allowUpload));
  assert.equal(total,task.steps.reduce((n,s)=>n+s.limit,0));
  assert.equal(total,task.policy.budget);
  assert.ok(total>0);
  checkPlan(task);
  const manual=planGoal(coast,[],{film:{}});
  assert.ok(manual.steps.every(s=>!s.allowUpload&&!s.limit));
  assert.equal(manual.policy.budget,0);
});
test("a typed cap, spending preference, strict model or unavailable voice cannot be bypassed",async()=>{
  for(const options of [{budget:"0"},{budget:"0.5"},{uploadsOnly:true}]){
    await assert.rejects(prepare(coast,options),/上限|预算|素材/);
  }
  await assert.rejects(prepare(coast+"，最多花 3 积分"),/上限|预算/);
  await assert.rejects(prepare(coast.replace("1080p","4K")),/4k|4K|清晰度/);
  await assert.rejects(prepare(coast,{},[],async r=>r==="tts"?{}:configs[r]||{}),/音色|朗读|配音/);
  const reduced=await prepare(coast+"，不要配音，不要字幕");
  assert.ok(!reduced.task.steps.some(s=>s.tool==="speech"));
  assert.equal(reduced.task.steps.at(-1).params.filmCaptions,false);
  const max=unitLabel(reduced.total);
  assert.equal((await prepare(coast+"，不要配音，不要字幕",{budget:max})).total,reduced.total);
});
test("questions and manual-only operations never become automatic orders",async()=>{
  for(const goal of ["能不能给我搭画布做一个短片？","怎么做15秒的宣传片","只搭建画布，不要生成","给我做个视频，先不要执行","做个短片，用我的音色配音","生成图片，发到广场","给我做一条首尾帧的视频，5秒","帮我做个宣传片，联网搜索资料","用自带 Key 做短片"]){
    await assert.rejects(prepare(goal),Error,goal);
  }
  const local=await prepare("帮我做一个产品提案，只要提纲");
  assert.equal(local.total,0);
  assert.ok(local.task.steps.every(s=>s.source==="local"));
});
test("execution requires the same live task object, account and revision and is consumed once",async()=>{
  const {task}=await prepare();
  const saved={...task,revision:1};
  assert.equal(consumeAccess(null,"a",saved),false);
  for(const [owner,other] of [["b",saved],["a",structuredClone(saved)]]){
    const grant=accessTicket("a",saved);
    assert.equal(consumeAccess(grant,owner,other),false);
    assert.equal(consumeAccess(grant,"a",saved),false);
  }
  const grant=accessTicket("a",saved);
  assert.equal(consumeAccess(grant,"a",saved),true);
  assert.equal(consumeAccess(grant,"a",saved),false);
  const changed=accessTicket("a",saved);
  saved.steps[1].limit++;
  assert.equal(consumeAccess(changed,"a",saved),false);
});
