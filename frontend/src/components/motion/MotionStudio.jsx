import TutorialButton from "../tutorials/TutorialButton.jsx";
import {useRecentProject} from "../../lib/recentCreations.js";
import {ShotCommand,ShotReceipt} from "./DirectorActions.jsx";
import FeatureGuide from "../FeatureGuide.jsx";
import {lazy,Suspense,useEffect,useRef,useState} from "react";
import {ArrowLeft,FolderOpen,Undo2,X} from "lucide-react";
import {
  createMotion,fromClassic,motionLibrary,motionRecord,undoMotion,saveMotionVersion,
  missingMedia,storeMedia,
} from "../../lib/motion/store.js";
import {patchMotion} from "../../lib/motion/document.js";
import {editMotionShots} from "../../lib/motion/sequence.js";
import {planMotion,DEMO_BRIEF} from "../../lib/motion/plan.js";
import MotionStart from "./MotionStart.jsx";
import MotionPlayer from "./MotionPlayer.jsx";
import {DirectorBrief,ShotPanel,SoundPanel} from "./PlanPanels.jsx";
import "../production.css";
import "./motion.css";

const FinishPanel=lazy(()=>import("./FinishPanel.jsx"));
const tabs={brief:"方案",shot:"镜头",audio:"声音",finish:"导出"};

export default function MotionStudio(props){
  const {entry,identity:owner,onBack,classic}=props;
  const [row,accept]=useState(null),[works,show]=useState([]),[message,report]=useState(""),[busy,working]=useState(false);
  const [creating,start]=useState(entry.mode==="new");
  const initialMode=entry.mode==="new"&&classic?.source?.trim()?"original":"topic";
  const [setupMode,chooseMode]=useState(initialMode);
  const [initialShot,focusShot]=useState(null);
  const started=useRef(false),file=useRef(null);
  async function load(mode,id,source) {
    if(busy)return;
    working(true);report("");
    try{
      let current;
      if(mode==="library"){
        const list=await motionLibrary(owner);
        show(list);chooseMode(initialMode);start(!list.length);accept(null);
        const url=new URL(location.href);url.searchParams.delete("motion");
        history.replaceState(history.state,"",url);
        return;
      }
      if(mode==="open")current=await motionRecord(owner,id);
      else{
        let doc;
        if(mode==="sample")doc=planMotion({prompt:DEMO_BRIEF});
        else if(mode==="create")doc=await fromClassic(owner,source.project,source.options.retainSource,source.options);
        else if(mode==="file"){
          const {importMotion}=await import("../../lib/motion/archive.js");
          doc=await importMotion(owner,source);
          if(doc.order.some(key=>doc.shots[key].engine==="script")&&
              !window.confirm("此工程含独立绘制脚本，预览时将在隔离环境中运行。确认来自可信来源吗？"))return;
        }else doc=await fromClassic(owner,classic,mode==="upgrade");
        current=await createMotion(owner,doc);
      }
      if(!current)throw new Error("此账号在当前浏览器找不到这份工程。可以重新导入工程包。");
      focusShot(mode==="create"||mode==="new"?0:mode==="sample"&&Number.isInteger(source)?source:null);
      accept(current);
      if(new URLSearchParams(location.search).get("area")==="video"){
        const url=new URL(location.href);
        url.searchParams.set("motion",current.id);url.searchParams.set("videoMode","code");
        history.replaceState(history.state,"",url);
      }
    }catch(e){
      if(mode==="new")start(true);
      report(e.message||"无法打开工程，请重试。");
    }
    finally{working(false);}
  }
  useEffect(()=>{
    if(!started.current){started.current=true;if(!creating)void load(entry.mode,entry.id,entry.source);}
  });
  const library=()=>load("library");
  if(!row)return <div className="mv-studio pf-tools mv-library">
    <header><button disabled={busy} onClick={onBack}><ArrowLeft size={15}/>返回代码视频</button><strong>{creating?"分镜剪辑":"分镜工程"}</strong>{!busy&&<span className="mv-help">{creating
      ?<FeatureGuide name="motionStart" title="分镜剪辑" active={props.active} compact/>
      :<FeatureGuide name="motion" title="分镜工程" active={props.active} compact/>}
        {props.active&&<TutorialButton lesson={creating?{original:"source",manual:"custom",topic:"motion"}[setupMode]:"motion"} title="分镜剪辑"/>}
      </span>}</header>
    {message&&<p role="alert">{message}</p>}
    {creating&&<MotionStart owner={owner} busy={busy} mode={setupMode} setMode={chooseMode} project={entry.mode==="new"?classic:null}
      onCreate={(project,options)=>load("create",null,{project,options})} onSample={i=>load("sample",null,i)}/>}
    <p className="mv-storage" role="status">{busy?"正在打开本机工程…":"工程按账号保存在当前浏览器。通过工程包可在其他设备继续。"}</p>
    <div className="pf-row">
      {!creating&&<>
        <button disabled={busy} onClick={()=>{report("");start(true);}}>新建分镜</button>
        <button className="pf-primary" disabled={busy} onClick={()=>load("sample")}>打开六镜样例</button>
      </>}
      <button disabled={busy} onClick={()=>file.current.click()}>导入分镜工程</button>
      <input type="file" ref={file} hidden aria-label="导入分镜工程包" accept=".zip,application/zip" onChange={e=>{
        const f=e.target.files[0];e.target.value="";if(f)void load("file",null,f);
      }}/>
      <button className="mv-open-library" disabled={busy} onClick={library}>我的分镜工程</button>
      {creating&&!busy&&entry.mode==="library"&&!works.length&&<span>暂无工程</span>}
    </div>
    {works.map(item=><button className="mv-library-item" key={item.id} disabled={busy} onClick={()=>load("open",item.id)}>
      <FolderOpen size={16}/><strong>{item.name}</strong>
      <small>v{item.doc.version} · {item.ratio} · {item.frames} 帧 · {new Date(item.updatedAt).toLocaleString("zh-CN")}</small>
    </button>)}
  </div>;
  return <Editor key={row.id} {...props} owner={owner} row={row} accept={accept} library={library} initialShot={initialShot}/>;
}

function Editor({owner,row,initialShot,accept,onBack,library,active,onBusy,session,authHeaders,service,onLogin,onAccountRefresh}){
  const {doc}=row;
  useRecentProject(owner,"motion",doc.id,doc.brief.name,active);
  const [tab,setTab]=useState(initialShot==null?"brief":"shot"),[selected,choose]=useState(doc.order[initialShot]||doc.order[0]),[seek,locate]=useState(null);
  const id=doc.order.includes(selected)?selected:doc.order[0];
  const [draft,preview]=useState(null),[original,compare]=useState(false);
  const [missing,list]=useState([]),[revision,refresh]=useState(0);
  const [progress,display]=useState(null),[error,report]=useState("");
  const head=useRef(null);
  useEffect(()=>{head.current?.scrollIntoView({block:"start",behavior:"instant"});},[]);
  const operation=useRef(null),cache=useRef(new Map()),alive=useRef(true);
  const busy=!!progress;
  const [dirty,markDirty]=useState(false);
  const outstanding=Boolean(row.pending||row.candidate);
  function canLeave(){
    if(!dirty)return true;
    if(!window.confirm("当前表单有未预览的改动。放弃这些改动并继续吗？"))return false;
    markDirty(false);return true;
  }
  useEffect(()=>{
    alive.current=true;
    return ()=>{alive.current=false;operation.current?.abort();onBusy(false);};
  },[onBusy]);
  useEffect(()=>{
    const warn=e=>{e.preventDefault();e.returnValue="";};
    if(busy||draft||dirty)window.addEventListener("beforeunload",warn);
    return ()=>window.removeEventListener("beforeunload",warn);
  },[busy,draft,dirty]);
  useEffect(()=>{
    let current=true;
    missingMedia(owner,doc).then(value=>{if(current)list(value);}).catch(e=>{if(current)report(e.message);});
    return ()=>{current=false;};
  },[owner,doc,revision]);
  async function act(name,fn){
    if(operation.current)return;
    const abort=new AbortController();operation.current=abort;
    report("");display({message:name});onBusy(true);
    try{await fn(abort.signal,data=>{if(alive.current)display(data);});}
    catch(e){
      if(alive.current)report(abort.signal.aborted?"已停止，原工程和已完成片段保留在本机。":e.message||"操作中断，请核对工程。");
    }finally{
      operation.current=null;if(alive.current){display(null);onBusy(false);}
    }
  }
  function save(next,focusId){
    return act("保存本机版本",async()=>{
      const updated=await saveMotionVersion(owner,row,next);
      accept(updated);preview(null);compare(false);
      if(focusId){choose(focusId);locate(null);setTab("shot");}
    });
  }
  function stage(create,label){
    try{
      report("");compare(false);
      const result=create();markDirty(false);
      preview(result.doc?{...result,label:label+" · "+result.label}:{doc:result,label});
    }catch(e){report(e.message);}
  }
  function change(update){
    if(!canLeave())return;
    try{void save(patchMotion(doc,update));}catch(e){report(e.message);}
  }
  function editOrder(action){
    if(busy||draft||outstanding)return;
    try{
      const result=editMotionShots(doc,id,action);
      const index=doc.order.indexOf(id)+1;
      if(action==="remove"&&!window.confirm("删除第 "+index+" 镜？保存后可以撤销。"))return;
      if(canLeave())void save(result.doc,result.id);
    }catch(e){report(e.message);}
  }
  function select(shotId,frame){
    if(draft||!canLeave())return;
    choose(shotId);locate(frame!=null?{id:shotId,frame}:null);
    if(tab!=="shot")setTab("shot");
    report("");
  }
  async function inspect(candidate,signal,progress){
    const {previewCandidate}=await import("../../lib/motion/shotDirector.js");
    const result=await previewCandidate(owner,candidate,{signal,progress});
    select(result.id);stage(()=>result,"单镜重绘");
  }
  function direct(direction,recover=false){
    if(!session){onLogin();return;}
    if(!canLeave())return;
    act(recover?"查询原单":"单镜重绘",async(signal,progress)=>{
      const {directShot}=await import("../../lib/motion/shotDirector.js");
      const saved=await directShot({owner,row,id:recover?row.pending.id:id,direction,service,authHeaders,
        signal,progress,accept,onAccountRefresh,recover});
      await inspect(saved,signal,progress);
    });
  }
  const view=draft&&!original?draft.doc:doc;
  const common={owner,doc,id,stage,act,change};
  return <div className="mv-studio pf-tools">
    <header ref={head} className="mv-head">
      <button aria-label="返回代码视频" disabled={busy||!!draft} onClick={()=>{if(canLeave())onBack();}}><ArrowLeft size={16}/></button>
      <div><strong>{doc.brief.name}</strong><small>v{doc.version} · {doc.ratio} · {doc.fps} fps · {dirty?"表单待预览":"已存本机"}</small></div>
      <button disabled={busy||!!draft} onClick={()=>{if(canLeave())library();}}><FolderOpen size={15}/>工程</button><FeatureGuide name="motion" title="分镜工程" active={active} compact/>
      {active&&<TutorialButton lesson={doc.sourceFilm?"source":"motion"} title="分镜剪辑"/>}
      <button aria-label="撤销上一版" title="撤销上一版" disabled={busy||!!draft||outstanding||!row.history.length} onClick={()=>canLeave()&&act("撤销修改",async()=>accept(await undoMotion(owner,row)))}><Undo2 size={15}/></button>
    </header>
    {busy&&<div className="mv-status" role="status">
      <span>{progress.message}</span>{progress.value!=null&&<progress value={progress.value} max="1"/>}
      <button type="button" onClick={()=>operation.current?.abort()}>停止</button>
    </div>}
    {error&&<div className="mv-status" role="alert">{error}<button aria-label="关闭提示" onClick={()=>report("")}><X size={15}/></button></div>}
    {missing.length>0&&<div className="mv-status">缺少 {missing.length} 份素材
      {missing.map(key=><label key={key} className="mv-file">重连 {doc.assets[key].name}
        <input type="file" disabled={busy} onChange={e=>{
          const file=e.target.files[0];e.target.value="";
          if(file)act("核对原件",async()=>{
            await storeMedia(owner,file,doc.assets[key].type,file.name,key);refresh(n=>n+1);
          });
        }}/></label>)}
    </div>}
    <div className="mv-body">
      <MotionPlayer owner={owner} doc={view} id={id} active={active} busy={busy} onSelect={select}
        editOrder={editOrder} readOnly={!!draft||outstanding}
        seek={seek} cache={cache} revision={revision} stopToken={tab}/>
      <aside className="mv-inspector">
        <nav aria-label="分镜工程设置">{Object.entries(tabs).map(([k,v])=>
          <button key={k} type="button" aria-pressed={tab===k} disabled={busy||!!draft} onClick={()=>{if(tab!==k&&canLeave()){setTab(k);report("");}}}>{v}</button>)}</nav>
        {!draft&&<ShotReceipt {...{row,owner,act,accept,busy}} run={direct}
          inspect={()=>act("单镜复检",(signal,progress)=>inspect(row,signal,progress))}/>}
        {draft?<section className="mv-change">
          <h3>{draft.label}</h3>
          {draft.before!==undefined&&<p>{draft.before} → {draft.after}</p>}
          <p>正在预览{original?"修改前的画面":"修改后的画面"}。采用后保存为新版本。</p>
          <div className="pf-row">
            <button type="button" disabled={busy} aria-pressed={original} onClick={()=>compare(!original)}>{original?"查看修改后":"查看修改前"}</button>
            <button type="button" disabled={busy} onClick={()=>{preview(null);compare(false);}}>取消修改</button>
            <button type="button" className="pf-primary" disabled={busy} onClick={()=>save(draft.doc)}>采用修改</button>
          </div>
        </section>:<fieldset disabled={busy||outstanding} onChangeCapture={e=>{if(e.target.closest("form"))markDirty(true);}} key={doc.version+"-"+id}>
          {tab==="brief"&&<DirectorBrief {...common}/>}
          {tab==="shot"&&<ShotPanel {...common} ai={direction=><ShotCommand {...{direction,service,doc,session,onLogin}} run={direct}/>}/>}
          {tab==="audio"&&<SoundPanel {...common}/>}
          {tab==="finish"&&<Suspense fallback={<small>读取导出能力…</small>}><FinishPanel {...common} row={row} accept={accept} select={select} setTab={setTab}/></Suspense>}
        </fieldset>}
      </aside>
    </div>
  </div>;
}
