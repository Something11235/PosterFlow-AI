import {test} from "node:test";
import assert from "node:assert/strict";
import {unzipSync,zipSync,strToU8} from "fflate";
import {planMotion,DEMO_BRIEF} from "../src/lib/motion/plan.js";
import {timeline} from "../src/lib/motion/clock.js";
import {validateMotion,patchMotion} from "../src/lib/motion/document.js";
import {editMotionShots,manualTiming,requestedShots,sourceCuts} from "../src/lib/motion/sequence.js";
import {motionArchive,readArchive} from "../src/lib/motion/archive.js";
import {renderKey} from "../src/lib/motion/render.js";

const legacy={source:"ctx.fillRect(t,progress,w,h);",fps:30,ratio:"16:9",duration:9.5,bpm:126,music:"none"};
const film=()=>planMotion({legacy,analysis:{offset:.12,accents:[.12,3.5,8]},shotCount:3,markers:[55,213]});

test("explicit counts apply only to a number of shots, not durations, products or an ordinal",()=>{
  for(const [s,n] of [["剪成八个镜头",8],["共三十二镜",32],["做 ４ 个分镜",4],["分成三镜。",3],
    ["第十二镜改成近景",6],["澄音 H1 · 30 秒",6],["镜头 12，最后一镜",6],["第三个镜头",6],["第 7 镜，整片共 11 镜",11],["每一镜 2 秒，做成 8 个镜头",8]])assert.equal(requestedShots(s),n,s);
  assert.equal(planMotion({prompt:"风声",instructions:"做成八个镜头"}).order.length,8);
  for(const n of [0,-1,1.5,33,1e9])assert.throws(()=>planMotion({prompt:DEMO_BRIEF,shotCount:n}),/镜头数量/);
});

test("all 1–32 shot lengths stay contiguous, with no premature end card or fractional drift",()=>{
  for(const fps of [30,60])for(let count=1;count<=32;count++){
    for(const seconds of [5,23.4,120]){
      const doc=planMotion({prompt:DEMO_BRIEF,shotCount:count,fps,seconds,analysis:{accents:[.15,.17,.2,3.999]}});
      const tl=timeline(doc);
      assert.equal(tl.clips.length,count);
      assert.equal(tl.frames,Math.round(fps*seconds));
      assert.ok(tl.clips.every((clip,i)=>clip.end>clip.start&&clip.start===(tl.clips[i-1]?.end??0)));
      assert.deepEqual(doc.order.filter(key=>doc.shots[key].goal==="落版"),[doc.order.at(-1)]);
    }
  }
});

test("manual scenes preserve title, image, notes, custom durations and intentionally empty copy",()=>{
  const key="1".repeat(64);
  const customShots=[{title:"初见",asset:key,seconds:"2.55",picture:"远景，俯拍"},{caption:"窗外的风景"},{}];
  const timing=manualTiming(3,9,60,customShots);
  assert.deepEqual(timing.cuts,[0,153,333,513]);
  const d=planMotion({customShots,seconds:9,assets:{[key]:{size:128,name:"第一镜",type:"image"}},analysis:{accents:[3.16]}});
  const [a,b,c]=d.order.map(id=>d.shots[id]);
  assert.equal(d.brief.name,"我的分镜");
  assert.equal(a.engine,"image");assert.equal(a.frames,153);
  assert.equal(a.title,"初见");assert.equal(a.picture,"远景，俯拍");
  assert.equal(b.caption,"窗外的风景");assert.equal(b.frames,180);
  assert.equal(c.title,"");assert.equal(c.caption,"");assert.equal(c.asset,"");
  assert.throws(()=>manualTiming(1,9,60,[{seconds:0}]),/第 1 镜/);
  assert.throws(()=>planMotion({customShots:[{seconds:3}]}),/时长/);
});

test("editing order is immutable, versioned, independent of audio and guarded by locks and limits",()=>{
  const before=film(),id=before.order[0];
  const added=editMotionShots(before,id,"add");
  assert.equal(added.doc.order[1],added.id);
  assert.equal(added.doc.shots[added.id].code,"");
  assert.equal(added.doc.shots[added.id].sourceRange,undefined);
  const copy=editMotionShots(added.doc,id,"copy");
  assert.equal(copy.doc.order.length,5);assert.equal(copy.doc.parent,2);
  assert.equal(copy.doc.order[1],copy.id);assert.notEqual(copy.id,id);
  assert.notEqual(copy.doc.shots[id].images,copy.doc.shots[copy.id].images);
  assert.deepEqual(copy.doc.shots[id].sourceRange,copy.doc.shots[copy.id].sourceRange);
  const next=editMotionShots(copy.doc,copy.id,"remove");
  assert.equal(next.id,added.id);assert.deepEqual(next.doc.order,added.doc.order);
  assert.deepEqual(next.doc.tracks,before.tracks);
  assert.equal(before.order.length,3);
  const locked=patchMotion(before,{id:before.order[1],patch:{locked:true}});
  assert.throws(()=>editMotionShots(locked,id,"copy"),/锁定/);
  assert.throws(()=>editMotionShots(locked,locked.order[1],"remove"),/解锁/);
  const shortest=planMotion({prompt:"我",seconds:5,shotCount:2});
  assert.throws(()=>editMotionShots(shortest,shortest.order[0],"remove"),/5 秒/);
  for(const [count,seconds,action] of [[1,5,"remove"],[1,120,"copy"],[32,45,"add"]]){
    const d=planMotion({prompt:"我",seconds,shotCount:count});
    assert.throws(()=>editMotionShots(d,d.order[0],action));
  }
});

test("source timing stays intact on recut, retiming, reordering, patch and project archive",async()=>{
  const d=film(),[first,second,third]=d.order;
  assert.deepEqual(d.order.map(k=>d.shots[k].frames),[55,158,72]);
  assert.deepEqual(d.shots[second].sourceRange,{start:55,end:213});
  assert.equal(d.sourceFilm.duration,legacy.duration);
  assert.equal(d.sourceFilm.offset,.12);
  assert.deepEqual(d.sourceFilm.accents,[.12,3.5,8]);
  assert.deepEqual(d.order.map(k=>d.shots[k].transition),["cut","cut","cut"]);
  const changed=patchMotion(d,{order:[third,first,second],id:second,patch:{frames:100,caption:"选中的镜头"}});
  assert.deepEqual(changed.shots[second].sourceRange,d.shots[second].sourceRange);
  const replace=patchMotion(changed,{id:second,patch:{code:"ctx.clearRect(0,0,w,h);"}});
  assert.equal(replace.shots[second].sourceRange,undefined);
  assert.deepEqual(replace.shots[first],d.shots[first]);
  const changedSource={...d,sourceFilm:{...d.sourceFilm,code:"ctx.fillRect(0,0,w,h)"}};
  const clip=timeline(d).clips[0];
  assert.notEqual(await renderKey(d,clip,432),await renderKey(changedSource,clip,432));
  const blob=await motionArchive("guest",changed);
  assert.deepEqual((await readArchive(blob)).doc,changed);
  const files=unzipSync(new Uint8Array(await blob.arrayBuffer()));
  assert.equal(Object.values(files).filter(file=>new TextDecoder().decode(file).includes("ctx.fillRect")).length,1);
  files["original.json"]=strToU8("{}");
  await assert.rejects(()=>readArchive(new Blob([zipSync(files,{level:0})])),/变化/);
});

test("malformed ranges or clips never get sent to the drawing worker",()=>{
  for(const cuts of [[0,110],[110,110],[99,111,122],[3.5,105],[3,NaN],[65,285]])assert.throws(()=>sourceCuts(3,9.5,30,cuts));
  const d=film(),id=d.order[0];
  for(const sourceFilm of [null,{...d.sourceFilm,accents:[Infinity]},{...d.sourceFilm,duration:1},{...d.sourceFilm,code:" "}]){
    assert.throws(()=>validateMotion({...d,sourceFilm}));
  }
  for(const patch of [{sourceRange:{start:1,end:1}},{sourceRange:{start:-1,end:30}},{sourceRange:{start:1,end:400}},
    {sourceRange:{start:0,end:8.5}},{engine:"vector"},{code:"different"}]){
    assert.throws(()=>validateMotion({...d,shots:{...d.shots,[id]:{...d.shots[id],...patch}}}));
  }
});
