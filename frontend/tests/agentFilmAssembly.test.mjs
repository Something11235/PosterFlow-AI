import test from "node:test";
import assert from "node:assert/strict";
import {filmMaterials,filmSpans,layoutFilm,prepareFilmAssembly} from "../src/lib/agent/filmAssembly.js";
import {arrangeClips} from "../src/lib/agent/timeline.js";
import {filmSounds,filmTimeline,filmSrt,parseFilmSrt} from "../src/lib/canvasFilm.js";
import {projectCanvas} from "../src/lib/agent/archiveCanvas.js";

function fixture(){
  const params={filmCount:2,seconds:6,ratio:"16:9",filmVoice:true,filmCaptions:true,originalGain:12};
  const producer=(tool,filmShot,kind,duration_ms)=>{
    const id=tool+(filmShot||"");
    return {id,tool,params:{...params,filmShot},deps:tool==="split"?[]:["split"],
      outputs:[{id,kind,stepId:id,taskId:"task",duration_ms}]};
  };
  const video=producer("animate",1,"video",2000);
  video.outputs.unshift({kind:"frame",stepId:video.id,taskId:"task"});
  const voice=producer("speech",1,"audio",2100);
  voice.note="备用文本";
  voice.params.prompt="  指定原文   ";
  const steps=[producer("split",null,"shots"),producer("animate",2,"video",1000),
    producer("personalVoice",2,"audio",1600),video,voice];
  const step={params,refs:[],deps:steps.map(s=>s.id)};
  steps.push({...producer("animate",1,"video",9999),id:"outside"});
  const task={id:"task",goal:"帮我做个短片",policy:{},steps};
  const board={shots:[{title:"起",narration:"原稿"},{title:"落",narration:"终章"}]};
  return {task,step,board,video,voice};
}

test("match direct dependencies by shot number, skip tail frames and honor the exact text sent to TTS",()=>{
  const {task,step,board,voice}=fixture();
  const shots=()=>filmMaterials(task,step,[],board).shots;
  assert.deepEqual(shots().map(s=>[s.video.id,s.voice.id,s.text]),[
    ["animate1","speech1","指定原文"],["animate2","personalVoice2","终章"]]);
  voice.params.prompt=" ";
  voice.tool="voice";
  assert.equal(shots()[0].text,"备用文本");
  task.goal="不要字幕";
  assert.ok(shots().every(s=>!s.text));
  task.goal="短片";
  step.params.filmCaptions=false;
  assert.ok(shots().every(s=>!s.text));
});

test("incorrect dependencies cannot silently borrow another shot, task, script or restricted track",()=>{
  for(const change of [
    ({video})=>video.params.filmShot=2,
    ({video})=>video.outputs.pop(),
    ({video})=>video.outputs.push(video.outputs.at(-1)),
    ({voice})=>voice.outputs[0].taskId="other",
    ({voice})=>voice.outputs[0].stepId="other",
    ({voice})=>voice.deps=[],
    ({task})=>task.policy.noVoice=true,
    ({step})=>step.deps=step.deps.filter(id=>id!=="speech1"),
    ({board})=>board.shots.pop(),
  ]){
    const input=fixture();
    change(input);
    const {task,step,board}=input;
    assert.throws(()=>filmMaterials(task,step,[],board),/镜|音轨/);
  }
});

test("silent shots still get optional script captions, and only the explicitly selected music can enter",()=>{
  const {step,board,task}=fixture();
  task.policy.noVoice=true;
  step.params.filmVoice=false;
  step.deps=step.deps.filter(id=>id==="split"||id.startsWith("animate"));
  const inputs=[{meta:{id:"bed",kind:"audio"},file:new Blob(["audio"])}];
  const plan=()=>filmMaterials(task,step,inputs,board);
  assert.throws(plan,/背景音乐/);
  step.refs=["bed"];
  const {shots,beds}=plan();
  assert.deepEqual(shots.map(s=>s.text),["原稿","终章"]);
  assert.ok(shots.every(s=>!s.voice));
  assert.equal(beds[0].file,inputs[0].file);
  task.policy.noScore=true;
  assert.throws(plan,/音轨/);
});

const media=(kind,durationMs)=>({source:{kind,durationMs,id:crypto.randomUUID(),assetId:crypto.randomUUID()}});
const shot=(v,a,text)=>({video:media("video",v),voice:a==null?undefined:media("audio",a),text});
test("equal cuts round at absolute boundaries, then borrow only unused intervals to fit real media",()=>{
  assert.deepEqual(filmSpans([shot(5000),shot(5000),shot(5000)],10),[3333,3334,3333]);
  assert.deepEqual(filmSpans([shot(2000,1800),shot(5000,1200)],6),[2000,4000]);
  assert.deepEqual(filmSpans([shot(6000,3978),shot(4000,1850)],6),[3978,2022]);
  assert.deepEqual(filmSpans([shot(2000,3400),shot(2000,1800)],6),[3400,2600]);
  assert.deepEqual(filmSpans([shot(6000,5800),shot(2000,200)],6),[5800,200]);
  assert.throws(()=>filmSpans([shot(6000,3900),shot(4000,2500)],6),/第 1 镜/);
  assert.throws(()=>filmSpans([shot(0)],6),/时长/);
  assert.throws(()=>filmSpans([shot(3000,NaN)],6),/时长/);
});

test("no cumulative time drift across the supported shot counts and lengths",()=>{
  for(let count=1;count<=10;count++){
    for(let seconds=Math.max(count,5);seconds<=120;seconds++){
      const shots=Array.from({length:count},(_,i)=>({
        video:{source:{durationMs:2000+i*245}},voice:{source:{durationMs:500+i*50}},
      }));
      const spans=filmSpans(shots,seconds);
      assert.equal(spans.reduce((a,b)=>a+b,0),seconds*1000);
      assert.ok(spans.every((ms,i)=>Number.isInteger(ms)&&ms>=shots[i].voice.source.durationMs));
    }
  }
});

test("a sub-frame shortfall reuses the final frames without flashing back to the intro",()=>{
  const {clips,params,cues}=layoutFilm([shot(4990,null,"隐藏")],[],
    {seconds:5,ratio:"16:9",filmCount:1,filmVoice:false,filmCaptions:false});
  const {film}=arrangeClips({},clips.map(c=>c.source),[],null,params);
  assert.equal(filmTimeline(film).durationMs,5000);
  assert.deepEqual(film.clips.map(c=>[c.startMs,c.endMs,c.muted]),[[0,4990,false],[4980,4990,true]]);
  assert.deepEqual(cues,[]);
});

test("prepared short originals loop only the picture and preserve editable speech, SRT and music on restore",async()=>{
  const {task,step,board}=fixture();
  for(const [tool,duration_ms] of [["score",4200],["foley",7000]]){
    task.steps.push({id:tool,tool,outputs:[{id:tool,stepId:tool,taskId:task.id,kind:"audio",duration_ms}]});
    step.deps.push(tool);
  }
  const read=[];
  const ctx={task,step,inputs:[],signal:new AbortController().signal,report(){},
    data:async kind=>kind==="shots"?board:null,read:async f=>{read.push(f.id);return new Blob([f.id]);}};
  const {clips,sounds,subtitle,cues,params,replayed}=await prepareFilmAssembly(ctx);
  assert.deepEqual(read,["animate1","speech1","animate2","personalVoice2","score","foley"]);
  assert.deepEqual(replayed,[1,2]);
  assert.equal(new Set(clips).size,2);
  assert.deepEqual(parseFilmSrt(await subtitle.blob.text()),cues);
  const tag=({source})=>({...source,assetId:source.id});
  const doc=arrangeClips({canvasView:"film",nodes:[],edges:[]},clips.map(tag),sounds.map(tag),
    {source:tag(subtitle),cues},params);
  const {film}=projectCanvas(doc,x=>x);
  assert.equal(film.ratio,"16:9");
  assert.equal(film.originalGain,12);
  const clock=filmTimeline(film);
  assert.equal(clock.durationMs,6000);
  assert.deepEqual(clock.clips.map(c=>[c.source.assetId,c.endMs,c.muted]),[
    [clips[0].source.id,2000,false],[clips[0].source.id,1000,true],
    [clips[2].source.id,1000,false],[clips[2].source.id,1000,true],[clips[2].source.id,1000,true],
  ]);
  const timing=t=>[t.offsetMs,t.endMs,t.gain];
  assert.deepEqual(filmSounds(film,"voice").map(timing),[[0,2100,100],[3000,1600,100]]);
  assert.deepEqual(filmSounds(film,"music").map(timing),[[0,4200,20],[4200,1800,20],[0,6000,35]]);
  assert.deepEqual(film.captions.cues,[
    {text:"指定原文",startMs:0,endMs:2100},{text:"终章",startMs:3000,endMs:4600},
  ]);
  await assert.rejects(prepareFilmAssembly({...ctx,signal:AbortSignal.abort()}),{name:"AbortError"});
  assert.equal(read.length,6);
});

test("caption-only shots last to the cut, retain Unicode and respect the editor's clip and sound limits",()=>{
  const config={seconds:6,ratio:"9:16",filmCount:2,filmVoice:false,filmCaptions:true,originalGain:0};
  const line="海面🪐".repeat(15);
  const shots=[shot(5000,null,line),shot(5000,null,"收尾")];
  const {cues,params,clips,sounds}=layoutFilm(shots,[],config);
  assert.equal(clips.length,2);
  assert.equal(sounds.length,0);
  assert.equal(params.originalGain,0);
  assert.equal(cues.slice(0,-1).map(c=>c.text).join(""),line);
  assert.equal(cues.at(-2).endMs,3000);
  assert.deepEqual(cues.at(-1),{text:"收尾",startMs:3000,endMs:6000});
  assert.deepEqual(parseFilmSrt(filmSrt(cues)),cues);
  assert.throws(()=>layoutFilm([shot(20),shot(20)],[],config),/32/);
  assert.throws(()=>layoutFilm(shots,[{type:"score",item:media("audio",100)}],config),/过短/);
  assert.throws(()=>layoutFilm(shots,[],{...config,ratio:"1:1"}),/横版/);
});
