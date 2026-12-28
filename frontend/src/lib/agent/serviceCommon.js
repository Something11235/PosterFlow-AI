import {toolFor,unitLabel} from "./catalog.js";
import {readProfile} from "../serviceProfiles.js";
import {pausedModelMessage} from "../modelBadges.js";

export function currentConnection(owner,runner,context){
  if(["ppt","canvasAI","tts"].includes(runner))return {mode:"platform"};
  if(runner==="image"){
    const headers=new Headers(context.providerHeaders);
    return {mode:context.billingMode,model:headers.get("X-Provider-Model"),
      endpoint:headers.get("X-Provider-Endpoint"),key:headers.get("X-Provider-Api-Key")};
  }
  if(runner==="video"&&context.videoConnection?.mode==="own_key")return context.videoConnection;
  return readProfile(owner,runner==="tts"?"audio":runner);
}
// Persist the public origin for reconnection, never the key, query string or headers.
export function serviceHost(connection){
  try{
    const url=new URL(connection.endpoint);
    return url.protocol==="https:"&&!url.username&&!url.password?url.origin:"";
  }catch{return "";}
}
export function prepareService(ctx){
  const {step,owner,session,querying}=ctx;
  const runner=toolFor(step.tool).runner;
  if(!session?.user?.id||session.user.id!==owner||owner==="guest")throw new Error("请登录原账号后继续。");
  if(!querying){
    const paused=pausedModelMessage(step.model,step.source);
    if(paused)throw new Error(paused);
    if((step.deps.length||step.refs.length)&&!step.allowUpload)throw new Error("尚未同意发送选定资料。");
  }
  if(step.source==="own_key"){
    const profile=currentConnection(owner,runner,ctx.context);
    if(profile.mode!=="own_key"||!(profile.key||profile.apiKey)||!serviceHost(profile)||
       serviceHost(profile)!==step.params.origin||["chat","music"].includes(runner)&&(runner==="music"&&profile.model==="custom"?profile.custom_model:profile.model)!==step.model)
      throw new Error("请在原工作区重连已授权的自带 Key 服务，或新建版本重新选用服务。");
    return profile;
  }
  return null;
}
export function withinLimit(step,credits){
  if(step.source!=="platform")return;
  if(!Number.isFinite(credits)||credits<=0)throw new Error("无法读取最新报价，请稍后再试。");
  if(Math.round(credits*10000)>step.limit)
    throw new Error("需要预留 "+credits+" 积分，超过本步上限 "+unitLabel(step.limit)+"。已停止派发，请重新审价。");
}
export function dispatchHeaders(ctx){
  ctx.signal.throwIfAborted();
  if(ctx.querying||ctx.submitting)throw new Error("只允许查询原单。");
  ctx.submitting=true;
  return {"X-PosterFlow-Agent":ctx.task.id,"X-Agent-Step":ctx.step.id,"X-Agent-Version":String(ctx.task.version)};
}
export async function pauseForQuery(ctx,attempt){
  ctx.signal.throwIfAborted();
  if(ctx.queryOnly||attempt>36)throw new Error("仍在等待服务结果，请稍后用原请求号查询。");
  ctx.report("等待「"+ctx.step.label+"」原单回执");
  await new Promise((resolve,reject)=>{
    const abort=()=>{clearTimeout(timer);reject(ctx.signal.reason);};
    const timer=setTimeout(()=>{ctx.signal.removeEventListener("abort",abort);resolve();},Math.min(30000,2500*1.5**attempt));
    ctx.signal.addEventListener("abort",abort,{once:true});
  });
}
export async function boundedFiles(ctx,kind){
  const files=await ctx.files(kind);
  if(files.reduce((sum,f)=>sum+f.size,0)>toolFor(ctx.step.tool).maxBytes)
    throw new Error("要发送的资料超过 30 MB。请压缩或只选择本步需要的文件。");
  return files;
}
export const creativePrompt=({task,step,info})=>[step.params.prompt?.trim()||task.goal,step.note,info?.product&&"主题　"+info.product]
  .filter(Boolean).join("\n").trim();
