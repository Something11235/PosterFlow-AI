import test from "node:test";
import assert from "node:assert/strict";
import {createStep,planGoal} from "../src/lib/agent/plan.js";
import {checkPlan} from "../src/lib/agent/state.js";
import {pricePreview} from "../src/lib/agent/serviceChoices.js";
import {filmBatch,filmBudget,filmNeeds,setFilmInputs,syncFilmService} from "../src/lib/agent/filmSetup.js";

function setup(audio="speech"){
  const goal="一条龙短片",spec={filmCount:3,seconds:15,ratio:"16:9",filmVoice:true,filmCaptions:true};
  const brief=createStep("brief"),script=createStep("split",spec,[brief.id]);
  const steps=[brief,script],deps=[script.id];
  for(let filmShot=1;filmShot<=3;filmShot++){
    const params={...spec,filmShot,prompt:"要求"+filmShot};
    const image=createStep("generate",{...params},[script.id]);
    const clip=createStep("animate",{...params},[script.id,image.id]);
    const voice=createStep(audio,{...params},[script.id]);
    steps.push(image,clip,voice);
    deps.push(clip.id,voice.id);
    for(const s of [image,clip,voice]){
      s.note="备注"+filmShot;
      s.model="model-"+s.tool;
      s.limit=12000;
      if(filmShot===1)Object.assign(s.params,{settings:{quality:"hd"},version:"v2"});
    }
  }
  steps.push(createStep("timeline",spec,deps));
  return {goal,steps,assets:[],status:"ready",approved:false,spent:0,policy:{budget:1000,allowCustom:false}};
}
const by=(task,name)=>task.steps.filter(s=>s.tool===name);

test("sync only the service, keep each shot's prompt, inputs and request, never authorize implicitly",()=>{
  const task=setup();
  const [first,second]=by(task,"generate");
  second.allowUpload=true;
  by(task,"animate")[1].allowUpload=true;
  const next=syncFilmService(task,first.id);
  const target=by(next,"generate")[1];
  assert.deepEqual(target.params.settings,first.params.settings);
  assert.notEqual(target.params.settings,first.params.settings);
  assert.equal(target.params.version,"v2");
  assert.equal(target.note,second.note);
  assert.equal(target.rid,second.rid);
  assert.deepEqual(target.deps,second.deps);
  assert.equal(target.params.filmShot,2);
  assert.equal(target.params.prompt,"要求2");
  assert.equal(next.policy.budget,1000);
  assert.equal(second.allowUpload,true);
  assert.equal(target.allowUpload,false);
  assert.equal(by(next,"animate")[1].allowUpload,false);
  assert.equal(filmBatch(next,first.id).targets.length,0);
  assert.equal(filmNeeds(target),"待授权");
  const allowed=setFilmInputs(next,first.id,true);
  assert.ok(by(allowed,"generate").every(s=>s.allowUpload&&!filmNeeds(s)));
  assert.ok(by(allowed,"animate").every(s=>!s.allowUpload));
  assert.ok(by(setFilmInputs(allowed,first.id,false),"generate").every(s=>!s.allowUpload));
});

test("skip protected steps, settled results, locked dependents and dispatched work",()=>{
  for(const protect of [
    t=>{t.approved=true;},t=>{t.archiveOnly=true;},t=>{t.status="running";},
    t=>{by(t,"generate")[0].locked=true;},t=>{by(t,"animate")[1].dispatched=true;}
  ]){
    const task=setup(),id=by(task,"generate")[0].id;
    protect(task);
    assert.equal(syncFilmService(task,id),task);
    assert.equal(setFilmInputs(task,id,true),task);
  }
  const task=setup(),[a,b,c]=by(task,"generate");
  b.status="done";
  c.locked=true;
  assert.equal(syncFilmService(task,a.id),task);
  assert.equal(setFilmInputs(task,a.id,true),task);
  c.locked=false;
  by(task,"animate")[2].locked=true;
  assert.equal(syncFilmService(task,a.id),task);
});

test("bulk consent is limited to one provider, model and tool, self-paid billing stays independent",()=>{
  const task=setup(),[a,b,c]=by(task,"animate");
  for(const step of [a,b,c]){
    Object.assign(step,{source:"own_key",limit:0});
    step.params.origin="https://example.test";
  }
  b.params.origin="https://other.test";
  c.model="other";
  assert.equal(setFilmInputs(task,a.id,true),task);
  const updated=syncFilmService(task,a.id);
  assert.ok(by(updated,"animate").every(s=>s.params.origin===a.params.origin&&s.model===a.model&&s.limit===0&&!s.allowUpload));
  assert.equal(updated.policy.allowCustom,false);
});

test("speech voice and speed propagate, personal voice grants and consents never do",()=>{
  const task=setup(),[a]=by(task,"speech");
  assert.equal(filmNeeds(a),"待设置");
  Object.assign(a.params,{voice:"test",speed:1.5});
  const synced=syncFilmService(task,a.id);
  assert.ok(by(synced,"speech").every(s=>s.params.voice==="test"&&s.params.speed===1.5));
  const custom=setup("personalVoice"),[v]=by(custom,"personalVoice");
  Object.assign(v.params,{rights:true,voiceGrant:"1".repeat(64)});
  const changed=syncFilmService(custom,v.id);
  assert.ok(by(changed,"personalVoice").slice(1).every(s=>!s.params.rights&&!s.params.voiceGrant&&!s.allowUpload));
  assert.equal(setFilmInputs(changed,v.id,true),changed);
});

test("only offer explicit budget adjustment for fully priced steps within the requested cap",()=>{
  const task=setup();
  assert.deepEqual(filmBudget(task),{total:108000,missing:1,canSet:false});
  Object.assign(by(task,"split")[0],{limit:5000,status:"done",receipt:{units:1500}});
  task.spent=1500;
  assert.deepEqual(filmBudget(task),{total:109500,missing:0,canSet:true});
  task.goal+="，最多用 8 积分";
  assert.equal(filmBudget(task).canSet,false);
});

test("one service selection per stage passes real plan validation only after input and total consent",()=>{
  let task=planGoal("为海滨公园做三镜头一条龙短片，15秒",[{kind:"image",id:"ref",size:300}]);
  const [script]=by(task,"split");
  Object.assign(script,{model:"fixture",limit:300,allowUpload:true});
  for(const tool of ["reference","animate","speech"]){
    const [step]=by(task,tool);
    Object.assign(step,{model:"fixture",limit:2500});
    if(tool==="speech")step.params.voice="abc";
    task=syncFilmService(task,step.id);
    assert.throws(()=>checkPlan(task),/勾选/);
    task=setFilmInputs(task,step.id,true);
  }
  assert.throws(()=>checkPlan(task),/预算/);
  const {total,canSet}=filmBudget(task);
  assert.equal(canSet,true);
  assert.equal(total,22800);
  task.policy.budget=total;
  checkPlan(task);
});

test("preview recomputes the same effective settings and reserve after copying a service",()=>{
  let task=planGoal("海边的傍晚，做竖屏一条龙短片，15秒，三个镜头");
  for(const [tool,model,settings] of [
    ["generate","gpt-image-2.6-flare",{}],
    ["animate","seedance-2-6",{duration:7,generate_audio:false}]
  ]){
    const [source]=by(task,tool);
    source.model=model;
    source.params.settings=settings;
    const preview=pricePreview(source,task,{});
    assert.equal(preview.error,undefined);
    assert.ok(preview.charge>0);
    source.limit=Math.round(preview.charge*10000);
    task=syncFilmService(task,source.id);
    for(const step of by(task,tool)){
      assert.deepEqual(step.params.settings,settings);
      assert.equal(step.limit,source.limit);
      const refreshed=pricePreview(step,task,{});
      assert.deepEqual(refreshed,preview);
      assert.equal(refreshed.controls.find(c=>c.key===(tool==="animate"?"duration":"size")).effectiveValue,
        tool==="animate"?7:"portrait_9_16");
    }
  }
});
