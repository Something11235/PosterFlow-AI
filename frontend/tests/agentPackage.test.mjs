import {test} from "node:test";
import assert from "node:assert/strict";
import {BlobWriter,TextReader,ZipWriter} from "@zip.js/zip.js/lib/zip-core-native.js";
import {portableTask,readAgent} from "../src/lib/agent/archive.js";
import {createStep,constraints} from "../src/lib/agent/plan.js";
import {digest} from "../src/lib/motion/store.js";
import {safeAgentName,uniqueAgentName} from "../src/lib/agent/store.js";

test("keep compound extensions and Windows-compatible names when saving a long user title",()=>{
  const prefix="很长的名字".repeat(55);
  assert.equal(safeAgentName("分组/CON.txt"),"_CON.txt");
  assert.equal(safeAgentName("\u0000方向\u202e校正: 文件. "),"-方向-校正- 文件");
  assert.equal(safeAgentName(".."),"文件");
  const first=safeAgentName(prefix+".png");
  const second=uniqueAgentName(first,new Set([first]));
  assert.equal(second.length,160);
  assert(second.endsWith(" (2).png"));
  assert.equal(uniqueAgentName("稿件.txt",new Set(["稿件.txt","稿件 (2).txt"])),"稿件 (3).txt");
  assert.equal(safeAgentName(prefix+".pfmotion.zip").length,160);
  assert(safeAgentName(prefix+".pfmotion.zip").endsWith(".pfmotion.zip"));
  assert(safeAgentName(prefix+".html").endsWith(".html"));
});

const pack=async(data,file)=>{
  const writer=new ZipWriter(new BlobWriter("application/zip"),{level:0,useWebWorkers:false});
  await writer.add("task.json",new TextReader(JSON.stringify(data)));
  if(file)await writer.add("content/"+file.id,new TextReader("{}"));
  return writer.close();
};

async function pending(){
  const id=crypto.randomUUID(),step=createStep("story");
  const base={id:crypto.randomUUID(),kind:"motion",hash:await digest("{}"),size:2,name:"分镜.json",
    mime:"application/json",version:1,internal:true,taskId:id,stepId:step.id,project:{id:crypto.randomUUID()}};
  step.params={edit:"第三镜改成特写",previous:base};
  const data=portableTask({id,steps:[step],version:2,title:"修订",goal:"保留配乐",assets:[],
    policy:constraints(""),events:[],spent:0,status:"ready"});
  return {data,base};
}

test("a pending edit retains the original motion digest without exposing old local handles",async()=>{
  const {data,base}=await pending();
  const {editSource,params,outputs}=data.steps[0];
  assert.equal(editSource.hash,base.hash);
  assert.equal(editSource.project,undefined);
  assert.equal(editSource.taskId,undefined);
  assert.equal(params.previous,undefined);
  assert.deepEqual(outputs,[]);
  const restored=await readAgent(await pack(data,base));
  assert.equal(restored.blobs.get(base.id).size,2);
  await assert.rejects(readAgent(await pack(data)),/工程包/);
});

test("reject inconsistent versions, malformed file fields and mismatched contents",async()=>{
  for(const change of [{version:2},{hash:"0".repeat(64)},{origin:{}},{duration_ms:-1},{name:".."},
    {name:"未交付.html"},{mime:["application/json"]},{kind:"image"},{internal:false}]){
    const {data,base}=await pending();
    Object.assign(data.steps[0].editSource,change);
    await assert.rejects(readAgent(await pack(data,base)),/工程包/);
  }
});
