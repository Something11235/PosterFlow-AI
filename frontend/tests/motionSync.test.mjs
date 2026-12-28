import assert from "node:assert/strict";
import {test} from "node:test";
import {measuredRhythm,soundAt,nearestMotionBeat} from "../src/lib/motion/audio.js";
import {frameAt,frameSample,musicCuts,sampleAt} from "../src/lib/motion/clock.js";

// Short non-tonal diagnostic impulses. These need neither a music file nor Web Audio.
function impulses(marks,{duration=30,reverse=false}={}){
  const sampleRate=48000,length=sampleAt(duration);
  const left=new Float32Array(length),right=new Float32Array(length);
  for(const mark of marks){
    for(let i=0;i<192;i++){
      const at=sampleAt(mark)+i;
      if(at>=length)break;
      left[at]=(i%2?1:-1)*.65*(1-i/192);
      right[at]=reverse?-left[at]:left[at];
    }
  }
  return {sampleRate,length,duration,numberOfChannels:2,getChannelData:c=>c?right:left};
}

test("fixed 120 BPM pulses stay on the absolute 60 Hz clock and a silent gap stays empty",()=>{
  const marks=Array.from({length:60},(_,i)=>i/2).filter(t=>t<10||t>=20);
  const features=measuredRhythm(impulses(marks),120);
  assert.deepEqual(features.events,marks);
  for(const t of marks){
    const frame=nearestMotionBeat(features,frameAt(t,60),60);
    assert.equal(frameSample(frame,60),sampleAt(t));
    assert.equal(soundAt(features,t).attack,1);
  }
  assert.equal(soundAt(features,15).attack,0);
  const irregular=[0,.25,.5,1.5,1.75,2];
  const recovered=measuredRhythm(impulses(irregular,{duration:3}),240);
  assert.deepEqual(recovered.events,irregular);
  assert.deepEqual(recovered.accents,[0,2]);
  assert.deepEqual(measuredRhythm(impulses([],{duration:1}),120).events,[]);
});

test("tempo changes and opposite stereo phase preserve start, middle, end and cut timing",()=>{
  const marks=[0.002,0.495,1.018,4.918,10.111,14.743,15.066,15.437,20.337,24.984,28.881,29.34,29.986];
  const normal=measuredRhythm(impulses(marks));
  const wide=measuredRhythm(impulses(marks,{reverse:true}));
  assert.equal(wide.silent,false);
  assert.deepEqual(wide.events,normal.events);
  assert.equal(wide.events.length,marks.length);
  for(const t of marks){
    const at=nearestMotionBeat(wide,frameAt(t,60),60);
    assert.equal(at,Math.round(t*60),"onset "+t+" -> frame "+at);
    assert(soundAt(wide,at/60).attack>.75);
  }
  const cuts=musicCuts([0,5,10,15,20,25,30],wide.accents,60);
  for(const [index,time] of [4.918,10.111,15.066,20.337,24.984].entries())
    assert(Math.abs(cuts[index+1]-time*60)<=1,"cut "+index);
});
