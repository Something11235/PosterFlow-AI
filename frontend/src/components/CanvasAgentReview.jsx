import {useEffect,useLayoutEffect,useRef,useState} from "react";
import {Check,ChevronRight,Clapperboard,Download,Film,Image,Pause,ScanLine,Undo2,X} from "lucide-react";
import {AssistantIcon} from "./studio/studioNavSections.js";
import {saveBrowserFile} from "../lib/browserSave.js";
import FeatureGuide from "./FeatureGuide.jsx";
import {reviewCanvasBatch} from "../lib/agent/canvasRun.js";
import {unitLabel} from "../lib/agent/catalog.js";
import "./production.css";
import "./canvasAgentReview.css";

function details(project,context){
  try{return reviewCanvasBatch(project,context);}
  catch(e){return {error:e.message};}
}
function Entry({item}){
  if(item.type==="frame")return <li className="cc-ar-frame"><ScanLine size={15}/>{item.title} · 本机取帧</li>;
  const {quote,model,prompt,done,title,aspect,inputs,promptInfo}=item;
  const Icon=item.type==="video"?Film:Image;
  const summary=[model,quote.resolution,aspect,quote.duration>0?quote.duration+" 秒":item.type==="video"?"自动时长":""].filter(Boolean);
  return <li>
    <details>
      <summary>
        <span className="cc-ar-kind"><Icon size={17}/></span>
        <span className="cc-ar-copy"><b>{title}</b>
          <span>{summary.join(" · ")}</span>
          {!!inputs.length&&<span className="cc-ar-refs">{inputs.map(r=>r.label+"  "+r.title).join("　")}</span>}
          {!!promptInfo.extra&&<span>长提示词，提交前还会核对节选</span>}
        </span>
        <span className="cc-ar-cost">{done?<><Check size={15}/>已完成</>:item.state==="pending"?"处理中":quote.billingMode==="own_key"?"自带 Key":<span>预计 {quote.credits} 积分{quote.reservedCredits>quote.credits&&<small>预留 {quote.reservedCredits} 积分</small>}</span>}</span>
        <ChevronRight size={15}/>
      </summary>
      <p>{prompt}</p>
    </details>
  </li>;
}

const offline=false;
function ReviewDialog({project,plan,close,confirm,login,stale,refresh,refreshing,online}){
  const ref=useRef(null);
  const [accepted,accept]=useState(false);
  const [saving,save]=useState(false),[message,tell]=useState("");
  const downloadable=!stale&&!plan.error&&plan.items.every(i=>!i.done&&!i.requestId);
  async function exportDraft(){
    if(saving||!downloadable)return;
    save(true);tell("");
    try{
      const status=await saveBrowserFile("PosterFlow-"+project.agentDraft.id.slice(0,8)+".pfcanvas",async()=>{
        const {packCanvasDraft}=await import("../lib/agent/canvasPackage.js");
        return packCanvasDraft(project);
      });
      if(status!=="cancelled")tell((offline?"已保存到作品目录。":"请保管好草稿。")+"在 Agent 点「添加制作附件」打开文件，重新核价后生成。");
    }catch(e){tell(e.message||"未能导出，请检查保存目录和可用空间。");}
    finally{save(false);}
  }
  useLayoutEffect(()=>{
    const el=ref.current;
    el.showModal();
    return ()=>el.close();
  },[]);
  const {error,remaining,blocker,items,credits,reserve,seconds,custom}=plan;
  const hasFiles=remaining?.some(i=>i.inputs.length);
  return <dialog ref={ref} className="cc-ar-dialog pf-tools" aria-label="核对画布生成清单"
    onCancel={e=>{e.preventDefault();close();}}>
    <header><div><h2>核对生成清单</h2>
      {!error&&<span>{remaining.length} 项待生成{seconds?" · "+seconds+" 秒":""} · 点开查看提示词</span>}
    </div><button type="button" aria-label="关闭清单" onClick={close}><X size={18}/></button></header>
    {error?<p className="cc-ar-problem" role="alert">{error}</p>:
      <ol>{items.map(item=><Entry key={item.id} item={item}/>)}</ol>}
    <footer>
      {stale?<p role="alert">画布或报价发生了变化，请刷新清单。</p>:
        blocker?<p role="alert">{blocker}</p>:!error&&remaining.length>0&&<>
          <div className="cc-ar-amount">
            <strong>{custom&&!reserve?"服务商计费":"预计 "+unitLabel(credits)+" 积分"}</strong>
            {reserve>credits&&<span>需预留 {unitLabel(reserve)} 积分</span>}
          </div>
          <p>{hasFiles?"确认后提交各步提示词和所列素材。":"确认后提交各步提示词。"}保持画布打开，暂停不会撤回已提交的任务。</p>
          {custom&&<label><input type="checkbox" checked={accepted} onChange={e=>accept(e.target.checked)}/>同意由自带 Key 的服务商处理，费用另计。</label>}
        </>}
      {downloadable&&<div className="cc-ar-export">
        <button type="button" disabled={saving||refreshing} onClick={exportDraft}><Download size={14}/>{saving?"保存中…":"导出草稿"}</button>
        <span role="status">{message||(offline?"含文字和关联素材。网站登录后，用制作附件打开。":"包含本次文字和关联素材，请妥善保管。")}</span>
      </div>}
      <div className="cc-ar-actions">
        <button type="button" onClick={close}>返回画布</button>
        {stale?<button type="button" className="pf-primary" disabled={refreshing} onClick={refresh}>刷新清单</button>:
          !error&&!blocker&&remaining.length>0&&(online?
            <button type="button" className="pf-primary" onClick={confirm} disabled={saving||refreshing||custom&&!accepted}>确认生成</button>:
            <button type="button" className="pf-primary" onClick={login}>{offline?"打开网站登录":"登录后核对"}</button>)}
      </div>
    </footer>
  </dialog>;
}

export default function CanvasAgentReview({project,context,touring,saving,run,login,onBoard,onEdit,onError}){
  const [snapshot,set]=useState(null);
  const [progress,update]=useState(null);
  const current=useRef(null);
  useEffect(()=>()=>{current.current?.abort();},[]);
  const {agentDraft:draft,nodes}=project;
  const still=!!draft.imageIds;
  const targets=(draft.imageIds||draft.videoIds).map(id=>nodes.find(n=>n.id===id));
  const complete=targets.every(n=>n?.run?.status==="completed");
  const duration=targets.reduce((s,n)=>s===null||!(n?.params?.duration>0)?null:s+n.params.duration,0);
  const review=()=>set(details(project,context));
  const now=snapshot?details(project,context):null;
  const stale=snapshot&&(snapshot.signature!==now.signature||snapshot.error!==now.error||snapshot.blocker!==now.blocker);
  const undo=async()=>{
    try{
      const {undoAgentCanvas}=await import("../lib/agent/canvasBuild.js");
      await onEdit(undoAgentCanvas);
    }catch(e){onError(e);}
  };
  async function confirm(){
    if(!snapshot||stale||saving||current.current)return;
    const controller=new AbortController();
    current.current=controller;
    set(null);update("核对节点…");
    try{
      await run(snapshot,controller.signal,(index,item)=>update("已完成 "+index+" / "+snapshot.remaining.length+" · "+item.title));
    }catch(e){onError(e);}
    finally{current.current=null;update(null);}
  }
  return <div className="cc-agent-steps pf-tools">
    <div className="cc-ar-badge"><AssistantIcon size={21}/><b>Agent</b></div>
    <span role="status">{progress||(still?(complete?"图片已生成":targets.length+" 个生图节点"):complete?"镜头已生成":targets.length+" 镜"+(duration?" · "+duration+" 秒":" · 自动时长"))}</span>
    <FeatureGuide name="canvasBatch" title="画布生成" active={!touring&&!progress} compact/>
    <div className="cc-ar-end">
      {!progress&&draft.undo?.revision===project.revision&&<button type="button" disabled={!!saving} onClick={undo}><Undo2 size={15}/>撤销追加</button>}
      {progress?<button type="button" onClick={()=>current.current?.abort()}><Pause size={15}/>暂停后续</button>:
        complete?!still&&<button type="button" className="cc-agent-review" onClick={onBoard}>去分镜工作台<ChevronRight size={15}/></button>:
        <button type="button" className="cc-agent-review" disabled={!!saving} onClick={review}><Clapperboard size={15}/>核对生成</button>}
    </div>
    {snapshot&&<ReviewDialog project={project} key={snapshot.signature} plan={snapshot} stale={stale} refresh={review} refreshing={!!saving}
      close={()=>set(null)} login={()=>{set(null);login();}} confirm={confirm} online={context.authenticated}/>}
  </div>;
}
