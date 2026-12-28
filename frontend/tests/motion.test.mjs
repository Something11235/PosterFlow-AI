import test from "node:test";
import assert from "node:assert/strict";
import {zipSync,strToU8,unzipSync} from "fflate";
import {DEMO_BRIEF,planMotion} from "../src/lib/motion/plan.js";
import {patchMotion,shotFiles,explainMotionEdit,validateMotion} from "../src/lib/motion/document.js";
import {atFrame,beatAt,frameAt,frameSample,sampleAt,timeline,musicCuts} from "../src/lib/motion/clock.js";
import {motionArchive,readArchive} from "../src/lib/motion/archive.js";
import {digest} from "../src/lib/motion/store.js";
import {CINEMATIC_PRESET} from "../src/lib/cinematicPreset.js";

const sample=()=>planMotion({prompt:DEMO_BRIEF});
test("single preset asks for a product, sample timeline respects precise frame and sample boundaries",()=>{
  assert.throws(()=>planMotion({prompt:CINEMATIC_PRESET.text}),/产品/);
  const doc=sample(),tl=timeline(doc);
  assert.equal(doc.brief.claim,"把喧闹留在身后");
  assert.equal(doc.brief.audience,"每天乘地铁的年轻人");
  assert.equal(tl.frames,1800);assert.equal(tl.samples,1440000);
  assert.equal(atFrame(tl,599).id,doc.order[1]);
  assert.equal(atFrame(tl,600).id,doc.order[2]);
  assert.equal(frameAt(beatAt(1,120),60),30);
  assert.equal(frameSample(30,60),24000);
  for(let i=1;i<100;i++){
    const t=beatAt(i,123.42,.33);
    assert.ok(Math.abs(frameSample(frameAt(t,60),60)-sampleAt(t))<=400);
  }
  assert.deepEqual(musicCuts([0,5,10,15,20,25,30],[4.938,10.173,14.7,25.13],60),[0,296,610,882,1200,1508,1800]);
  assert.equal(timeline(patchMotion(doc,{settings:{fps:30}})).frames,900);
});
test("only the selected file changes and locked fields stay locked",async()=>{
  const initial=patchMotion(sample(),{track:"score",patch:{locked:true}});
  const {doc}=explainMotionEdit(initial,"只将第三镜的产品颜色改为金色",initial.order[2]);
  const files=shotFiles(doc),base=shotFiles(initial);
  for(const [i,id] of doc.order.entries())assert.equal(await digest(files.shots[id])===await digest(base.shots[id]),i!==2);
  assert.deepEqual(doc.tracks,initial.tracks);
  assert.equal(doc.parent,initial.version);
  assert.throws(()=>patchMotion(doc,{track:"score",patch:{gain:0}}),/锁定/);
  const lock=patchMotion(doc,{id:doc.order[2],patch:{locked:true}});
  assert.throws(()=>explainMotionEdit(lock,"第三镜改为特写"),/解锁/);
  assert.throws(()=>validateMotion({...doc,order:["constructor"]}));
});
test("portable bundle includes no credentials or history, checks content and legacy source",async()=>{
  const doc=sample();
  const blob=await motionArchive("guest",{...doc,session:"private",apiKey:"private"});
  const data=await readArchive(blob);
  assert.deepEqual(data.doc,doc);
  const map=unzipSync(new Uint8Array(await blob.arrayBuffer()));
  assert.ok(!new TextDecoder().decode(map["manifest.json"]).includes("private"));
  map["shots/"+doc.order[1]+".json"]=strToU8("{}");
  await assert.rejects(()=>readArchive(new Blob([zipSync(map,{level:0})])),/变化/);
  const legacy={fps:30,duration:5,ratio:"1:1",source:"ctx.fillRect(0,0,w,h)",bpm:120,music:"none"};
  const copy=planMotion({legacy});
  assert.equal(copy.shots[copy.order[0]].code,legacy.source);assert.equal(copy.order.length,1);
  assert.equal(copy.tracks.score.enabled,false);
});
