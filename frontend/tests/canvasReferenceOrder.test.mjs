import test from "node:test";
import assert from "node:assert/strict";
import {referenceLayout, editReferenceOrder, sourceStatus} from "../src/lib/canvasReferenceOrder.js";
import {canvasGenerationSettings, submitCanvasGeneration} from "../src/lib/creationCanvasGeneration.js";
import {incomingNodes, newCanvasNode, placeCanvasNode, canvasNodeBox} from "../src/components/creationCanvasLayout.js";
import {KLING45} from "../src/lib/kling45.js";
import {SEEDANCE26} from "../src/lib/seedance25.js";
import {MUSE_VIDEO} from "../src/lib/museVideo.js";
import {FLUX3} from "../src/lib/flux3.js";

const context={authenticated:true, authHeaders:{Authorization:"Bearer test"}};
function graph(model=KLING45, ids=["still","art"], params={}) {
  const nodes=[
    {id:"still",type:"frame",assetId:"frame-png"}, {id:"art",type:"image"}, {id:"art2",type:"image"},
    {id:"prompt",type:"prompt",text:"文字"}, {id:"music",type:"reference",assetKind:"audio"},
    {id:"pic",type:"reference",assetId:"portrait"}, {id:"clip",type:"reference",assetKind:"video"},
    {id:"v",type:"video",model,params}, {id:"other",type:"video"},
  ].map((n,i)=>({...newCanvasNode(n.type,i*310,20),...n}));
  const edges=ids.map((from,i)=>({id:"wire"+i,from,to:"v"}));
  edges.splice(1,0,{id:"p",from:"prompt",to:"v"},{id:"shared",from:"still",to:"other"});
  return {id:"p",nodes,edges};
}
const target=p=>p.nodes.find(n=>n.id==="v");
const settings=p=>canvasGenerationSettings({kind:target(p).type,model:target(p).model,params:target(p).params,context});
const layout=p=>referenceLayout(settings(p),incomingNodes(p,"v"));
const edit=(p,op,upload)=>editReferenceOrder(p,"v",{stamp:layout(p).stamp,...op},context,upload);
const order=p=>layout(p).items.map(s=>s.node.id);
const move=(p,index,to)=>edit(p,{action:"move",index,to});
const assign=(p,index,sourceId)=>edit(p,{action:"assign",index,sourceId});

test("Kling switches an unfinished image and an extracted tail without touching prompt or fan-out",()=>{
  const a=graph(),b=move(a,0,1);
  assert.equal(layout(b).pair,true);
  assert.deepEqual(layout(b).slots.map(s=>[s.label,s.node.id]),[["首帧","art"],["尾帧","still"]]);
  assert.equal(sourceStatus(layout(b).items[0].node),"等待生图");
  assert.equal(sourceStatus(layout(b).items[1].node,new Map([["still","请重新提取尾帧"]])),"请重新提取尾帧");
  assert.deepEqual(b.edges.slice(1,3),a.edges.slice(1,3));
  assert.deepEqual(order(a),["still","art"]);
  assert.deepEqual(order(JSON.parse(JSON.stringify(b))),["art","still"]);
  assert.deepEqual(assign(b,0,"still").edges,a.edges);
  assert.deepEqual(order(assign(a,0,"art2")),["art2","art"]);
  assert.equal(b.nodes,a.nodes);
});

test("number images independently of audio, and only move the destination's image edges",()=>{
  const a=graph(SEEDANCE26,["still","music","art","art2"]),b=move(a,2,0);
  assert.equal(layout(b).pair,false);
  assert.deepEqual(layout(b).slots.map(s=>s.label),["图 1","音频 1","图 2","图 3"]);
  assert.deepEqual(order(b),["art2","music","still","art"]);
  assert.deepEqual(b.edges.filter(e=>["shared","p","wire1"].includes(e.id)),a.edges.slice(1,4));
  assert.deepEqual(order(edit(b,{action:"remove",index:1})),["art2","music","art"]);
  assert.throws(()=>edit(b,{action:"mode",mode:"frames"}),/不支持/);
});

test("picking the tail deliberately enables paired mode, general connections stay references",()=>{
  const a=graph(SEEDANCE26,["still"]),pair=assign(a,1,"art");
  assert.equal(layout(a).auto,true);
  assert.equal(target(pair).params.imageMode,"frames");
  assert.deepEqual(layout(pair).items.map(s=>s.role),["first_frame","last_frame"]);
  assert.equal(layout(graph(SEEDANCE26)).pair,false);
  assert.equal(layout(edit(pair,{action:"mode",mode:"reference"})).pair,false);
  assert.equal(layout(graph(MUSE_VIDEO,["still"])).pair,false);
  assert.equal(layout(graph(FLUX3)).pair,false);
  assert.throws(()=>assign(a,1,"still"),/已连接/);
});

test("slot upload adds a new node, preserving both the old source and its other wires",()=>{
  const a=graph(),b=edit(a,{action:"assign",index:0},{assetId:"new",metadata:{assetKind:"image",filename:"cat.jpg"}});
  assert.equal(b.nodes.length,a.nodes.length+1);
  assert.equal(b.nodes.at(-1).assetId,"new");
  assert.deepEqual(order(b),[b.nodes.at(-1).id,"art"]);
  assert.equal(b.edges.find(e=>e.id==="shared").from,"still");
  assert.throws(()=>edit(a,{action:"assign",index:1},{assetId:"film",metadata:{assetKind:"video"}}),/图片/);
  assert.throws(()=>assign(a,1,"music"),/图片/);
  assert.throws(()=>assign(a,1,"clip"),/图片/);
  assert.throws(()=>assign(a,2,"pic"),/最多|首尾帧/);
  assert.throws(()=>assign(graph(KLING45,[]),1,"pic"),/先选择首帧/);
});

test("reject stale changes, running nodes and cycles even on replacement",()=>{
  const a=graph(),b=move(a,0,1);
  assert.throws(()=>edit(b,{action:"assign",index:0,sourceId:"pic",stamp:layout(a).stamp}),/已变化/);
  a.edges.push({from:"v",to:"art2",id:"loop"});
  assert.throws(()=>assign(a,0,"art2"),/流回/);
  target(a).run={status:"pending"};
  assert.throws(()=>move(a,0,1),/任务结束/);
});

test("a generated image receives ordered images without first/last frame roles",()=>{
  const a=graph(SEEDANCE26,["still","pic"]);
  Object.assign(target(a),{type:"image",model:undefined});
  assert.deepEqual(layout(move(a,1,0)).items.map(s=>[s.label,s.node.id]),[["图 1","pic"],["图 2","still"]]);
});

test("video requests send exactly the displayed images and roles in order",async t=>{
  const calls=[];
  const requestId=crypto.randomUUID();
  t.mock.method(globalThis,"fetch",async (url,init)=>{
    const body=JSON.parse(init.body);
    if (url.endsWith("/references/import-url")) {
      const receipt=body.url.split("/").at(-1);
      return Response.json({reference:{id:receipt,receipt,kind:"image",width:800,height:600,size:1024}});
    }
    assert.equal(url,"/api/video/generations");
    calls.push(body.references);
    return Response.json({job:{status:"processing",operation:"generate",request_id:requestId,provider_task_id:"task-1"}});
  });
  for(const p of [move(graph(),0,1),move(graph(SEEDANCE26,["still","pic","art"]),2,0)]) {
    const references=order(p).map(id=>({url:"https://media.example.test/"+id+".jpg"}));
    const result=await submitCanvasGeneration({...settings(p),requestId,context,prompt:"海面日出",references});
    assert.equal(result.status,"pending",result.message);
  }
  assert.deepEqual(calls[0],[{receipt:"art.jpg",role:"first_frame"},{receipt:"still.jpg",role:"last_frame"}]);
  assert.deepEqual(calls[1],[{receipt:"art.jpg"},{receipt:"still.jpg"},{receipt:"pic.jpg"}]);
});

test("toolbar additions on a compact canvas leave the side ports accessible",()=>{
  const nodes=[],view={x:0,y:0,k:1};
  for(const type of ["reference","frame","image","video","image"]) {
    const node=placeCanvasNode(nodes,newCanvasNode(type,48,155),view,320,480);
    const box=canvasNodeBox(node);
    for(const other of nodes.map(canvasNodeBox)) {
      assert.ok(Math.abs(box.x-other.x)>=250 || box.y>=other.y+other.height+16 || other.y>=box.y+box.height+16);
    }
    nodes.push(node);
  }
});
