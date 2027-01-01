import test from "node:test";
import assert from "node:assert/strict";
import { connectCanvasNodes as connect } from "../src/lib/creationCanvasProject.js";
import { canvasBatchDownloads } from "../src/lib/creationCanvasDownloads.js";
import { shareWorkflow, restoreWorkflow } from "../src/lib/canvasWorkflow.js";
import { frameInput, saveFrame, needsFrameUpdate, setCanvasReference, framesToPrepare } from "../src/lib/creationCanvasFrames.js";
import { canvasInputInfo } from "../src/lib/creationCanvasMedia.js";

const project = () => ({nodes:[
  {id:"file",type:"reference",title:"参考素材",assetKind:"video",assetId:"clip-1",filename:"original.mp4"},
  {id:"f",type:"frame",title:"提取尾帧"},
  {id:"blank",type:"reference",title:"参考素材"},
  {id:"v",type:"video"},
  {id:"g",type:"image"},
  {id:"a",type:"audio"},
],edges:[]});
const node = (p,id)=>p.nodes.find(n=>n.id===id);

test("a local video's tail feeds multiple generators as a still, no intermediate reference required",()=>{
  let p=connect(project(),"file","f");
  assert.deepEqual(framesToPrepare(p,"file",{consumersOnly:true}),[]);
  for(const to of ["v","g","a"]) p=connect(p,"f",to);
  assert.deepEqual(framesToPrepare(p,"file"),[node(p,"f")]);
  assert.deepEqual(framesToPrepare(p,"f"),[node(p,"f")]);
  const q=saveFrame(p,"f",frameInput(p,"f"),"still-1");
  const output=node(q,"f");
  assert.equal(needsFrameUpdate(q,output),false);
  assert.equal(output.sourceNodeId,"file");
  assert.equal(output.sourceAssetId,"clip-1");
  assert.equal(canvasInputInfo(output).kind,"image");
  assert.equal(node(p,"f").assetId,undefined);
  assert.equal(canvasBatchDownloads(q).filter(d=>d.assetId==="still-1").length,1);
  assert.deepEqual(framesToPrepare(q,"file"),[]);
  assert.throws(()=>connect(q,"v","f"),/一段视频/);
  assert.throws(()=>connect(q,"f","file"),/不匹配/);
  const graph=shareWorkflow(q);
  assert.doesNotMatch(JSON.stringify(graph),/original\.mp4|clip-1|still-1|assetId/);
  const copy=restoreWorkflow(graph);
  assert.equal(copy.edges.length,4);
  assert.ok(copy.nodes.every(n=>!n.assetId&&!n.url));
});

test("wiring through the same uploaded video replaces only its unusable starter image input",()=>{
  const original = connect(connect(project(),"blank","g"),"file","f");
  original.edges.unshift({id:"starter",from:"file",to:"g"});
  const viaFrame=connect(original,"f","g");
  assert.deepEqual(viaFrame.edges.map(e=>[e.from,e.to]),[["f","g"],["blank","g"],["file","f"]]);
  assert.equal(original.edges[0].from,"file");
  const video=connect(connect(viaFrame,"file","v"),"f","v");
  assert.equal(video.edges.filter(e=>e.to==="v").length,2);
});

test("blank nodes can be connected first, non-video files are rejected without replacing the input",()=>{
  const q=connect(project(),"blank","f");
  assert.deepEqual(framesToPrepare(q,"blank"),[]);
  assert.throws(()=>frameInput(q,"f"),/上传一段视频/);
  for(const assetKind of ["image","audio","document",undefined]){
    const p=project();
    node(p,"file").assetKind=assetKind;
    assert.throws(()=>connect(p,"file","f"),/视频/);
    assert.throws(()=>setCanvasReference(q,"blank",{assetKind},"new"),/视频/);
  }
  const r=setCanvasReference(q,"blank",{assetKind:"video",duration_ms:2000},"new");
  assert.deepEqual(framesToPrepare(r,"blank"),[node(r,"f")]);
});

test("same filename replacement, removal and rewiring invalidate both stale output and late saves",()=>{
  const p=connect(project(),"file","f");
  const original=frameInput(p,"f");
  const q=saveFrame(p,"f",original,"still-1");
  const replaced=setCanvasReference(q,"file",{assetKind:"video",filename:"original.mp4"},"clip-2");
  const detached={...q,edges:[]};
  const video=connect(detached,"v","f");
  node(video,"v").run={status:"completed",requestId:"run-1"};
  for (const changed of [replaced,detached,video]){
    assert(needsFrameUpdate(changed,node(changed,"f")));
    assert.throws(()=>saveFrame(changed,"f",original,"late"),/变化/);
    assert(!canvasBatchDownloads(changed).some(d=>d.assetId==="still-1"));
  }
  const generated=saveFrame(video,"f",frameInput(video,"f"),"still-2");
  assert(!needsFrameUpdate(generated,node(generated,"f")));
  assert.equal(node(generated,"f").sourceAssetId,undefined);
  assert.equal(node(generated,"f").sourceRequestId,"run-1");
  node(generated,"v").run={status:"completed",requestId:"run-2"};
  assert(needsFrameUpdate(generated,node(generated,"f")));
});
