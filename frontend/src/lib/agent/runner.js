import {agentTask,putTask,readInput,readOutput,saveOutput} from "./store.js";
import {checkPlan,reserve,updateStep} from "./state.js";
import {toolFor} from "./catalog.js";
import {runTool,checkOutputs} from "./tools.js";
import {mirror} from "./server.js";
import {withAgentLock} from "./activity.js";

async function contextFor(owner,task,step,options){
  const inputs=[];
  for(const id of step.refs){
    const meta=task.assets.find(file=>file.id===id);
    if(!meta)throw new Error("附件未授权。");
    inputs.push({meta,file:await readInput(owner,meta)});
  }
  const refs=task.steps.filter(item=>step.deps.includes(item.id)).flatMap(s=>s.outputs||[])
    .filter(meta=>!["canvasData","canvasMedia"].includes(meta.kind));
  const read=meta=>readOutput(owner,meta);
  const files=async kind=>[...inputs.filter(i=>i.meta.kind===kind).map(i=>i.file),
    ...await Promise.all(refs.filter(f=>f.kind===kind).map(async meta=>{
      const blob=await read(meta);return new File([blob],meta.name,{type:blob.type});
    }))];
  const data=async kind=>{
    const meta=refs.findLast(f=>f.kind===kind);
    if(!meta)return null;
    const value=JSON.parse(await (await read(meta)).text());
    if(kind==="motion"&&meta.project?.type==="motion"&&value.id!==meta.project.id){
      value.id=meta.project.id;
      delete value.canvasId;
    }
    return value;
  };
  const readText=async()=>(await Promise.all((await files("text")).map(file=>file.text()))).join("\n").slice(0,80000);
  return {...options,owner,task,step,refs,inputs,files,read,data,readText,info:await data("brief")};
}

export async function runAgent(owner,row,options){
  const {signal,display,accept,authHeaders,session}=options;
  const run=async lock=>{
    if(!lock)throw new Error("另一个窗口正在执行这项任务，已阻止重复提交。");
    let current=await agentTask(owner,row.id);
    if(!current||current.revision!==row.revision)throw new Error("任务状态已更新，请重新打开。");
    if(current.archiveOnly)throw new Error("文件副本无法沿用原账号的付款授权。");
    // A chat receipt can only fetch the exact previously submitted step.
    // Enforce this after acquiring the task lock, before any server write.
    const lookup=options.pictureLookup??options.workLookup;
    if(options.workLookup!=null){
      const target=current.steps.find(s=>s.rid===lookup);
      if(!lookup||!current.approved||target?.source!=="platform"||target.status==="done"||
        !target.dispatched||target.sent===false||target.receipt?.status==="failed"||
        target.deps.some(id=>!current.steps.some(s=>s.id===id&&s.status==="done")))
        throw new Error("当前没有这条原单可供查询。");
    }
    if(options.pictureLookup!=null){
      const [only]=current.steps;
      if(!lookup||!current.approved||current.steps.length!==1||only.rid!==lookup||
        !only.dispatched||only.source!=="platform"||
        !["generate","reference"].includes(only.tool)||only.status==="done")
        throw new Error("这张图片没有可查询的原单。");
    }
    checkPlan(current);
    if(!current.approved&&current.steps.some(s=>!s.dispatched&&s.status!=="done"&&["image","video"].includes(toolFor(s.tool).runner))){
      const {checkMediaPlan}=await import("./serviceChoices.js");
      checkMediaPlan(current,owner,options.context);
    }
    if(current.steps.some(s=>s.approval))throw new Error("请先核对待确认的原单。");
    const server=mirror({owner,authHeaders,session});
    let chain=Promise.resolve();
    async function commit(change,event){
      const pending=chain.then(async()=>{
        const next=change(current);
        const persist=async value=>{current=await putTask(owner,value);accept(current);};
        if(event?.action==="complete"){
          await persist(next);
          if(owner!=="guest")await persist(await server.sync(current,event));
        }else await persist(event?await server.sync(next,event):next);
      });
      chain=pending.catch(()=>{});
      await pending;
    }
    signal.throwIfAborted();
    if(lookup==null)await commit(t=>({...t,approved:true,status:"running",error:"",syncError:""}),{action:"authorize"});
    async function step(item){
      const start=Date.now(),meta=toolFor(item.tool);
      const querying=!!item.dispatched;
      if(lookup!=null&&(!querying||item.rid!==lookup))throw new Error("只允许查询这一步的原单。");
      let entered=false;
      const report=(message,value)=>{if(!signal.aborted)display(item.id,{message,value});};
      try{
        signal.throwIfAborted();
        if(item.receipt?.status==="failed")throw new Error("原请求已明确失败，请展开此步，核对费用后选择重做。");
        const context=await contextFor(owner,current,querying&&!["pptRevise","pptEdit","pptMotion"].includes(item.tool)?{...item,refs:[],deps:[]}:item,{...options,report,querying});
        context.step=item;
        signal.throwIfAborted();
        await commit(task=>{
          signal.throwIfAborted();
          if(!querying)reserve(task,item);
          return updateStep(task,item.id,{status:"running",startedAt:start,error:"",dispatched:meta.paid});
        },{action:querying?"query":"begin",id:item.id});
        // begin may have reserved the step while Stop was in flight. No tool has
        // been invoked yet, so release this reservation via the normal interrupt.
        // A query, however, may refer to an already accepted provider job.
        entered=true;
        if(signal.aborted&&!querying)
          throw Object.assign(new Error("已停止派发。"),{notSubmitted:true});
        signal.throwIfAborted();
        if(querying&&current.steps.find(s=>s.id===item.id)?.sent===false)
          throw Object.assign(new Error("上次没有派发，已解除在途锁定。请确认后继续。"),{notSubmitted:true});
        report(querying?"查询原单":item.label,0);
        const {outputs}=await runTool(context);
        if(meta.paid){
          await commit(t=>t,{action:"receipt",id:item.id});
          const receipt=current.steps.find(s=>s.id===item.id)?.receipt;
          if(receipt?.status!=="completed")throw new Error("未取得成功回执，请先查看原单。");
        }
        signal.throwIfAborted();
        const checked=await checkOutputs(outputs,context);
        const saved=[];
        for(const out of checked){
          signal.throwIfAborted();
          const file=await saveOutput(owner,current,item,out);
          await readOutput(owner,file,true);
          saved.push(file);
        }
        await commit(task=>updateStep(task,item.id,{status:"done",outputs:saved,elapsed:Date.now()-start}),{action:"complete",id:item.id});
        report("已保存",1);
        return true;
      }catch(error){
        if(current.steps.find(s=>s.id===item.id)?.status==="done"){
          await commit(t=>({...t,syncError:error.message}));
          return false;
        }
        if(meta.paid&&entered&&!error.notSubmitted)
          await commit(t=>t,{action:"receipt",id:item.id}).catch(()=>{});
        const prev=current.steps.find(s=>s.id===item.id);
        const unsure=prev.dispatched&&!prev.receipt&&!error.notSubmitted;
        const status=unsure?"unknown":signal.aborted?"paused":"failed";
        const detail=/Failed to fetch|NetworkError|network request/i.test(error.message)?"网络中断，请检查连接。":error.message;
        const message=unsure?"原单状态待核对，不会重新提交。"+(signal.aborted?"":detail||""):
          signal.aborted?"已暂停，原有成果仍可用。":
          prev.receipt?.status==="completed"?"原单已结算，继续时只读取原结果。"+(detail||""):
          detail||"本步骤未完成。";
        const change=t=>updateStep(t,item.id,{status,error:message,elapsed:Date.now()-start,
          ...(error.notSubmitted&&{dispatched:false})});
        await commit(change,entered?{action:"interrupt",id:item.id}:null).catch(()=>commit(change));
        return false;
      }
    }
    try{
      while(!signal.aborted){
        const done=new Set(current.steps.filter(s=>s.status==="done").map(s=>s.id));
        if(done.size===current.steps.length)break;
        const eligible=current.steps.filter(s=>s.status!=="done"&&s.deps.every(dep=>done.has(dep)));
        if(!eligible.length)throw new Error("有依赖步骤未产出可用文件。");
        if(options.workLookup!=null){
          // A receipt lookup cannot launch any pending sibling or successor.
          const query=eligible.find(s=>s.rid===lookup&&s.dispatched);
          if(query)await step(query);
          break;
        }
        // Reconcile a previously accepted job before starting a new paid step.
        const pending=eligible.find(s=>s.dispatched);
        const batch=[pending||eligible[0]];
        // One GPU/export at a time. Independent CPU and service work share a bounded pair.
        const light=s=>!["render","edit","timeline","inspect","scene","game","mix","score","spatial","repair","glb","godot","captureStudio"].includes(s.tool)&&!toolFor(s.tool).outputs.includes("html");
        const other=eligible.slice(1).find(s=>light(s)&&light(batch[0]));
        if(!pending&&other)batch.push(other);
        const success=await Promise.all(batch.map(step));
        if(success.includes(false))break;
      }
    }finally{
      const pending=current.steps.find(s=>s.status==="unknown");
      const failed=current.steps.find(s=>s.status==="failed");
      const status=pending?"unknown":signal.aborted?signal.reason==="stop"?"stopped":"paused":
        failed?"failed":current.syncError?"paused":current.steps.every(s=>s.status==="done")?"completed":"paused";
      const change=t=>({...t,status,error:pending?.approval?"等待核准原账单，未重复提交。":pending?.error||failed?.error||current.syncError||""});
      await commit(change,{action:"finish"}).catch(async error=>{
        await commit(t=>({...change(t),error:"本机进度已保留。"+error.message}));
      });
    }
    return current;
  };
  return withAgentLock(owner,row.id,run);
}
