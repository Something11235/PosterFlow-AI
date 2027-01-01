import SectionTopbar from "../studio/SectionTopbar";
import {accessTicket} from "../../lib/agent/accessGate.js";
import TutorialButton from "../tutorials/TutorialButton.jsx";
import {useEffect,useRef,useState} from "react";
import {ChevronLeft,Clock3,Plus,Sparkles} from "lucide-react";
import {agentLibrary,agentTask,putTask,removeDraft,statusName} from "../../lib/agent/store.js";
import {useRecentProject} from "../../lib/recentCreations.js";
import {openCreativeProject} from "../../lib/creativeProjects.js";
import FeatureGuide from "../FeatureGuide.jsx";
import AgentComposer from "./AgentComposer.jsx";
import AgentTask from "./AgentTask.jsx";
import RemoteTask from "./RemoteTask.jsx";
import {guestIntent,forgetGuest,copyGuestPlan} from "../../lib/agent/guest.js";
import {agentRequest,mergeRemote} from "../../lib/agent/server.js";
import "../production.css";
import "./agent.css";

const taskId=()=>new URLSearchParams(location.search).get("task");
export default function AgentWorkspace(props){
  const {owner,authHeaders}=props;
  const [transfer,propose]=useState(null);
  const [remote,restoreRemote]=useState(null);
  const [row,set]=useState(null),[library,list]=useState(null),[error,report]=useState("");
  const [busy,wait]=useState(!!taskId()),[seed,fill]=useState(null);
  const [refresh,reload]=useState(0);
  const run=useRef(null),launch=useRef(null);
  useRecentProject(owner,"agent",row?.id,row?.title,!!row);
  const title=useRef(null);
  const [serviceHost,setServiceHost]=useState(null);
  useEffect(()=>{
    const pause=()=>{launch.current=null;run.current?.abort("pause");};
    const restore=()=>{pause();reload(n=>n+1);};
    window.addEventListener("popstate",restore);
    return ()=>{window.removeEventListener("popstate",restore);pause();};
  },[]);
  useEffect(()=>{
    let active=true;
    async function load(){
      const id=taskId();report("");list(null);restoreRemote(null);propose(null);
      if(!id){set(null);wait(false);return;}
      wait(true);
      try{
        const saved=await agentTask(owner,id);
        if(!active)return;
        if(!saved&&owner!=="guest"&&/^[0-9a-f-]{36}$/.test(id)){
          const intent=guestIntent(id);
          if(intent){propose(intent);set(null);return;}
          const result=await agentRequest(authHeaders,"/"+id);
          if(active){restoreRemote(result.task);set(null);}
          return;
        }
        if(!saved)throw new Error("当前账号找不到这项本机任务，请重新选择或导入工程包。");
        const paused={...saved,status:"paused",error:"本机步骤已暂停。继续时会先核对在途任务，避免重复提交。"};
        set(saved.status==="running"?paused:saved);
      }catch(e){if(active){report(e.message);set(null);}}
      finally{if(active)wait(false);}
    }
    void load();
    return ()=>{active=false;};
  },[owner,refresh,authHeaders]);
  function navigate(id,replace=false){
    launch.current=null;
    run.current?.abort("pause");report("");list(null);restoreRemote(null);propose(null);
    const url=new URL(location.href);
    if(id)url.searchParams.set("task",id);else url.searchParams.delete("task");
    history[replace?"replaceState":"pushState"](history.state,"",url);
    title.current?.scrollIntoView({block:"start",behavior:"instant"});
  }
  async function showLibrary(){
    if(library){list(null);return;}
    try{
      const local=await agentLibrary(owner);
      if(owner==="guest"){list(local);return;}
      list(await mergeRemote(authHeaders,local).catch(e=>{report(e.message);return local;}));
    }catch(e){report(e.message);}
  }
  function reset(draft){
    navigate(null);set(null);fill(draft||null);wait(false);
  }
  async function onPlan(plan,autoSignal){
    const saved=await putTask(owner,plan);
    if(autoSignal?.aborted)return;
    await removeDraft(owner).catch(()=>{});
    if(autoSignal?.aborted)return;
    navigate(saved.id);
    if(autoSignal&&owner!=="guest")launch.current=accessTicket(owner,saved);
    set(saved);fill(null);
  }
  async function copyGuest(){
    wait(true);report("");
    try{
      const copy=await copyGuestPlan(owner,transfer);
      const saved=await putTask(owner,copy);
      forgetGuest();navigate(saved.id,true);set(saved);fill(null);
    }catch(e){report(e.message);}finally{wait(false);}
  }
  async function onImport(file,checkpoint,signal){
    const {importAgent}=await import("../../lib/agent/archive.js");
    if(signal?.aborted)return;
    const saved=await importAgent(owner,file,checkpoint);
    if(signal?.aborted)return;
    navigate(saved.id);set(saved);fill(null);
  }
  const running=row?.status==="running";
  return <main className="pa-workspace pf-tools">
    <SectionTopbar area="agent" className="pa-top" ref={title}>
      <div><Sparkles size={19}/><strong><span>PosterFlow </span>Agent</strong>
        <FeatureGuide name="agent" title="Agent" active={!busy} compact/>
        <TutorialButton lesson={row ? "task" : "agent"} title="Agent"/></div>
      <div>
        <div className="pa-service-slot" ref={setServiceHost} hidden={!!library}/>
        {row&&<button type="button" aria-label="新建任务" disabled={running} onClick={()=>reset()}><Plus size={16}/><span>新建任务</span></button>}
        <button type="button" aria-label="我的任务" aria-expanded={!!library} disabled={running||busy} onClick={showLibrary}><Clock3 size={16}/><span>我的任务</span></button>
      </div>
    </SectionTopbar>
    {error&&<div className="pa-error" role="alert">{error}<button onClick={()=>report("")}>关闭提示</button></div>}
    {busy?<p role="status">读取最近的进度…</p>:library?<section className="pa-library">
      <button onClick={()=>list(null)}><ChevronLeft size={15}/>返回</button>
      <h2>我的任务</h2>
      <p>{owner==="guest"?"访客任务保存在这台设备。":"文件保存在这台设备，已授权的任务同步进度。"}关页后本机处理会暂停。</p>
      {!library.length&&<small>尚未创建任务，返回后先写下要交付的文件。</small>}
      {library.map(r=><button key={r.id} onClick={()=>openCreativeProject("agent",r.id)}><strong>{r.title}</strong>
        <small>{statusName(r.status==="running"?"paused":r.status)} · v{r.version} · {r.remote?r.done+"/"+r.total+" 步，待重连":r.count+" 份文件"} · {new Date(r.updatedAt).toLocaleString("zh-CN")}</small></button>)}
    </section>:transfer?<section className="pa-library">
      <h2>继续刚才的访客方案</h2>
      <p>将访客的要求、步骤和 {transfer.count} 个附件复制到当前账号的本机空间。不会上传文件、转移授权或开始制作。</p>
      <div className="pf-row"><button onClick={()=>{forgetGuest();reset();}}>暂不复制</button>
        <button className="pf-primary" onClick={copyGuest}>复制并核对方案</button></div>
    </section>:remote?<RemoteTask {...props} row={remote} {...{onImport,reset,report}}/>:row?<AgentTask key={row.id} {...props} row={row} accept={set} report={report} run={run} launch={launch} reset={reset}/>:null}
    {!busy&&!row&&!transfer&&!remote&&<div className="pa-composer-host" hidden={!!library}>
      <AgentComposer {...props} {...{seed,onPlan,onImport,serviceHost}} onOpenTask={id=>openCreativeProject("agent",id)}/>
    </div>}
  </main>;
}
