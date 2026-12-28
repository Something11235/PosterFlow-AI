import {createPptPresentation,accessPptProject,requestPpt} from "../pptProject.js";
import {exportPptFile} from "../pptFiles.js";
import {importOriginalPpt,exportOriginalPpt} from "../pptOriginal.js";
import {startPptRegeneration,startPptMotion,pptStepBody,finishPptStep} from "../pptGeneration.js";
import {verifyOffice} from "./office.js";
import {textFile,jsonFile} from "./content.js";
import {dispatchHeaders,creativePrompt,pauseForQuery} from "./serviceCommon.js";

const actions={pptCoach:"chat",pptCompose:"generate",pptOutline:"outline",pptPage:"page",pptRevise:"page",pptMotion:"page",pptEdit:"edit"};
const mime="application/vnd.openxmlformats-officedocument.presentationml.presentation";
const position=n=>Math.max(0,Math.trunc(Number(n||1))-1);
async function fromOriginal(ctx,index,message){
  const {step}=ctx;
  const docs=[...await ctx.files("document"),...await ctx.files("pptx")].filter(f=>/\.pptx$/i.test(f.name));
  if(docs.length!==1||docs[0].size>24*1024*1024)throw new Error("请选择一份 24 MB 内的 PPTX 原稿。");
  const {deck,originalFile}=await importOriginalPpt(docs[0]);
  const selected=deck.slides[index];
  if(!selected)throw new Error("请核对原稿页码。");
  const project={model:step.model,deck,originalPptx:originalFile,topic:deck.title,references:[]};
  const motion=step.tool==="pptMotion";
  const pending=motion?startPptMotion(project):startPptRegeneration(project,[selected.id],message);
  if(motion){
    const target=pending.generation.targets.find(t=>t.index===index);
    if(!target)throw new Error("所选页已有动效，或没有可添加动效的元素。");
    pending.generation.targets=[target];
  }
  pending.pending={...pending.pending,id:step.rid};
  return {pending,body:pptStepBody(pending)};
}
async function input(ctx){
  const {step}=ctx;
  const index=position(step.params.page);
  const message=creativePrompt(ctx).slice(0,6000);
  if(["pptMotion","pptRevise"].includes(step.tool))return fromOriginal(ctx,index,message);
  if(step.tool==="pptEdit"){
    const deck=await ctx.data("deck");
    const slide=deck?.slides[index];
    const target=slide?.elements.filter(e=>e.type==="text")[position(step.params.textIndex)];
    if(!target)throw new Error("请选择已生成页内已有的文字框。");
    const {id,title,background}=slide;
    const selection={id,title,background,elements:[target]};
    return {deck,index,target,body:{slide:selection,element_ids:[target.id],instruction:message}};
  }
  const reference=await ctx.readText();
  const references=reference.trim()?[{name:"本次选定的参考文字",text:reference.slice(0,30000)}]:[];
  if(step.tool==="pptCoach")return {body:{message,references}};
  if(step.tool==="pptPage"){
    const outline=await ctx.data("outline");
    if(!outline?.slides[index])throw new Error("请先选择一份大纲和有效页码。");
    return {body:{topic:message,outline,page_count:outline.slides.length,page_index:index,references}};
  }
  return {body:{topic:message,references,page_count:step.params.pages||5}};
}
async function deckFiles(ctx,source,result){
  const {step}=ctx;
  let deck=result.deck,originalFile;
  if(step.tool==="pptEdit"){
    const {index,deck:base,target}=source;
    const patch=result.slide?.elements?.[0];
    if(result.slide?.id!==base.slides[index].id||result.slide.elements?.length!==1||patch?.id!==target.id||patch.type!=="text")
      throw new Error("选区编辑结果与原文字框不匹配。");
    const updated={...base.slides[index],elements:base.slides[index].elements.map(e=>e.id===target.id?{...e,...patch}:e)};
    deck={...base,slides:base.slides.map((s,i)=>i===index?updated:s)};
  }else if(source?.pending){
    const project=finishPptStep(source.pending,step.rid,result);
    if(project.pending||project.generation?.status!=="done")throw new Error("原稿返回不完整，保留修改前的文件。");
    deck=project.deck;
    originalFile=project.originalPptx;
  }else if(step.tool==="pptPage"&&result.slide){
    deck={title:result.slide.title,slides:[result.slide]};
  }
  if(!deck?.slides?.length)throw new Error("没有收到可打开的幻灯片。");
  const name=String(deck.title||"演示文稿").slice(0,64);
  const motion=step.tool==="pptMotion";
  const bytes=originalFile?await exportOriginalPpt(deck,originalFile,motion):await exportPptFile(deck);
  const file={name:name+"-"+step.label+".pptx",kind:"pptx",blob:new Blob([bytes],{type:mime}),
    note:deck.slides.length+" 页 · "+step.label,expectedPages:deck.slides.length};
  await verifyOffice(file);
  ctx.signal.throwIfAborted();
  if(!ctx.queryOnly){
    const entry=await createPptPresentation(ctx.owner,name,{deck,originalFile});
    const row=await accessPptProject(ctx.owner,prev=>({...prev,model:step.model,topic:name,
      pageCount:deck.slides.length,motionEnabled:motion,view:"preview"}),entry.activeId);
    file.project={type:"ppt",id:entry.activeId,version:row.revision};
  }
  return originalFile?[file]:[file,jsonFile(name+".json","deck",deck,{internal:true,project:file.project})];
}
export async function pptTool(ctx){
  const {step,authHeaders,signal,querying}=ctx;
  const path=actions[step.tool];
  const source=!querying||["pptRevise","pptMotion","pptEdit"].includes(step.tool)?await input(ctx):null;
  const query=()=>requestPpt("requests/"+encodeURIComponent(step.rid),authHeaders,null,null,signal);
  let result;
  if(querying)result=await query();
  else{
    const payload={...source.body,model:step.model,request_id:step.rid};
    result=await requestPpt(path,authHeaders,payload,()=>ctx.report("正在制作演示稿"),signal,()=>dispatchHeaders(ctx));
  }
  for(let n=0;result.status==="processing";n++){
    await pauseForQuery(ctx,n);
    result=await query();
  }
  if(result.request_id!==step.rid||result.model!==step.model||result.kind!==path)
    throw new Error("演示稿回执与本步请求不一致。");
  if(result.status!=="succeeded")throw new Error(result.error?.message||"演示稿未完成，请展开本步核对。");
  if(step.tool==="pptCoach")return [textFile("演示稿建议.txt",result.reply||"")];
  if(step.tool==="pptOutline"){
    const outline=result.outline;
    if(!outline?.slides?.length)throw new Error("大纲内容为空。");
    const body=outline.slides.map((s,i)=>(i+1)+". "+s.title+"\n"+s.brief).join("\n\n");
    return [textFile("演示稿大纲.txt",outline.title+"\n\n"+body),jsonFile("大纲.json","outline",outline,{internal:true})];
  }
  return deckFiles(ctx,source,result);
}
