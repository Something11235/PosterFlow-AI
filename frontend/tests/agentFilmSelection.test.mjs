import test from "node:test";
import assert from "node:assert/strict";
import {productionBrief} from "../src/lib/agent/discussion.js";
import {planGoal} from "../src/lib/agent/plan.js";
import {checkMediaPlan,serviceModels} from "../src/lib/agent/serviceChoices.js";
import {requestedModel} from "../src/lib/agent/modelIntent.js";
import {syncFilmService} from "../src/lib/agent/filmSetup.js";
import {filmOptions} from "../src/lib/agent/filmPlan.js";
import {checkPlan,revise} from "../src/lib/agent/state.js";
import {portableTask} from "../src/lib/agent/archive.js";

const pictures=n=>Array.from({length:n},(_,i)=>({id:"pic"+i,kind:"image",name:i+".png",size:2000}));
const by=(p,tool)=>p.steps.filter(s=>s.tool===tool);
const options=(p,tool)=>serviceModels(by(p,tool)[0],{},null,null,p).map(o=>o.value);

test("preserves exact named models from one conversation turn, with no automatic consent or budget",()=>{
  const text=productionBrief("想法…【制作要求】拍一支三镜海边短片，逐镜生图和配音。",
    "没写进方案的其他信息。图片用 Nano Banana 3，第二镜改用即梦5.5，视频用 Seedance 2.6，配音用 Seed Audio 1.5");
  assert.ok(!text.includes("其他信息"));
  const p=planGoal(text);
  assert.deepEqual(p.questions,[]);
  assert.deepEqual(by(p,"generate").map(s=>s.model),["gemini-nano-banana-3","seedream-5-5","gemini-nano-banana-3"]);
  assert.equal(by(p,"voice").length,3);
  assert.ok(by(p,"voice").every(s=>s.model==="seed-audio-1.5"));
  assert.ok(by(p,"animate").every(s=>s.model==="seedance-2-6"));
  assert.ok(p.steps.every(s=>!s.allowUpload&&!s.limit));
  const [source]=by(p,"generate");
  source.limit=15000;
  const updated=syncFilmService(p,source.id);
  assert.deepEqual(by(updated,"generate").map(s=>s.limit),[15000,0,15000]);
  const params=by(portableTask(updated),"generate")[1].params;
  assert.equal(params.requestedModel,"seedream-5-5");
  assert.equal(params.filmShot,2);
  assert.equal(params.filmCount,3);
  assert.equal(params.filmVoice,true);
});

test("no wrong fallback on exclusion, ambiguous version, group or conflicting per-shot choices",()=>{
  for(const text of ["不选可灵4.5","视频别选可灵4.5","用可灵4.5以外的模型","不用可灵4.5"]){
    assert.equal(requestedModel(text,"video"),null);
  }
  const p=planGoal("3 镜一条龙短片，首镜用可灵4.5，最后一镜用 Seedance 2.6");
  assert.deepEqual(by(p,"animate").map(s=>s.model),["kling-v4.5-preview","","seedance-2-6"]);
  assert.ok(planGoal("视频用Seedance 2.6，第二镜不要用Seedance 2.6，一条龙短片").questions.length);
  assert.ok(planGoal("第1、2镜用可灵4.5，一条龙短片").questions.length);
  assert.ok(planGoal("用 Flare 生图，视频用 Seedance 2.6").questions.length);
  assert.equal(filmOptions("打算做三张分镜图再转视频").count,3);
  assert.equal(filmOptions("第10镜结尾，做五十秒短片").count,10);
});

test("distinguish frame pairs, ordered keyframes, reference images and mixed references",()=>{
  const pair=planGoal("首尾帧，用 FLUX 3 做视频",pictures(2));
  const choices=options(pair,"ends");
  assert.ok(choices.includes("kling-v4.5-preview"));
  assert.ok(!choices.includes("flux-3-video")&&!choices.includes("muse-video-2-ext"));
  assert.throws(()=>checkMediaPlan(pair,"guest",{}),/首尾帧/);
  const many=planGoal("多图参考制作视频",pictures(3));
  const media=options(many,"videoReference");
  assert.ok(media.includes("muse-video-2-ext")&&!media.includes("kling-v4.5-preview")&&!media.includes("flux-3-video"));
  many.assets.push({id:"sound",kind:"audio",duration_ms:4000});
  by(many,"videoReference")[0].refs.push("sound");
  assert.ok(!options(many,"videoReference").includes("muse-video-2-ext"));
  const two=planGoal("用可灵4.5做首尾帧视频，还要用GPT Image 2.6 Flare生图",pictures(2));
  assert.deepEqual(by(two,"ends")[0].deps,[two.steps[0].id]);
});

test("block invalid reference models, sizes and known media costs before submitting even the script",()=>{
  const task=planGoal("2镜，10秒一条龙短片，图片用 GPT Image 2.6 Flare，视频用 Seedance 2.6",pictures(9));
  const candidates=options(task,"reference");
  assert.ok(!candidates.includes("gpt-image-2.6-flare")&&candidates.includes("gemini-nano-banana-3"));
  assert.throws(()=>checkMediaPlan(task,"guest",{}),/最多支持/);
  task.assets=task.assets.slice(0,1);
  for(const step of by(task,"reference"))step.refs=["pic0"];
  assert.throws(()=>checkMediaPlan(task,"guest",{}),/超过本步上限/);
  for(const step of task.steps)if(step.source==="platform")step.limit=999000;
  checkMediaPlan(task,"guest",{});
  task.assets[0].size=21*1024*1024;
  assert.throws(()=>checkMediaPlan(task,"guest",{}),/每张参考图/);
  for(const [name,size,duration_ms] of [["short.wav",200,100],["large.mp3",61*1024*1024,7000],["bad.webm",7000,6000]]){
    const sound=planGoal("一条龙短片",[{id:"music",kind:"audio",name,size,duration_ms}]);
    assert.throws(()=>checkMediaPlan(sound,"guest",{}),/过短|最多|格式/);
  }
});

test("avoid paid redraws for editing-only instructions and avoid stranded in-flight settlements",()=>{
  const p=planGoal("两镜，10秒一条龙短片",[],{budget:7});
  for(const s of p.steps.filter(s=>s.source==="platform")){
    Object.assign(s,{allowUpload:true,model:"test",limit:10000});
    if(s.tool==="speech")s.params.voice="test";
  }
  for(const instruction of ["第二镜字幕改为「走吧」","第二镜改成三秒","第二镜换模型"]){
    assert.throws(()=>revise(p,instruction));
  }
  const voice=by(revise(p,"第二镜的配音音色改成女声"),"speech")[1];
  assert.ok(!voice.params.prompt&&!voice.params.voice&&!voice.note);
  const split=by(p,"split")[0];
  Object.assign(split,{dispatched:true,limit:15000});
  p.approved=true;
  checkPlan(p);
  Object.assign(split,{receipt:{status:"completed"},status:"done"});
  const images=by(p,"generate");
  for(const s of images)Object.assign(s,{dispatched:true,receipt:{status:"failed"},status:"failed"});
  assert.throws(()=>revise(p,"",images[0].id),/其他已派发/);
});
