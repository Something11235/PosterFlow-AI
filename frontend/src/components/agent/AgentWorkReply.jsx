import {lazy,useEffect,useRef,useState,useSyncExternalStore} from "react";
import {ArrowUpRight,Check,ChevronDown,Download,File,Film,Gamepad2,Box,Music,Mic,Presentation,RefreshCw} from "lucide-react";
import {OrderChoices,TunePicture} from "./AgentImageReply.jsx";
import {observePictures,pictureProgress} from "../../lib/agent/pictureActivity.js";
import {unitLabel} from "../../lib/agent/catalog.js";
import {agentTask,readOutput,statusName} from "../../lib/agent/store.js";
import {saveBrowserFile} from "../../lib/browserSave.js";
import {filmReview,finishFilm,queryWork,workLookup,workReceipts} from "../../lib/agent/workDelivery.js";
import {FilePreview} from "./Delivery.jsx";
import "./agentWork.css";

const RoleChoice=lazy(()=>import("./RoleChoice.jsx"));
const symbols={film:Film,motion:Film,video:Film,music:Music,slides:Presentation,speech:Mic,sound:Mic,game:Gamepad2,scene:Box};
const priorities=["video","html","pptx","audio","image","docx","xlsx","pdf","canvas","srt","text","frame"];
const score=f=>priorities.includes(f.kind)?priorities.indexOf(f.kind):99;
function Waiting({text}){
  return <div className="pa-art-wait" role="status">
    <span>{text}</span>
  </div>;
}

function Results({card,connection,open,refresh}){
  const {owner}=connection,id=card.taskId;
  const progress=useSyncExternalStore(observePictures,()=>pictureProgress(owner,id),()=>"");
  const [task,store]=useState(null),[error,report]=useState(""),[selected,pick]=useState("");
  const [revision,tick]=useState(0);
  const running=useRef(false);
  useEffect(()=>{
    if(progress)return;
    let active=true;
    agentTask(owner,id).then(row=>{
      if(!active)return;
      if(!row||row.owner!==owner||row.id!==id||row.archiveOnly)throw new Error("本机没有这条任务，请在原设备查看。");
      store(row);
    }).catch(e=>{if(active)report(e.message);});
    return ()=>{active=false;};
  },[owner,id,progress,revision]);
  async function recover(){
    if(running.current||progress)return;
    running.current=true;report("");
    try{
      const rid=workLookup(task);
      if(rid)await queryWork(connection,id,rid,new AbortController());
      tick(v=>v+1);void refresh?.();
    }catch(e){report(e.message||"查询原单失败，请稍后再试。");}
    finally{running.current=false;}
  }
  async function produce(){
    if(running.current||progress||!task)return;
    running.current=true;report("");
    try{
      await finishFilm(connection,task,new AbortController());
      tick(v=>v+1);void refresh?.();
    }catch(e){report(e.message||"未能核对这份方案。");}
    finally{running.current=false;}
  }
  async function download(file){
    try{await saveBrowserFile(file.name,()=>readOutput(owner,file,true));}catch(e){report(e.message);}
  }
  async function edit(file){
    try{
      const {startRefine}=await import("../../lib/agent/refine.js");
      await startRefine(owner,task,file);
    }catch(e){report(e.message);}
  }
  const {files,complete:done}=task?workReceipts(task):{files:[],complete:false};
  const directed=done&&!!task.steps.at(-1).params.direction;
  const complete=done&&!directed;
  const review=filmReview(task);
  const rank=file=>file.tool==="timeline"&&file.kind==="video"?-3:review&&file.kind==="shots"?-2:score(file);
  files.sort((a,b)=>rank(a)-rank(b));
  const selectedFile=files.find(f=>f.id===selected)||files[0];
  const lookup=task&&workLookup(task);
  const status=task?.status;
  const stopped=status==="stopped";
  const settled=task?.spent>0;
  const text=lookup?"已停止等待，原单仍可能扣费。可以查询进度，不会重新提交。":
    stopped?settled?"已停止后续步骤，已结算的部分保留。":"已停止后续步骤。":
    review?"分镜已生成，等待确认":status==="ready"&&task?.version>1?"请在原任务中核对后续制作。":
    task?.error||card.notice||(directed?"分镜已保留，后续制作尚未开始。":"")||(status==="running"?"请查看原任务进度，刷新不会重新发起制作。":statusName(status));
  return <section className="pa-work-result" aria-label={card.title+"结果"}>
    {progress?<Waiting text={progress}/>:<>
      {task&&<div className="pa-work-heading" data-complete={complete?"true":undefined}>
        <strong>{card.title}</strong><span>{complete?"制作完成":text}</span>
        {lookup&&<button type="button" onClick={recover}><RefreshCw size={14}/>查询原单</button>}
      </div>}
      {!task&&!error&&<p role="status">正在读取作品…</p>}
      {error&&<p role="alert">{error}</p>}
      {selectedFile&&<FilePreview owner={owner} task={task} file={selectedFile} key={selectedFile.id} openProject={edit}/>}
      {review&&<section className="pa-film-review" aria-label="核对分镜">
        <strong>{review.seconds} 秒 · {review.ratio} · 后续最多 {unitLabel(review.limit)} 积分</strong>
        <details><summary>查看后续步骤</summary><p>{review.steps.join(" → ")}</p></details>
        <button type="button" className="pf-primary" onClick={produce}>确认继续制作</button>
      </section>}
      {files.length>0&&<div className="pa-work-files">{files.slice(0,12).map(f=>
        <div key={f.id} data-output={f.kind} className="pa-work-file">
          <button type="button" aria-pressed={selectedFile===f} onClick={e=>{
            const card=e.currentTarget.closest(".pa-work-result");
            pick(f.id);
            if(card)requestAnimationFrame(()=>card.scrollIntoView({block:"nearest",inline:"nearest"}));
          }} title={f.name}>{f.name}</button>
          <button type="button" onClick={()=>download(f)} aria-label={"下载 "+f.name}><Download size={15}/>下载</button>
        </div>)}
        {files.length>12&&<small>全部 {files.length} 份文件可在原任务中查看</small>}
      </div>}
      <footer><small>{task?.version>1&&card.kind==="film"?"逐镜短片":card.label||card.title} {task&&(settled||complete)?" · 已结算 "+unitLabel(task.spent)+" 积分":""}</small>
        <button type="button" onClick={()=>open(id)}>查看原任务<ArrowUpRight size={14}/></button></footer>
    </>}
  </section>;
}

function WorkOffer({offer,entry,tune,disabled,confirm,cancel}){
  const [agreed,set]=useState(false);
  const Icon=symbols[offer.kind]||File;
  const prompt=entry?.order?.task.steps.find(s=>s.params.prompt)?.params.prompt;
  return <section className="pa-art-offer pa-work-offer" aria-label={"确认"+offer.title}>
    <div><Icon size={18}/><span>{offer.label} · {offer.cost}</span></div>
    {!!entry?.order?.fields.length&&<TunePicture title={"调整"+offer.title+"设置"} fields={entry.order.fields} onChange={tune} disabled={disabled}/>}
    <button type="button" className="pa-work-cancel" onClick={cancel} disabled={disabled}>取消</button>
    <button type="button" disabled={disabled||offer.rights&&!agreed} onClick={()=>confirm(agreed)}><Check size={15}/>确认生成</button>
    {(offer.steps.length>1||prompt&&prompt!==entry.job.goal)&&<details className="pa-work-steps">
      <summary><ChevronDown size={14}/>{offer.steps.length>1?"查看 "+offer.steps.length+" 个步骤":"核对制作内容"}</summary>
      <p>{offer.steps.join(" → ")}</p>{prompt&&<p>{prompt}</p>}
    </details>}
    {offer.uses.length>0&&<small>确认后将提交 {offer.uses.join("、")}</small>}
    {offer.rights&&<label className="pa-work-rights"><input type="checkbox" checked={agreed} onChange={e=>set(e.target.checked)}/>
      我有权使用本次声音素材和音色，并同意提交给所选服务</label>}
  </section>;
}
export default function AgentWorkReply(props){
  const {turn,latest,choose,entry,disabled,resolve}=props,card=turn.agentCard;
  if(card.taskId)return <Results {...props} card={card}/>;
  if(!latest)return null;
  if(!entry)return card.goal?<button type="button" className="pa-use-answer" onClick={()=>choose(card.goal)} disabled={disabled}>恢复制作要求</button>:null;
  if(card.waiting)return <Waiting text={card.waiting}/>;
  if(card.chooseRole)return <RoleChoice disabled={disabled} owner={props.connection.owner} choose={props.chooseRole} close={props.cancel}/>;
  return <>
    {card.notice&&<p role="status" className="pa-art-error">{card.notice}</p>}
    {card.choice&&<OrderChoices choice={card.choice} select={(value,label)=>resolve(label,value)} disabled={disabled}/>}
    {card.offer&&<WorkOffer {...props} offer={card.offer}/>}
  </>;
}
