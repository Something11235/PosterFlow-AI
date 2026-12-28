import test from "node:test";
import assert from "node:assert/strict";
import {
  appendFilmSources, undoFilm, setFilmClip, splitFilmClip, duplicateFilmClip, setFilmTransition, filmAt, filmTimeline,
  addFilmSound, filmSounds, editFilmSound, muteFilmRole, editFilmCues, filmSrt, offsetFilmCues, parseFilmSrt, setFilmTrack,
} from "../src/lib/canvasFilm.js";

const source=(name,kind="video",durationMs=3000)=>({assetId:name,id:name,title:name,kind,durationMs});
const initial=()=>appendFilmSources({},[source("a"),source("b")]);

test("split and undo preserve source offsets, identities and duration, a muted copy is independent",()=>{
  let p=initial();
  const id=p.film.clips[0].id;
  p=setFilmClip(p,id,{startMs:200,endMs:2800});
  const split=splitFilmClip(p,id,1250);
  assert.equal(split.film.clips[0].endMs,1450);
  assert.equal(split.film.clips[1].startMs,1450);
  assert.equal(filmTimeline(split.film).durationMs,5600);
  assert.deepEqual(undoFilm(split).film,p.film);
  let copy=duplicateFilmClip(p,id);
  copy=setFilmClip(copy,copy.film.clips[1].id,{muted:true});
  assert(!copy.film.clips[0].muted);
  assert(copy.film.clips[1].muted);
  assert.throws(()=>splitFilmClip(p,id,2600),/播放头/);
});

test("no three-way blends and half-open time conversion for all transitions",()=>{
  for(const kind of ["blend","dip","slide"]){
    let p=initial();
    const id=p.film.clips[0].id;
    p=setFilmTransition(p,id,kind,500);
    const tl=filmTimeline(p.film);
    assert.equal(tl.durationMs,5500);
    assert.equal(filmAt(tl,2499).active.length,1);
    assert.equal(filmAt(tl,2750).mix,.5);
    assert.equal(filmAt(tl,3000).active.length,1);
    assert.equal(filmAt(tl,5500).active.length,0);
    assert.throws(()=>splitFilmClip(p,id,2700),/转场/);
    const split=splitFilmClip(p,id,2400);
    assert.equal(filmTimeline(split.film).durationMs,5500);
    assert.throws(()=>setFilmTransition(split,id,kind,2000),/转场/);
  }
});

test("independent stacked clips, track mute, source trims and edited subtitles round-trip",()=>{
  let p=initial();
  for(const role of ["voice","music"])for(let n=0;n<2;n++)p=addFilmSound(p,role,source(role+n,"audio",1600));
  const [first,second]=filmSounds(p.film,"music");
  assert.equal(second.offsetMs,1600);
  p=editFilmSound(p,second.id,{gain:23,offsetMs:750,startMs:40,endMs:1300});
  p=muteFilmRole(p,"voice",true);
  assert.deepEqual(filmSounds(p.film).map(m=>m.silent),[true,true,false,false]);
  assert.equal(filmSounds(p.film,"music")[0].gain,first.gain);
  p=editFilmSound(p,first.id,null);
  assert.equal(filmSounds(p.film,"music")[0].offsetMs,750);
  p=setFilmTrack(p,"captions",{source:source("s","subtitle"),offsetMs:50});
  p=editFilmCues(p,"s",[{startMs:1200,endMs:2000,text:"新的一句"}]);
  p=setFilmTrack(p,"captions",{offsetMs:350});
  const cues=offsetFilmCues(p.film.captions.cues,p.film.captions.offsetMs);
  assert.deepEqual(parseFilmSrt(filmSrt(cues)),[{startMs:1550,endMs:2350,text:"新的一句"}]);
  assert.throws(()=>editFilmCues(p,"s",[{startMs:1200,endMs:1000,text:"先后"}]),/第 1/);
});
