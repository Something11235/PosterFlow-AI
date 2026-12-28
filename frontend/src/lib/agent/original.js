import {toolFor} from "./catalog.js";
import {agentRequest} from "./server.js";
import {checkOutputs,runTool} from "./tools.js";
import {digest} from "../motion/store.js";

export function canReadOriginal(step){
  return !!step.sent&&step.source==="platform"&&step.receipt?.status!=="failed"&&
    !["dialogue","sceneAI","gameAI","pageAI","pptMotion","pptRevise","pptEdit","pptCompose","pptPage"].includes(step.tool)&&!step.approval;
}

// Checkpoints intentionally omit prompts, attachments and credentials. Reuse the
// platform's read-only path. Do not synthesize a missing file or create a job.
export async function readOriginal(props,state,s,signal){
  if(!canReadOriginal(s)||!state.steps.includes(s))throw new Error("此步骤需要原工程与会话。");
  const step={...s,params:{},label:toolFor(s.tool).name};
  const ctx={...props,step,task:state,signal,querying:true,queryOnly:true,report:()=>{},inputs:[],refs:[]};
  let outputs,issue;
  try{outputs=await checkOutputs((await runTool(ctx)).outputs,ctx);}
  catch(error){issue=error;}
  signal.throwIfAborted();
  const task=s.receipt?state:(await agentRequest(props.authHeaders,"/"+state.id,
    {action:"receipt",version:state.version,id:s.id,rid:s.rid})).task;
  const checked=task.steps.find(item=>item.rid===s.rid);
  if(checked?.receipt?.status!=="completed")return {task,files:[]};
  if(issue)throw issue;
  const files=[];
  for(const file of outputs){
    const hash=await digest(file.blob);
    if(s.outputs.length&&!s.outputs.some(o=>o.kind===file.kind&&o.size===file.blob.size&&o.hash===hash))
      throw new Error("服务端返回的文件与已保存版本不一致。请使用原工程包核对。");
    files.push(file);
  }
  return {task,files};
}
