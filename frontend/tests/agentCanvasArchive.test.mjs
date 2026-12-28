import {test} from "node:test";
import assert from "node:assert/strict";
import {projectCanvas} from "../src/lib/agent/archiveCanvas.js";
import {newCanvasNode} from "../src/components/creationCanvasLayout.js";
import {addStoryboardShots} from "../src/lib/creationCanvasStoryboard.js";
import {saveProjectLibraryImage} from "../src/lib/canvasProjectLibrary.js";
import {appendFilmSources,filmTimeline,setFilmTransition,setFilmTrack,editFilmCues} from "../src/lib/canvasFilm.js";
const key=()=>crypto.randomUUID();

test("a private canvas round trip retains shot and library versions but discards orders and account references",()=>{
  const id=key(),source=newCanvasNode("reference",0,0);
  const shot=addStoryboardShots({nodes:[source],edges:[]},[{title:"开场",imagePrompt:"窗户旁",videoPrompt:"缓慢推近"}]);
  const row=saveProjectLibraryImage(shot,id,{name:"耳机",category:"prop",filename:"test.png"});
  const version=row.projectLibrary[0].versions[0];
  version.personal={id:"private"};
  Object.assign(row.nodes[0],{assetId:id,libraryItemId:row.projectLibrary[0].id,libraryVersionId:version.id,
    run:{requestId:"private",url:"https://example.invalid"},personal:{id:"private"}});
  const first=row.storyboard.shots[0];
  first.frame={assetId:id,ratio:"16:9",cell:2,version:1,locked:true};
  const out=projectCanvas({...row,id:"private",owner:"private",filmUndo:["private"]},x=>x===id?"hash":null);
  const restored=projectCanvas(out,x=>x==="hash"?"fresh":null);
  assert.doesNotMatch(JSON.stringify(restored),/private|example\.invalid|requestId/);
  assert.equal(restored.projectLibrary[0].versions[0].assetId,"fresh");
  assert.equal(restored.nodes[0].assetId,"fresh");
  assert.equal(restored.nodes[0].libraryVersionId,version.id);
  assert.equal(restored.storyboard.shots[0].id,first.id);
  assert.deepEqual(restored.storyboard.shots[0].frame,{...first.frame,assetId:"fresh"});
  assert.equal(restored.edges.length,row.edges.length);
  assert.throws(()=>projectCanvas({...out,edges:[{from:source.id,to:source.id}]},x=>x));
});

test("timeline restore preserves crossfades and edited cues, rejects remote-only sources and invalid trims",()=>{
  const video=()=>({kind:"video",assetId:key(),durationMs:3000,id:key()});
  let row=appendFilmSources({nodes:[],edges:[]},[video(),video()]);
  row=setFilmTransition(row,row.film.clips[0].id,"blend",250);
  row=setFilmTrack(row,"captions",{source:{id:key(),kind:"subtitle",assetId:key()}});
  row=editFilmCues(row,row.film.captions.source.id,[{text:"试听",startMs:2000,endMs:4400}]);
  const restored=projectCanvas(row,x=>x);
  assert.equal(filmTimeline(restored.film).durationMs,5750);
  assert.deepEqual(restored.film.captions.cues,row.film.captions.cues);
  const first=row.film.clips[0];
  first.endMs=4000;
  assert.throws(()=>projectCanvas(row,x=>x));
  first.endMs=3000;
  delete first.source.assetId;
  first.source.url="https://example.invalid";
  assert.throws(()=>projectCanvas(row,x=>x));
});

test("editing original footage applies trimmed intervals, duplicates, transitions, track offsets and selected caption text",async()=>{
  const {arrangeClips}=await import("../src/lib/agent/timeline.js");
  const media=(kind,durationMs)=>({kind,id:key(),assetId:key(),durationMs});
  const clips=[media("video",2500),media("video",3000)];
  const audio=[media("audio",2200),media("audio",2500)];
  const sub={source:media("subtitle"),cues:[{startMs:200,endMs:450,text:"第一句"},{startMs:460,endMs:710,text:"第二句"}]};
  const params={in0:"0.2",out0:"2.2",copy0:true,split0:"1",mute1:true,transition:"blend",overlap:".25",offset0:".4",gain0:"75",
    role1:"voice",cueIndex:2,cueText:"新字幕",cueOffset:".25"};
  const before=structuredClone({clips,audio,sub});
  const {film}=arrangeClips({},clips,audio,sub,params);
  assert.deepEqual(film.clips.map(c=>[c.startMs,c.endMs]),[[200,1200],[1200,2200],[200,2200],[0,3000]]);
  assert.equal(filmTimeline(film).durationMs,6250);
  assert.equal(film.clips.at(-1).muted,true);
  assert.equal(film.voice.source.id,audio[1].id);
  assert.equal(film.music.gain,75);
  assert.equal(film.music.offsetMs,400);
  assert.equal(film.captions.offsetMs,250);
  assert.deepEqual(film.captions.cues.map(c=>c.text),["第一句","新字幕"]);
  assert.deepEqual({clips,audio,sub},before);
  for(const bad of [{in0:3},{overlap:"2.5"},{cueIndex:8},{gain0:"101"},{split0:4}]){
    assert.throws(()=>arrangeClips({},clips,audio,sub,{...params,...bad}));
  }
});
