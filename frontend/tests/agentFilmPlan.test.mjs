import test from "node:test";
import assert from "node:assert/strict";
import {planGoal,changeStep} from "../src/lib/agent/plan.js";
import {checkPlan,revise} from "../src/lib/agent/state.js";

const request="帮我设计分镜脚本然后使用生图版块生成分镜图最后再使用视频版块生成视频最后再用音频版块帮我配音一条龙搞定一个短片";
const by=(task,tool)=>task.steps.filter(s=>s.tool===tool);
const ready=()=>{
  const p=planGoal("两镜头，10秒，一条龙短片",[],{budget:7});
  for(const s of p.steps.filter(s=>s.source==="platform")){
    Object.assign(s,{allowUpload:true,model:"fixture",limit:10000});
    if(s.tool==="speech")s.params.voice="test";
  }
  return p;
};

test("one film script feeds exactly the corresponding image, clip and narration per shot",()=>{
  const p=planGoal(request);
  assert.deepEqual(p.questions,[]);
  const [script]=by(p,"split"),[final]=by(p,"timeline");
  assert.equal(script.params.filmCount,6);
  assert.equal(final.params.seconds,30);
  assert.equal(final.params.filmCaptions,true);
  for(let i=0;i<6;i++){
    const [image,clip,voice]=["generate","animate","speech"].map(key=>by(p,key)[i]);
    for(const s of [image,clip,voice]){
      assert.equal(s.params.filmShot,i+1);
      assert.equal(s.allowUpload,undefined);
      assert.match(s.label,new RegExp("镜头 0"+(i+1)));
    }
    assert.deepEqual(image.deps,[script.id]);
    assert.deepEqual(clip.deps,[script.id,image.id]);
    assert.deepEqual(voice.deps,[script.id]);
    assert.ok(final.deps.includes(clip.id)&&final.deps.includes(voice.id));
  }
  assert.equal(final.deps.length,13);
  assert.equal(by(p,"story").length,0);
});

test("explicit references, duration, soundtrack, silent scenes and constraints",()=>{
  const assets=[{kind:"image",id:"pic"},{kind:"audio",id:"music"},{kind:"text",id:"script"}];
  const p=planGoal("竖屏15秒短片，三个镜头，逐镜生图再图生视频，不用配音和字幕。",assets);
  assert.equal(by(p,"reference").length,3);
  assert.ok(by(p,"reference").every(s=>s.refs.join()==="pic"));
  assert.ok(by(p,"animate").every(s=>s.refs.length===0));
  const [s]=by(p,"timeline");
  assert.equal(s.params.ratio,"9:16");
  assert.equal(s.params.filmVoice,false);
  assert.equal(s.params.filmCaptions,false);
  assert.deepEqual(s.refs,["music"]);
  assert.equal(by(p,"speech").length+by(p,"score").length,0);
  const silent=planGoal("静音版一条龙短片，保留字幕",assets);
  assert.deepEqual(by(silent,"timeline")[0].refs,[]);
  assert.equal(by(silent,"timeline")[0].params.filmCaptions,true);
  assert.equal(by(silent,"speech").length,0);
  const audio=planGoal("一条龙短片，加入背景音乐、音效");
  for(const tool of ["score","foley"])assert.ok(audio.steps.at(-1).deps.includes(by(audio,tool)[0].id));
  for(const text of ["只要脚本，"+request,"只用上传素材，"+request,"不花积分，"+request,"代码视频宣传片","只做分镜图","不要生成视频，先出分镜图","把原片剪辑成短片","30秒短片，6镜头","用图生视频生成短片"]){
    assert.ok(!planGoal(text).steps.some(s=>s.params.filmCount),text);
  }
  assert.match(planGoal("一条龙短片，11镜头").questions.join(),/镜头/);
  assert.match(planGoal("一条龙短片，五秒，十镜头").questions.join(),/时长|秒/);
  const custom=planGoal("海边的傍晚",[],{film:{count:4,seconds:20,ratio:"9:16",voice:false,captions:false}});
  assert.equal(by(custom,"animate").length,4);
  assert.equal(by(custom,"timeline")[0].params.seconds,20);
  assert.equal(by(custom,"speech").length,0);
});

test("checks the complete remaining authorization and rejects crossed or missing shots before starting",()=>{
  const p=ready();
  checkPlan(p);
  p.policy.budget-=1;
  assert.throws(()=>checkPlan(p),/预算|总额/);
  p.policy.budget+=1;
  const [first,last]=by(p,"animate");
  last.deps=first.deps;
  assert.throws(()=>checkPlan(p),/镜头/);
  assert.throws(()=>changeStep(p,last.id,null),/镜头|逐镜/);
});

test("redo a visual or a narration in isolation, preserve settled costs and invalidate consent",()=>{
  const p=ready();
  p.spent=30000;
  for(const s of p.steps)s.status="done";
  const old=by(p,"generate")[1];
  for(const next of [revise(p,"重做第二镜的画面"),revise(p,"",old.id)]){
    assert.equal(next.spent,p.spent);
    assert.equal(next.approved,false);
    assert.equal(by(next,"generate")[0],by(p,"generate")[0]);
    assert.notEqual(by(next,"generate")[1].rid,old.rid);
    assert.equal(by(next,"animate")[1].allowUpload,undefined);
    assert.deepEqual(next.steps.filter(s=>s.status!=="done").map(s=>s.tool),["generate","animate","timeline"]);
  }
  const dub=revise(p,"第二镜旁白改成「出发吧」");
  assert.deepEqual(dub.steps.filter(s=>s.status!=="done").map(s=>s.tool),["speech","timeline"]);
  assert.equal(by(dub,"speech")[1].params.prompt,"出发吧");
  assert.throws(()=>revise(p,"重做第3镜"),/镜头/);
});
