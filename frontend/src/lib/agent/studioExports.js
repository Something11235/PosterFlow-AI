import {isFree} from "../spatial/source.js";
import {trialProject} from "../spatial/trial.js";
import {selectedStudio} from "./studioSource.js";

async function frame(kind,project,asset,signal){
  const result=await trialProject(kind,project,signal,asset);
  signal.throwIfAborted();
  if(!result.blob?.size)throw new Error(result.error||result.pause||"此作品未提供可读的画布，无法导出截图。");
  return result.blob;
}
export async function studioExport(ctx){
  const {step,signal}=ctx;
  const {draft,kind}=await selectedStudio(ctx,true);
  const {project,title}=draft;
  if(step.tool==="glb"){
    if(kind!=="3d"||project.mode==="html")throw new Error("请选择 Three.js 或结构化 3D 工程。HTML 页面不能直接导出 GLB。");
    const blob=isFree(project)?await frame(kind,project,"glb",signal):
      await (await import("../spatial/stage.js")).exportModel(project);
    const header=new DataView(await blob.slice(0,20).arrayBuffer());
    if(header.byteLength!==20||header.getUint32(0,true)!==0x46546c67||header.getUint32(4,true)!==2||
       header.getUint32(8,true)!==blob.size||header.getUint32(16,true)!==0x4e4f534a)
      throw new Error("三维模型回读失败。");
    const size=header.getUint32(12,true);
    if(size>blob.size-20||size>16*1024*1024)throw new Error("模型描述过大。");
    const data=JSON.parse(await blob.slice(20,20+size).text());
    if(!data.meshes?.length||data.asset?.version!=="2.0"||[...data.images||[],...data.buffers||[]].some(v=>v.uri&&!v.uri.startsWith("data:")))
      throw new Error("模型数据不完整，请检查物体与贴图。");
    return [{name:title+".glb",blob,kind:"glb",note:data.meshes.length+" 组网格 · GLB 2.0 · 仅可见模型"}];
  }
  if(step.tool==="captureStudio")return [{name:title+"-截图.png",kind:"image",blob:await frame(kind,project,"png",signal)}];
  if(kind!=="game")throw new Error("请选择游戏工程。");
  const web=step.tool==="gameSource";
  if(web!==isFree(project))throw new Error(web?"网页源码需要 HTML 游戏工程。":"Godot 导出使用结构化关卡，请改选对应工程。");
  const blob=web?(await import("../spatial/gameArchive.js")).gameArchive(project):
    await (await import("../spatial/godot.js")).packGodot(draft);
  signal.throwIfAborted();
  const {unzipSync}=await import("fflate");
  const zip=unzipSync(new Uint8Array(await blob.arrayBuffer()));
  const required=web?["index.html",...(project.files||[]).map(f=>f.name)]:["project.godot","Main.gd","Main.tscn","game.json"];
  if(required.some(name=>!zip[name]?.length))throw new Error("工程包文件缺失。");
  return [{name:title+(web?"-网页源码":"-Godot")+".zip",kind:"zip",blob,note:Object.keys(zip).length+" 份工程文件"}];
}
