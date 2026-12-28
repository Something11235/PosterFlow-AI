import {lazy,Suspense,useEffect,useRef,useState} from "react";
import {ArrowLeft,ArrowUp,BookmarkCheck,Pause,Play,Square} from "lucide-react";
import {agentTask,putTask,saveVersion,statusName} from "../../lib/agent/store.js";
import {mirror} from "../../lib/agent/server.js";
import {acceptProposal} from "../../lib/agent/proposal.js";
import {rememberGuest} from "../../lib/agent/guest.js";
import {unitLabel} from "../../lib/agent/catalog.js";
import {checkPlan,revise,approveAmount,editVersion} from "../../lib/agent/state.js";
import {runAgent} from "../../lib/agent/runner.js";
import {startRefine} from "../../lib/agent/refine.js";
import Plan,{Budget} from "./Plan.jsx";
import Delivery from "./Delivery.jsx";
import TaskFiles from "./TaskFiles.jsx";

const ServiceFields=lazy(()=>import("./ServiceFields.jsx"));
export default function AgentTask(props){
  const {owner,row,accept,report,run,reset}=props;
  const [pane,show]=useState("steps"),[active,select]=useState(""),[progress,record]=useState({});
  const [message,write]=useState(""),[notice,say]=useState(""),[guard,lock]=useState(false);
  const heading=useRef(null),controls=useRef(null);
  const live=useRef(true),latest=useRef(row),sequence=useRef(Promise.resolve());
  const busy=guard||row.status==="running",approved=row.approved;
  useEffect(()=>{live.current=true;return ()=>{live.current=false;};},[]);
  useEffect(()=>{
    if(!busy)return;
    const warn=e=>{e.preventDefault();e.returnValue="";};
    window.addEventListener("beforeunload",warn);
    return ()=>window.removeEventListener("beforeunload",warn);
  },[busy]);
  function receive(value){
    latest.current=value;
    if(live.current)accept(value);
  }
  function update(next){
    if(busy)return;
    report("");say("");accept(next);
    const stamp=Symbol();
    const change=async()=>{
      const stored=await putTask(owner,{...next,revision:latest.current.revision});
      latest.current=stored;
      if(sequence.current.stamp===stamp&&live.current)accept(stored);
    };
    sequence.current=sequence.current.then(change);
    sequence.current.stamp=stamp;
    sequence.current.catch(e=>report(e.message));
  }
  function display(id,data){
    if(live.current)record(prev=>({...prev,[id]:data}));
  }
  const signInNeeded=owner==="guest"&&!approved&&row.steps.some(s=>s.source!=="local");
  async function login(){
    if(busy)return;
    try{
      await sequence.current;
      rememberGuest(latest.current);
      props.onLogin();
    }catch(e){report(e.message);}
  }
  async function start(){
    if(run.current||busy)return;
    const invalid=controls.current?.querySelector("input[data-credit]:invalid");
    if(invalid){
      invalid.closest("details")?.setAttribute("open","");
      report(invalid.validationMessage||"请先核对本次授权金额。");
      invalid.focus();return;
    }
    const controller=new AbortController();run.current=controller;
    lock(true);report("");say("");record({});select("");
    try{
      await sequence.current;
      const task=latest.current;
      checkPlan(task);
      const result=await runAgent(owner,task,{...props,signal:controller.signal,display,accept:receive});
      if(live.current&&result.status==="completed"){
        show("files");
        if(window.matchMedia("(max-width: 800px)").matches)requestAnimationFrame(()=>heading.current?.scrollIntoView({block:"start"}));
        await saveVersion(owner,result);
      }
    }catch(e){
      if(!live.current)return;
      report(e.message||"请重新打开任务核对进度。");
      const saved=await agentTask(owner,row.id);
      if(saved)receive(saved.status==="running"?{...saved,status:"paused"}:saved);
    }finally{
      if(run.current===controller)run.current=null;
      if(live.current)lock(false);
    }
  }
  function stop(action){
    run.current?.abort(action);
    say(action==="stop"?"已停止派发。已受理且不可取消的步骤仍需查单结算。":"暂停中，保留已经完成的文件。");
  }
  async function approve(item){
    if(busy)return;
    lock(true);
    try{
      await sequence.current;
      const current=latest.current;
      const {task,event}=approveAmount(current,item);
      const approved=await mirror(props).sync(task,event);
      receive(await putTask(owner,approved));
      report("");say("已核准原账单。继续时只查询这个请求号。");
    }catch(e){report(e.message);}finally{lock(false);}
  }
  async function newPlan(item,proposal,indices){
    if(busy)return;
    try{
      await sequence.current;
      const prev=latest.current,next=proposal?acceptProposal(prev,proposal,indices):editVersion(prev,item);
      await saveVersion(owner,prev);update(next);show("steps");select("");
      say("已保留旧版。确认新方案前不会派发。");
    }catch(e){report(e.message);}
  }
  async function change(message,id){
    if(busy)return;
    try{
      await sequence.current;
      const previous=latest.current;
      const next=revise(previous,message,id);
      await saveVersion(owner,previous);
      update(next);write("");show("steps");select("");record({});
      say("已保留旧版，确认新方案后再执行。");
    }catch(e){report(e.message);}
  }
  const working=row.steps.filter(s=>s.status==="running");
  const finished=row.status==="completed";
  const waiting=row.steps.filter(s=>s.approval&&!s.receipt);
  const openProject=async file=>{
    try{
      await sequence.current;
      await startRefine(owner,latest.current,file);
    }catch(e){report(e.message);}
  };
  return <>
    <div className="pa-heading" ref={heading}>
      <div><h2>{row.title}</h2><small>v{row.version} · {statusName(row.status)} · {row.steps.length} 步</small></div>
      {busy?<div className="pf-row">
        <button onClick={()=>stop("pause")}><Pause size={15}/>暂停</button><button onClick={()=>stop("stop")}><Square size={14}/>停止</button>
      </div>:!approved?<button onClick={()=>reset({goal:row.goal,assets:row.assets,options:{budget:String(row.policy.budget/10000),uploadsOnly:row.policy.uploadsOnly}})}><ArrowLeft size={15}/>修改要求</button>:
        <button onClick={async()=>{try{await saveVersion(owner,row);say("已保存第 "+row.version+" 版。");}catch(e){report(e.message);}}}><BookmarkCheck size={15}/>保存版本</button>}
    </div>
    <nav className="pa-tabs" aria-label="任务视图">
      <button aria-pressed={pane==="steps"} onClick={()=>show("steps")}>进度</button><button aria-pressed={pane==="files"} onClick={()=>show("files")}>作品</button>
    </nav>
    {row.archiveNote&&<p className="pa-note">{row.archiveNote}</p>}
    {notice&&<p role="status" className="pa-note">{notice}</p>}
    {row.error&&<p role="alert" className="pa-error">{row.error}</p>}
    {busy&&<div className="pa-progress" role="status">{working.map(s=><div key={s.id}>
      <span>{progress[s.id]?.message||s.label}</span><progress max={1} value={progress[s.id]?.value}/></div>)}</div>}
    <div className="pa-split" data-panel={pane}>
      <div className="pa-control" ref={controls}>
        <div className="pa-goal" data-agent="goal">
          <p>{row.goal}</p>
          {row.events.map((item,i)=><p key={i}>{item.text}</p>)}
          {row.assets.length>0&&<small data-agent="inputs">本次素材　{row.assets.map(a=>a.name).join("、")}</small>}
        </div>
        <Plan task={row} update={update} report={report} activeId={active} onStep={id=>{select(id);show("files");}}
          services={fields=><Suspense fallback={<small>读取模型配置…</small>}>
            <ServiceFields {...fields} owner={owner} context={props.context} report={report}/>
          </Suspense>}
          newPlan={newPlan} retry={id=>change("",id)}/>
        <div className="pa-approve">
          <Budget task={row} update={update} report={report}/>
          {!approved&&row.steps.some(s=>s.source==="own_key")&&<label className="pa-check"><input type="checkbox" checked={row.policy.allowCustom}
            onChange={e=>update({...row,policy:{...row.policy,allowCustom:e.target.checked}})}/> 允许列出的自带 Key 服务独立计费，实价未知</label>}
          {!approved&&row.steps.some(s=>s.source==="public"||s.tool==="search")&&<label className="pa-check"><input type="checkbox" checked={row.policy.allowWeb}
            onChange={e=>update({...row,policy:{...row.policy,allowWeb:e.target.checked}})}/> 允许按列出的网址或检索词联网　{row.steps.filter(s=>s.source==="public"||s.tool==="search").map(s=>s.params.url||s.params.query).join("、")}</label>}
          {!approved&&<small>{row.steps.every(s=>s.source==="local")?"本机执行，0 积分。请保持页面打开，关页后可继续。":"只执行列出的工具。新的资料、服务或费用须再次确认。"}</small>}
          {!busy&&waiting.map(s=><div key={s.id} className="pa-note">
            <p>「{s.label}」原单应付 {unitLabel(s.approval)} 积分，高于本步授权 {unitLabel(s.limit)}。确认后沿用原单，任务总额上限为 {unitLabel(approveAmount(row,s).budget)} 积分。不确认会保持暂停。</p>
            <button onClick={()=>approve(s)}>同意原单增加 {unitLabel(s.approval-s.limit)} 积分授权</button>
          </div>)}
          {!busy&&approved&&!finished&&!row.archiveOnly&&!row.steps.some(s=>s.dispatched&&!s.receipt)&&<button onClick={()=>newPlan()}>调整步骤与授权</button>}
          {!busy&&signInNeeded&&<>
            <small>联网读取或使用模型需登录。登录后可选择复制此方案，访客原件会保留。</small>
            <button className="pf-primary" onClick={login}>登录后继续</button>
          </>}
          {!busy&&!signInNeeded&&!waiting.length&&!finished&&!row.archiveOnly&&<button className="pf-primary" onClick={start}><Play size={15}/>{!approved?"确认执行":row.status==="unknown"?"核对原单并继续":"继续执行"}</button>}
        </div>
      </div>
      <Delivery owner={owner} chooseProposal={(proposal,indices)=>newPlan(null,proposal,indices)} task={row} activeId={active} select={select} openProject={openProject} report={report}/>
    </div>
    <TaskFiles {...{owner,row,busy,report,say,reset,openProject}}/>
    {approved&&!row.archiveOnly&&<div className="pa-follow">
      <textarea rows="2" aria-label="补充要求" placeholder="指定作品或只改一处，例如「同品牌再出一份 PPT」" value={message} maxLength={1600} onChange={e=>write(e.target.value)}/>
      <button disabled={!message.trim()||busy} onClick={()=>change(message)}><ArrowUp size={16}/>调整方案</button>
      {busy&&message&&<small>暂停执行后可以调整要求。</small>}
    </div>}
  </>;
}
