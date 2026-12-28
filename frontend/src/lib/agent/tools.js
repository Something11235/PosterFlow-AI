import {toolFor} from "./catalog.js";
import {textTools} from "./content.js";

export async function runTool(ctx){
  const result=await executeTool(ctx);
  if(["canvas","edit","timeline"].includes(ctx.step.tool)){
    const link=result.outputs.find(file=>file.kind==="canvas")?.project;
    const {packCanvas}=await import("./archiveCanvas.js");
    result.outputs.push(...await packCanvas(ctx,link,result.outputs.length));
  }
  return result;
}
async function executeTool(ctx){
  const id=ctx.step.tool,spec=toolFor(id);
  if(spec.paid){
    try{
      const {prepareService}=await import("./serviceCommon.js");
      const connection=prepareService(ctx);
      const handle=["ppt","canvasAI"].includes(spec.runner)?(await import("./writingService.js")).writingTool:
        spec.runner==="chat"?(await import("./chatService.js")).chatTool:
        ["image","video"].includes(spec.runner)?(await import("./mediaService.js")).mediaTool:
          (await import("./soundService.js")).soundTool;
      return {outputs:await handle(ctx,connection)};
    }catch(error){
      const failure=error instanceof Error?error:new Error("已停止。");
      if(!ctx.querying&&!ctx.submitting)failure.notSubmitted=true;
      throw failure;
    }finally{
      if((ctx.querying||ctx.submitting)&&ctx.step.source==="platform")Promise.resolve(ctx.onAccountRefresh?.()).catch(()=>{});
    }
  }
  if(ctx.step.params.bridgeId)return {outputs:await (await import("./refine.js")).refinedTool(ctx)};
  let outputs;
  switch(id){
    case "web":case "library":case "extract":case "recipe":case "role":case "brief":case "copy":case "outline":case "publish":
      outputs=await textTools(ctx);break;
    case "poster":case "chart":outputs=await (await import("./visuals.js")).visualTool(ctx);break;
    case "slides":case "document":case "table":case "pdf":case "revise":
      outputs=await (await import("./office.js")).officeTool(ctx);break;
    case "pickImage":case "slice":case "crop":case "join":case "watermark":case "probe":case "still":case "wav":case "rename":
    case "mix":case "score":case "foley":case "package":outputs=await (await import("./local.js")).localTool(ctx);break;
    case "canvas":case "workflow":outputs=await (await import("./board.js")).board(ctx);break;
    case "scene":case "game":case "interaction":case "repair":case "openStudio":
      outputs=await (await import("./interactive.js")).interactive(ctx);break;
    case "glb":case "captureStudio":case "gameSource":case "godot":
      outputs=await (await import("./studioExports.js")).studioExport(ctx);break;
    case "timeline":outputs=await (await import("./timeline.js")).editTimeline(ctx);break;
    case "edit":outputs=await (await import("./hybrid.js")).hybrid(ctx);break;
    case "beats":case "story":case "shot":case "spatial":case "inspect":case "render":case "cover":case "captions":
      outputs=await (await import("./director.js")).director(ctx);break;
    default:throw new Error("此工具当前不可用，请调整方案。");
  }
  return {outputs};
}
export async function checkOutputs(outputs,{signal,step}){
  if(!Array.isArray(outputs)||!outputs.length)throw new Error("未取得有效产物，保留之前的版本。");
  for(const file of outputs){
    signal.throwIfAborted();
    if(!toolFor(step.tool).outputs.includes(file.kind))throw new Error("工具返回了未登记的文件类型。");
    if(!file.blob?.size||!file.kind||!file.name)throw new Error("产物不完整。");
    if(file.blob.type==="application/json")JSON.parse(await file.blob.text());
    if(["text","srt"].includes(file.kind)&&!(await file.blob.text()).trim())throw new Error("内容为空。");
    if(["video","audio"].includes(file.kind)){
      const {Input,BlobSource,ALL_FORMATS}=await import("mediabunny");
      const input=new Input({source:new BlobSource(file.blob),formats:ALL_FORMATS});
      try{
        const track=file.kind==="video"?await input.getPrimaryVideoTrack():await input.getPrimaryAudioTrack();
        if(!track||!await track.canDecode())throw new Error("本设备不能播放返回的媒体，请核对格式。");
        const duration=await track.computeDuration()-await track.getFirstTimestamp();
        if(!Number.isFinite(duration)||duration<=0||file.expectedSeconds&&Math.abs(file.expectedSeconds-duration)>.09)
          throw new Error("回读片长与目标时钟不符。请检查原片及转场。");
        const size=file.kind==="video"?await track.getDisplayWidth()+" × "+await track.getDisplayHeight()+" · ":"";
        file.duration_ms=Math.round(duration*1000);
        file.note||=size+duration.toFixed(2)+" 秒";
      }finally{input.dispose();}
    }
    if(file.kind==="image"||file.kind==="frame"){
      const bitmap=await createImageBitmap(file.blob);
      if(!bitmap.width||!bitmap.height)throw new Error("无法解码图片。");
      file.note||=bitmap.width+" × "+bitmap.height;
      bitmap.close();
    }
  }
  return outputs;
}
