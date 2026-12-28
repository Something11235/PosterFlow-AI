import {test} from "node:test";
import assert from "node:assert/strict";
import {localName,wavBlob,imageRect} from "../src/lib/localTools.js";
import {opened,recentRows,recentState,saveRecent} from "../src/lib/recentCreations.js";
test("immutable input, portable names and crop limits",()=>{
 const used=new Set(["海报.jpg"]);
 assert.equal(localName("海报.png","JPG",used),"海报 (2).jpg");
 assert.equal(localName("海报.png","jpg",used),"海报 (3).jpg");
 assert.deepEqual(imageRect(100,50,{left:10,right:10,maximum:40}),{x:10,y:0,w:80,h:50,width:40,height:25});
 assert.throws(()=>imageRect(100,50,{left:20,right:80}),/边距/);
});
test("wave duration, channel order, 16-bit clipping",async()=>{
 const audio={numberOfChannels:2,sampleRate:48000,length:2,getChannelData:i=>i?[0,.5]:[2,-2]};
 const view=new DataView(await wavBlob(audio).arrayBuffer());
 assert.equal(view.getUint32(24,true),48000);
 assert.equal(view.getUint32(40,true),8);
 assert.deepEqual([44,46,48,50].map(i=>view.getInt16(i,true)),[32767,0,-32768,16384]);
});
test("recent projects are scoped, deduplicated, privacy setting persists and pauses",async()=>{
 const map=new Map();globalThis.localStorage={getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v)};
 const item={type:"canvas",id:"1",title:"短片",key:"sensitive",prompt:"private"};
 const next=opened(opened(recentState("A"),item,1),item,2);
 assert.equal(next.entries.length,1);assert.ok(!JSON.stringify(next).includes("private"));
 saveRecent("A",{...next,hidden:true});
 assert.deepEqual(await recentRows("A",recentState("A")),[]);
 assert.equal(recentState("B").entries.length,0);
 assert.equal(opened(recentState("A"),{...item,id:"2"},3).entries.length,1);
});
