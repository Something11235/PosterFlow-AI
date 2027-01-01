import Proposal from "./Proposal.jsx";
import InlineOffice from "./InlineOffice.jsx";
import {useEffect,useRef,useState} from "react";
import {Circle,Download,FileText,Layers3,ExternalLink} from "lucide-react";
import {readOutput,allFiles} from "../../lib/agent/store.js";
import {saveBrowserFile} from "../../lib/browserSave.js";
import {toolFor} from "../../lib/agent/catalog.js";
import {filmSpec} from "../../lib/agent/filmSetup.js";
import {formatFilmScript} from "../../lib/agent/filmPrompts.js";

const priority={video:1,html:2,pptx:3,image:4,frame:5,xlsx:5,docx:6,pdf:7,audio:8,srt:9,text:10,project:11};
const filmRank=file=>file.kind==="video"&&file.tool==="timeline"?-2:file.kind==="shots"?-1:priority[file.kind]||15;
function Publication({owner,task,file,report}){
  const pending=useRef(null);
  const [preparing,set]=useState(false);
  useEffect(()=>()=>{pending.current?.abort();},[]);
  const tool=toolFor(file.tool);
  const shareable=file.kind==="workflow"||file.kind==="text"&&["canvasPrompt","describe"].includes(file.tool)||
    ["game","3d"].includes(file.project?.type)||file.source==="platform"&&["image","video","music"].includes(tool.runner)&&
    file.kind===(tool.runner==="music"?"audio":tool.runner);
  if(task.archiveOnly||file.internal||!shareable||task.status==="running")return null;
  async function open(){
    if(pending.current)return;
    const controller=pending.current=new AbortController();
    set(true);
    try{
      const {openPublication}=await import("../../lib/agent/publication.js");
      if(!controller.signal.aborted)await openPublication(owner,task,file,controller.signal);
    }catch(e){if(!controller.signal.aborted)report(e.message);}
    finally{pending.current=null;if(!controller.signal.aborted)set(false);}
  }
  return <button type="button" disabled={preparing} onClick={open}>{preparing?"正在准备草稿…":"预览广场草稿"}</button>;
}
export function FilePreview({owner,file,openProject,children,task}){
  const [view,set]=useState(null);
  useEffect(()=>{
    let stale=false,url;
    async function read(){
      const blob=await readOutput(owner,file);
      const item={};
      if(["image","frame","video","audio","pdf"].includes(file.kind))item.url=url=URL.createObjectURL(blob);
      else if(["pptx","docx","xlsx"].includes(file.kind)){
        const {importPptFile}=await import("../../lib/pptFiles.js");
        const parsed=await importPptFile(new File([blob],file.name,{type:blob.type}),"chat",{limit:12000,maxMB:60,pages:30});
        item.text=parsed.source.text;
        if(task&&task.id===file.taskId&&file.kind!=="docx"){
          try{
            const {previewDeck,previewSheets}=await import("../../lib/agent/officePreview.js");
            if(file.kind==="xlsx")item.sheets=await previewSheets(blob);
            else{
              const deck=allFiles(task).find(f=>f.stepId===file.stepId&&f.taskId===task.id&&f.internal&&f.kind==="deck");
              if(deck&&deck.size<=12*1024*1024){
                const source=await readOutput(owner,deck,true);
                item.slides=previewDeck(JSON.parse(await source.text()));
              }
            }
          }catch{/* A missing sidecar does not invalidate the downloadable original. */}
        }
      }else if(file.kind==="html"){
        const {previewPage,restoreProject,framePermissions}=await import("../../lib/spatial/previewPage.js");
        const kind=file.tool==="scene"||file.project?.type==="3d"?"3d":"game";
        item.html=await previewPage(restoreProject(await blob.text(),kind),kind);
        item.permissions=framePermissions;
      }
      else if(file.kind==="shots"&&file.tool==="split"&&blob.size<=256*1024){
        const raw=await blob.text();
        item.text=raw.slice(0,10000);
        try{
          const data=JSON.parse(raw);
          if(data?.style&&Array.isArray(data.shots))item.text=formatFilmScript(data);
        }catch{/* Keep a plain preview for older scripts. */}
      }else if(file.mime?.includes("json")||["text","srt"].includes(file.kind))item.text=await blob.slice(0,10000).text();
      if(stale){if(url)URL.revokeObjectURL(url);return;}
      set(item);
    }
    read().catch(e=>{if(!stale)set({error:e.message});});
    return ()=>{stale=true;if(url)URL.revokeObjectURL(url);};
  },[file,owner,task]);
  if(!view)return <p>正在读取文件…</p>;
  if(view.error)return <p role="alert">{view.error}</p>;
  return <div className="pa-preview">
    {["image","frame"].includes(file.kind)?<img src={view.url} alt={file.name}/>:
      file.kind==="video"?<video controls playsInline preload="metadata" src={view.url}/>:
      file.kind==="audio"?<audio controls src={view.url}/>:
      file.kind==="html"?<iframe title="交互预览" sandbox="allow-scripts" allow={view.permissions} referrerPolicy="no-referrer" srcDoc={view.html}/>:
      file.kind==="pdf"?<iframe title="PDF 预览" src={view.url}/>:
      view.slides||view.sheets?<InlineOffice view={view}/>:
      view.text?<pre>{view.text}</pre>:<div><FileText size={28}/><p>{file.note||file.name}</p></div>}
    {children}
    {file.project&&openProject&&<button onClick={()=>openProject(file)}><ExternalLink size={15}/>打开专业工作区</button>}
  </div>;
}
export default function Delivery({owner,task,activeId,select,report,openProject,chooseProposal}){
  const [picked,choose]=useState("");
  const list=allFiles(task);
  const film=filmSpec(task);
  const drafts=list.filter(f=>f.internal&&["video","image"].includes(f.kind)).reverse();
  const files=activeId?list.filter(f=>f.stepId===activeId):
    list.filter(f=>!f.internal).sort((a,b)=>film?filmRank(a)-filmRank(b):(priority[a.kind]||15)-(priority[b.kind]||15));
  if(!activeId&&!files.some(f=>f.kind==="video")&&drafts.length)files.unshift(...drafts);
  const shown=files.find(f=>f.id===picked)||files[0];
  async function save(file){
    try{await saveBrowserFile(file.name,()=>readOutput(owner,file,true));}catch(e){report(e.message);}
  }
  const undone=task.steps.filter(s=>s.status!=="done");
  return <section className="pa-results" data-agent="delivery">
    <header><h3>{activeId?"步骤产物":shown?"可用作品":"交付清单"}</h3>
      {activeId?<button onClick={()=>{choose("");select("");}}>全部作品</button>:<small>{shown?files.length+" 份文件":"v"+task.version}</small>}
    </header>
    {shown?<><FilePreview key={shown.id} {...{owner,openProject}} file={shown}>
      <Publication owner={owner} task={task} file={shown} report={report}/>
    </FilePreview>
      {shown.kind==="plan"&&task.status==="completed"&&!task.archiveOnly&&chooseProposal&&<Proposal key={shown.id} owner={owner} task={task} file={shown} choose={chooseProposal}/>}
      {files.map(file=><div className="pa-file" key={file.id}>
        <button aria-pressed={shown?.id===file.id} onClick={e=>{
          // The preview precedes the list. Reselecting the first file must also reveal it.
          const heading=e.currentTarget.closest(".pa-results")?.querySelector("header");
          choose(file.id);
          if(heading)requestAnimationFrame(()=>heading.scrollIntoView({block:"nearest",inline:"nearest"}));
        }}>
          <strong>{file.name}</strong>
          <small>{toolFor(file.tool).name} · v{file.version} · {file.size>1048576?(file.size/1048576).toFixed(1)+" MB":Math.max(1,Math.round(file.size/1024))+" KB"} {file.note}</small>
        </button>
        <button aria-label={"下载 "+file.name} onClick={()=>save(file)}><Download size={17}/></button>
      </div>)}</>:film?<div className="pa-board" data-film="delivery">
        <Layers3 size={28}/>
        <h3>{task.title}</h3>
        <p>先写脚本，逐镜生成画面和视频{film.filmVoice?"，再为每镜配音":""}，最后按顺序剪成一条短片。展开某一镜可以单独调整。</p>
        <div><Circle size={11}/><b>分镜脚本</b><span>统一风格 · 画面与运镜</span></div>
        <div><Circle size={11}/><b>分镜素材</b><span>{film.filmCount} 张分镜图 · {film.filmCount} 段视频</span></div>
        {film.filmVoice&&<div><Circle size={11}/><b>旁白</b><span>{film.filmCount} 段配音</span></div>}
        <div><Circle size={11}/><b>合成短片</b><span>{film.seconds} 秒 · {film.ratio}{film.filmCaptions?" · 字幕":""}</span></div>
      </div>:<div className="pa-board">
        <Layers3 size={28}/>
        <h3>{task.title}</h3>
        <p>按步骤检查文件。确认执行后，完成的作品会出现在这里。</p>
        {task.steps.filter(s=>!["brief","library","extract"].includes(s.tool)).map(s=><div key={s.id}>
          <Circle size={11}/><b>{s.label}{s.tool==="poster"&&" "+((s.params.n||0)+1)}</b><span>{s.params.pages&&s.params.pages+" 页 "}{s.params.ratio||""} {toolFor(s.tool).outputs.filter(name=>!["canvasData","canvasMedia"].includes(name)).map(name=>({motion:"分镜工程",report:"检查报告",frame:toolFor(s.tool).runner==="video"?"尾帧（如有）":"场景图",image:"图片",video:"视频",audio:"音频",project:"工程包",layout:"版式",text:"文字",data:"数据",brief:"资料",canvas:"画布",canvasData:"工程数据",canvasMedia:"工程素材",manifest:"清单",download:"文件",deck:"文稿",outline:"大纲",workflow:"工作流",plan:"建议",glb:"三维模型"}[name]||name.toUpperCase())).join(" · ")}</span>
        </div>)}
      </div>}
    {task.approved&&undone.length>0&&<div className="pa-undone"><strong>尚未完成</strong>
      {undone.map(s=><p key={s.id}>{s.label}　{s.error||(s.status==="running"?"处理中":s.deps.some(d=>task.steps.find(step=>step.id===d)?.status!=="done")?"等待上一步的文件":"等待执行")}</p>)}
    </div>}
  </section>;
}
