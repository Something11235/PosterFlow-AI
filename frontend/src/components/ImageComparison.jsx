import { reviewPromptCopies } from "./reviewPromptCopies.js";
import { imagePromptFields, promptExcerpt, reviewFields } from "../lib/promptDelivery.js";
import FeatureGuide from "./FeatureGuide.jsx";
import NamedAssets from "./NamedAssets";
import {numberProblem} from "../lib/namedReferences.js";
import WebReference from "./WebReference";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Check, ChevronRight, Columns2, ImagePlus, LoaderCircle, Minus, Plus, RotateCcw, Star, X } from "lucide-react";
import { isMidjourney, MIDJOURNEY_V9, IMAGE_RATIOS, imagePickerOptions } from "../lib/provider";
import { comparisonReferenceLimits, imageComparePlan } from "../lib/imageComparePlan";
import { prepareReferenceBatch, referenceBatchFeedback, referenceFileKey, REFERENCE_FILE_ACCEPT, removeReferenceMentions } from "../lib/referenceSelection";
import { pastedChatImages } from "../lib/chatImages";
import ReferenceThumbnail from "./ReferenceThumbnail";
import { comparisonRequest, comparisonRows, imageServiceFor, lowBalance, nextComparisons, retryComparison } from "../lib/imageCompareJobs";
import { imageFavoriteId } from "../lib/myWorks";
import useWorkFavorites from "../lib/useWorkFavorites";
import { userCredits } from "../lib/credits";
import { orderModels } from "../lib/modelOrder";
import { useModelBadges } from "../lib/modelBadges";
import GalleryImagePreview from "./GalleryImagePreview";
import "./imageComparison.css";

const amount = n => userCredits(n).replace(/\.0$/, "");
const cost = price => price == null ? "自带 Key" : amount(price) + " 积分";
const names = ["A", "B", "C", "D"];
const originChanged = "图片服务已变更，请用当前配置重新对比。";
const center = {scale:1, x:0, y:0};

function Setup({limit,form, models, constraints, access, balance, onConfirm, onBack, onSetup, activeCount, previous}) {
  // A new round starts from the complete draft. Retries use only the approved request.
  const initial = previous?.original ?? form;
  const [draft, setDraft] = useState(() => initial);
  const [negativeText, setNegativeText] = useState(initial.negativePrompt);
  const promptRef = useRef(null), picker = useRef(null), pending = useRef(null);
  const [reading, setReading] = useState(false);
  const [feedback, setFeedback] = useState(null);
  useEffect(() => () => pending.current?.abort(), []);
  const [selected, setSelected] = useState(() => {
    const retained = previous?.jobs.map(job => job.model).filter(model => models.includes(model));
    return retained?.length ? retained : form.model ? [form.model] : [];
  });
  const needsReview = reviewFields(imagePromptFields(draft.prompt, draft.negativePrompt)).length > 0;
  const input = {...draft, ...constraints, prompt:promptExcerpt(draft.prompt), negativePrompt:promptExcerpt(draft.negativePrompt)};
  const plan = imageComparePlan(input,selected);
  const platform = draft.billingMode === "platform";
  const outputCount = selected.reduce((total, id) => total + (isMidjourney(id) ? 4 : 1), 0);
  const short = platform && lowBalance(balance,plan.total);
  const conflict = plan.items.some(item => item.reason);
  const issue = form.source !== draft.source ? originChanged : access || (!needsReview && numberProblem(input.prompt,draft.referenceFiles.length)) || plan.reason || (short ? "积分不足，请减少模型数量或先补充积分。" : "");
  const patch = next => setDraft(old => ({...old,...next}));
  const enabled = !reading && !issue && selected.length >= 2 && selected.length <= 4 && !conflict;
  const files = draft.referenceFiles;
  const limits = comparisonReferenceLimits(selected);
  const full = files.length >= limits.limit;

  async function confirmComparison() {
    if (!enabled) return;
    const copies = await reviewPromptCopies(imagePromptFields(draft.prompt, draft.negativePrompt));
    if (!copies) return;
    const reviewed = {...draft, ...copies};
    const problem = numberProblem(reviewed.prompt, reviewed.referenceFiles.length);
    if (problem) {setFeedback({warning:true,text:problem}); return;}
    onConfirm(reviewed, imageComparePlan({...reviewed, ...constraints}, selected), draft);
  }

  async function addReferences(incoming) {
    if (!incoming.length || pending.current) return;
    if (full) {
      setFeedback({warning:true,text:limits.limit ? "已达参考图上限，请先移除部分图片。" : "请先取消选择仅支持文生图的模型。"});
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setReading(true);
    setFeedback(null);
    try {
      const batch = await prepareReferenceBatch(files, incoming, limits.limit, controller.signal, limits);
      if (controller.signal.aborted) return;
      if (batch.files.length) patch({referenceFiles:[...files,...batch.files]});
      setFeedback(referenceBatchFeedback({...batch,added:batch.files.length},limits));
    } catch {
      if (!controller.signal.aborted) setFeedback({warning:true,text:"参考图读取失败，请重新选择。"});
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setReading(false);
    }
  }
  function removeReference(index) {
    setNegativeText(removeReferenceMentions(negativeText,index,files.length));
    patch({
      referenceFiles:index === null ? [] : files.filter((_,i)=>i !== index),
      prompt:removeReferenceMentions(draft.prompt,index,files.length),
      negativePrompt:removeReferenceMentions(draft.negativePrompt,index,files.length),
    });
    setFeedback(null);
  }
  function mention(index) {
    const field = promptRef.current;
    const tag = "@图" + (index + 1);
    if (field.maxLength >= 0 && field.value.length - (field.selectionEnd-field.selectionStart) + tag.length > field.maxLength) {
      setFeedback({warning:true,text:"提示词已达字数上限，请先删减后再插入引用。"});
      return;
    }
    field.setRangeText(tag,field.selectionStart,field.selectionEnd,"end");
    patch({prompt:field.value});
    field.focus();
  }
  return <>
    <div className="ic-body" onPaste={e=>{
      const images=pastedChatImages(e.clipboardData);
      if (images.length) {e.preventDefault();addReferences(images);}
    }} onDragOver={e=>{if (e.dataTransfer.types.includes("Files")) e.preventDefault();}}
      onDrop={e=>{if(e.dataTransfer.files.length){e.preventDefault();addReferences(Array.from(e.dataTransfer.files));}}}>
      <div className="ic-caption">
        <label htmlFor="ic-prompt">共用提示词</label>
        <WebReference value={draft.prompt} onChange={prompt=>patch({prompt})} plain/>
        <span>{selected.some(isMidjourney) ? "Midjourney 每组 4 张，其余各 1 张" : "每个模型 1 张"}</span>
      </div>
      <textarea ref={promptRef} id="ic-prompt" aria-describedby={needsReview ? "ic-length-warning" : undefined} rows={2} placeholder="描述你想对比的画面" value={draft.prompt} onChange={e => patch({prompt:e.target.value})}/>
      {needsReview && <small id="ic-length-warning" role="status">提示词超出单次发送长度，开始对比前可确认节选。原稿保留。</small>}
      <NamedAssets owner={form.source.owner} prompt={draft.prompt} field={promptRef} files={files} limits={limits} onChange={patch} disabled={reading}/>
      <div className="ic-refs" role="group" aria-label="共用参考图">
        <div className="ic-ref-controls">
          <input hidden ref={picker} type="file" multiple accept={REFERENCE_FILE_ACCEPT} aria-label="选择参考图"
            onChange={e=>{addReferences(Array.from(e.target.files));e.target.value="";}}/>
          <button type="button" disabled={reading || full} onClick={()=>picker.current.click()}>
            <ImagePlus size={16}/>{files.length ? "继续添加" : "上传参考图"}
          </button>
          <small>{limits.limit ? <>{files.length}/{limits.limit} 张 · 单张 ≤ {limits.maxBytes/1048576} MB
            {Number.isFinite(limits.maxTotalBytes) && ` · 合计 ≤ ${limits.maxTotalBytes/1048576} MB`}</> : "请先取消选择仅支持文生图的模型"}</small>
          {files.length > 0 && <button className="ic-clear" type="button" disabled={reading} onClick={()=>removeReference(null)}>清空</button>}
        </div>
        {files.length > 0 && <div className="ic-thumbs">
          {files.map((file,i)=><div key={referenceFileKey(file)}>
            <button type="button" aria-label={`插入 @图${i+1}`} title={file.name} onClick={()=>mention(i)}>
              <ReferenceThumbnail file={file} number={i+1}/><span>图{i+1}</span>
            </button>
            <button type="button" disabled={reading} aria-label={`移除参考图${i+1}`} onClick={()=>removeReference(i)}><X size={16}/></button>
          </div>)}
        </div>}
        {limits.limit > 0 && <small>所有模型共用参考图，可拖入或粘贴。{files.length > 0 && "点击缩略图插入 @图 引用。"}</small>}
        {reading ? <small role="status">正在读取参考图…</small> : feedback?.text &&
          <small role={feedback.warning ? "alert" : "status"} className={feedback.warning ? "ic-warn" : ""}>{feedback.text}</small>}
      </div>
      <div className="ic-settings">
        {selected.includes(MIDJOURNEY_V9) && <>
          <label><input type="checkbox" checked={!!draft.mjSettings?.mj_hd}
            onChange={e=>patch({mjSettings:{...draft.mjSettings,mj_hd:e.target.checked}})}/>MJ 原生高清</label>
          <label><input type="checkbox" checked={!!draft.mjSettings?.mj_thinking}
            onChange={e=>patch({mjSettings:{...draft.mjSettings,mj_thinking:e.target.checked}})}/>V9 思考模式</label>
        </>}
        {selected.some(id => isMidjourney(id) && id !== MIDJOURNEY_V9) && <select aria-label="Midjourney 速度" value={draft.mjSettings?.mj_speed || "relax"}
          onChange={e=>patch({mjSettings:{...draft.mjSettings,mj_speed:e.target.value}})}>
          <option value="relax">V8.2 / Niji 8 · Relax</option><option value="fast">V8.2 / Niji 8 · Fast</option>
        </select>}
        <select aria-label="对比清晰度" value={draft.resolution} onChange={e=>patch({resolution:e.target.value})}>
          {["1K","1.5K","2K","4K"].map(tier => <option key={tier}>{tier}</option>)}
        </select>
        <select aria-label="对比画幅" value={draft.size} onChange={e=>patch({size:e.target.value})}>
          <option value="">自动画幅</option>
          {Object.entries(IMAGE_RATIOS).map(([key,label])=><option key={key} value={key}>{label}</option>)}
          {initial.size === "custom" && <option value="custom">{initial.customSize.width} × {initial.customSize.height}</option>}
        </select>
        {initial.outputFormat !== "png" && <select aria-label="对比格式" value={draft.outputFormat} onChange={e=>patch({outputFormat:e.target.value})}>
          <option value={initial.outputFormat}>{initial.outputFormat.toUpperCase()}</option><option value="png">PNG</option>
        </select>}
        {negativeText.trim() && <label><input type="checkbox" checked={Boolean(draft.negativePrompt.trim())}
          onChange={e=>patch({negativePrompt:e.target.checked ? negativeText : ""})}/>带入负面提示词</label>}
      </div>
      <div className="ic-caption"><h3>选择模型</h3><span>已选 {selected.length} / 4</span></div>
      <div className="ic-picks">
        {models.map(id => {
          const item = imageComparePlan(input,[id]).items[0];
          const index = selected.indexOf(id);
          const blocked = index < 0 && Boolean(item.reason || selected.length === 4);
          return <button className="ic-pick" key={id} type="button" aria-label={item.label} aria-pressed={index >= 0} disabled={reading || blocked}
            onClick={()=>{setFeedback(null);setSelected(index >= 0 ? selected.filter(model=>model !== id) : [...selected,id]);}}>
            <span className="ic-tick">{index >= 0 && <Check size={14}/>}</span>
            <span className="ic-model"><strong>{item.label}</strong>
              {item.reason ? <small className="ic-warn">{item.reason}</small> : <small>{item.config}</small>}
            </span>
            {!item.reason && <span className="ic-price">{platform && draft.outputFormat === "svg" && "预留 "}{cost(item.price)}</span>}
          </button>;
        })}
      </div>
    </div>
    <footer className="ic-foot">
      <div role="status">
        <strong>{platform ? conflict ? "请调整不兼容的选项" : "预计合计 " + amount(plan.total) + " 积分" : "自带 Key · 不扣网站积分"}</strong>
        <small className={issue && (selected.length >= 2 || access) ? "ic-warn" : ""}>{issue ||
          (activeCount + selected.length > limit ? `最多同时提交 ${limit} 个任务，其余将在本页排队。` : "确认后分别提交，按各模型实际结果结算。")}</small>
      </div>
      <div className="ic-actions">
        <button type="button" onClick={onBack}>{previous ? "返回结果" : "取消"}</button>
        {access ? <button type="button" className="ic-primary" onClick={onSetup}>{platform ? "登录" : "配置服务"}</button> :
          <button type="button" className="ic-primary" disabled={!enabled} onClick={confirmComparison}>开始对比{enabled && " · " + outputCount + " 张"}</button>}
      </div>
    </footer>
  </>;
}

function Preview({task,index,owner,authHeaders,zoom,setZoom}) {
  const drag = useRef(null);
  const limit = (zoom.scale - 1) / 2;
  const clamp = v => Math.min(limit, Math.max(-limit,v));
  return <div className="ic-picture" data-zoom={zoom.scale>1}
    onPointerDown={e=>{
      if (e.button !== 0 || !limit || e.target.closest("button")) return;
      const rect=e.currentTarget.getBoundingClientRect();
      drag.current={id:e.pointerId,x:e.clientX,y:e.clientY,rect,zoom};
      e.currentTarget.setPointerCapture(e.pointerId);
    }}
    onLostPointerCapture={()=>{drag.current=null;}}
    onPointerMove={e=>{
      const start=drag.current;
      if (start?.id !== e.pointerId) return;
      setZoom({...zoom,x:clamp(start.zoom.x+(e.clientX-start.x)/start.rect.width),y:clamp(start.zoom.y+(e.clientY-start.y)/start.rect.height)});
    }}
    style={{"--ic-transform":"translate("+zoom.x*100+"%,"+zoom.y*100+"%) scale("+zoom.scale+")"}}>
    <GalleryImagePreview filename={task.images[0].filename} index={index} authenticated={owner!=="guest"} authHeaders={authHeaders}/>
  </div>;
}

function Result({row,index,batch,owner,authHeaders,zoom,setZoom,onUse,onView,onRetry,onQuery,onCancel,problem,changed,active,favorites}) {
  const [querying,setQuerying]=useState(false);
  const favoriteId=imageFavoriteId(row.id);
  const starred=favorites.stars.has(favoriteId);
  const [error,setError]=useState("");
  const {task,status}=row;
  const success=status==="completed" && task.images?.length > 0;
  const waiting=status==="queued" || status==="running";
  const pending=status==="pending";
  function star() {
    try {
      favorites.toggle({id:favoriteId});
      setError("");
    } catch {setError("无法保存收藏，请检查浏览器存储权限。");}
  }
  return <article className="ic-result" data-active={active} aria-label={row.label}>
    <div className="ic-card-head"><span className="ic-letter">{names[index]}</span>
      <div><strong>{row.label}</strong><small>{row.config} · {cost(row.price)}</small></div>
      {success && <button type="button" aria-pressed={starred} className="ic-favorite" onClick={star}
        title={starred?"取消收藏":"收藏到我的作品"} aria-label={starred?"取消收藏":"收藏到我的作品"}>
        <Star size={18} fill={starred?"currentColor":"none"}/></button>}
    </div>
    {success ? <Preview {...{task,index,owner,authHeaders,zoom,setZoom}}/> :
    <div className="ic-state" role="status">
      {waiting ? <><LoaderCircle size={23} className="animate-spin"/><strong>{status==="queued"?"排队中 · 尚未提交":"正在生成"}</strong>
        {status==="queued" && <button type="button" onClick={()=>onCancel(row)}>取消排队</button>}</> :
      pending ? <><strong>等待原任务结果</strong><p>请先查询进度，避免重复提交。</p>
        <button type="button" disabled={querying || (changed && batch.draft.billingMode==="own_key")} onClick={async()=>{
          setQuerying(true);
          try {await onQuery(task,{source:batch.draft.source});} finally {setQuerying(false);}
        }}>{querying?"查询中…":"查询原任务"}</button></> :
      status==="failed" || status==="skipped" ? <>
        <strong className="ic-warn">{status==="skipped"?"未提交":"生成未完成"}</strong>
        <p>{row.message || task?.error?.message || "本次没有生成图片。"}</p>
        {problem ? <small className="ic-warn">{problem}</small> : <button type="button" className="ic-retry" onClick={()=>onRetry(row)}>
          <RotateCcw size={15}/>仅重试此项 · {cost(row.price)}
        </button>}
      </> : <p>请到任务中心查看原任务。</p>}
    </div>}
    {success && <div className="ic-result-actions">
      {error && <span role="alert" className="ic-warn">{error}</span>}
      <button type="button" onClick={()=>onView(task)}>在画廊查看{task.images.length > 1 && "全部 " + task.images.length + " 张"}</button>
      <button type="button" disabled={changed} onClick={()=>onUse(row.model,batch.draft)}>复用参数<ChevronRight size={14}/></button>
    </div>}
  </article>;
}

function Results({batch, rows, onEdit, constraints, balance, changed, ...actions}) {
  const favorites=useWorkFavorites(actions.owner);
  const [zoom,setZoom]=useState(center);
  const [current,setCurrent]=useState(0);
  const done=rows.filter(row=>row.status==="completed").length;
  const busy=rows.some(row=>["queued","running"].includes(row.status));
  function newRound() {
    if (rows.some(row=>row.status==="pending") && !window.confirm(
      "部分任务仍待确认，可稍后在任务中心查询。新一轮不会取消原任务，再次提交将另行计费。继续新建对比？"
    )) return;
    onEdit();
  }
  const scale=next=>setZoom(old=>next===1 ? center : {scale:next,x:old.x*(next-1)/(old.scale-1||1),y:old.y*(next-1)/(old.scale-1||1)});
  return <>
    <div className="ic-toolbar">
      <div className="ic-zoom">
        <span>同步缩放</span>
        <button type="button" aria-label="缩小" disabled={!done || zoom.scale<=1} onClick={()=>scale(zoom.scale-.5)}><Minus size={16}/></button>
        <button type="button" title="重置缩放和位置" onClick={()=>setZoom(center)}>{zoom.scale*100}%</button>
        <button type="button" aria-label="放大" disabled={!done || zoom.scale>=4} onClick={()=>scale(zoom.scale+.5)}><Plus size={16}/></button>
      </div>
      <small role="status">{done} / {rows.length} 已完成</small>
    </div>
    <div className="ic-switch" role="group" aria-label="查看对比结果">
      {rows.map((row,i)=><button type="button" key={row.model} aria-label={"查看 "+row.label} aria-pressed={current===i} onClick={()=>setCurrent(i)}>
        {names[i]}<i data-status={row.status}/></button>)}
    </div>
    <div className="ic-results" data-count={rows.length}>
      {rows.map((row,index)=>{
        const check=imageComparePlan({...batch.draft,...constraints},[row.model]).items[0];
        const problem=changed ? originChanged : check.reason || (lowBalance(balance,row.price) ? "积分不足。" : "");
        return <Result key={row.id} {...{batch,row,index,problem,changed,zoom,setZoom,favorites,...actions}} active={index===current}/>;
      })}
    </div>
    <footer className="ic-foot">
      <div><strong>{batch.draft.billingMode==="platform" ? "本轮预估 " + amount(batch.total) + " 积分" : "自带 Key · 不扣网站积分"}</strong>
        {favorites.error && <small className="ic-warn" role="alert">{favorites.error}</small>}
        <small className={changed?"ic-warn":""}>{changed ? originChanged : zoom.scale>1 ? "拖动任一图片，同步查看相同位置。" :
          rows.some(row=>row.status==="queued") ? "尚有排队项，请勿刷新或离开本页。" : "本轮对比仅在当前页面保留，刷新后可到任务中心查看已提交的任务。"}</small>
      </div>
      <button type="button" disabled={busy} onClick={newRound}><ArrowLeft size={15}/>新一轮对比</button>
    </footer>
  </>;
}

export default function ImageComparison({limit,open,owner,form,configured,services,authHeaders,balance,tasks,createId,onSubmit,onQuery,onSetup,onClose,onView,onUse}) {
  const dialog=useRef(null), reserved=useRef(new Set());
  const [batch,setBatch]=useState(null);
  const [editing,setEditing]=useState(true);
  const {health,order}=useModelBadges();
  const platform=form.billingMode==="platform";
  const access=platform ? owner==="guest" ? "请登录后使用平台积分。" : "" : !configured ? "请先配置图片服务和 API Key。" : "";
  const models=useMemo(()=>orderModels(imagePickerOptions(form.model,form.billingMode,form.customModel), order)
    .map(item=>item.value).filter(Boolean),[form.model,form.billingMode,form.customModel,order]);
  const ready=service=>service?.phase==="ready" && service.platformConfigured;
  const legacy=ready(services.legacy), buytoken=ready(services.buytoken), apimart=ready(services.apimart);
  const constraints=useMemo(()=>({
    health,
    unavailable:platform ? models.filter(model=>!imageServiceFor(model,{legacy,buytoken,apimart})) : [],
  }),[health,platform,models,legacy,buytoken,apimart]);
  const rows=useMemo(()=>comparisonRows(batch?.jobs || [],tasks),[batch,tasks]);
  const changed=Boolean(batch && batch.draft.source!==form.source);
  const activeCount=tasks.filter(task=>task.active).length;
  const close=()=>{
    if (batch) setEditing(false);
    onClose(Boolean(batch));
  };
  useLayoutEffect(()=>{
    const el=dialog.current;
    if (!open) return;
    el.showModal();
    return ()=>el.close();
  },[open]);

  function updateJob(id,patch) {
    setBatch(old=>({...old,jobs:old.jobs.map(item=>item.id===id?{...item,...patch}:item)}));
  }
  // The shared store wakes this queue as slots free up, even with the dialog
  // closed. It also owns polling and recovery; no second timer or paid resubmit.
  useEffect(()=>{
    for (const row of nextComparisons(rows,tasks,reserved.current,limit)) {
      reserved.current.add(row.id);
      const conflict=changed ? originChanged : access || imageComparePlan({...batch.draft,...constraints},[row.model]).items[0].reason;
      if (conflict) {updateJob(row.id,{message:conflict});continue;}
      updateJob(row.id,{sent:true});
      onSubmit(comparisonRequest(batch.draft,row.model,row.id)).then(accepted=>{
        if (accepted===false) updateJob(row.id,{message:"任务队列已满，请稍后重试。"});
      });
    }
  },[rows,tasks,changed,access,batch,constraints,onSubmit,limit]);

  function confirm(draft,plan,original) {
    if (plan.reason || !editing) return;
    reserved.current.clear();
    setBatch({draft,original,total:plan.total,jobs:plan.items.map(item=>({...item,id:createId()}))});
    setEditing(false);
  }

  return <dialog ref={dialog} className={"ic-dialog"+(editing?"":" ic-wide")} aria-labelledby="ic-heading"
    onCancel={e=>{e.preventDefault();close();}} onKeyDown={e=>e.stopPropagation()}>
    {open && <>
      <header className="ic-head">
        <div className="ic-title"><Columns2 size={20}/><h2 id="ic-heading">多模型对比</h2><FeatureGuide name="compare" title="多模型对比" active={editing} compact/></div>
        <button type="button" aria-label="关闭多模型对比" onClick={close}><X size={19}/></button>
      </header>
      {editing ? <Setup {...{limit,form,models,constraints,access,balance,onSetup,activeCount}} previous={!changed ? batch : null}
        onConfirm={confirm} onBack={()=>batch ? setEditing(false) : close()}/> :
        <Results {...{batch,rows,owner,authHeaders,changed,balance,constraints,onUse,onQuery}}
          onView={task=>{close();onView(task);}} onEdit={()=>setEditing(true)}
          onRetry={row=>setBatch(old=>retryComparison(old,row,createId))}
          onCancel={row=>updateJob(row.id,{message:"已取消排队。"})}/>}
    </>}
  </dialog>;
}
