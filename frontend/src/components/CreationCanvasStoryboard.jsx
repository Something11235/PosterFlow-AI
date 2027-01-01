import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, ChevronDown, Clapperboard, FileText, Film, Image as ImageIcon, ListChecks, Plus, RotateCcw, Sparkles, Trash2, WandSparkles, X } from "lucide-react";
import { displayCredits } from "../lib/credits";
import { tokenBillingHint } from "../lib/textBilling";
import { ASSIST_MODEL_NAME, canvasTextReceipt } from "../lib/creationCanvasText";
import {
  addStoryboardShots, canvasNodePrompt, canvasPromptMeter, getShotNodes, getShotQuote, getStoryboard, moveStoryboardShot, removeStoryboardShot, repairStoryboardShot,
  setShotModel, setShotParam, setShotPrompt, setShotReference, setStoryboardScript, storyboardPlan, updateStoryboardShot,
} from "../lib/creationCanvasStoryboard";
import { SHORT_FILM, applyShortFilmShots, shortFilmStage, shortFilmTextInput } from "../lib/canvasShortFilm.js";
import CanvasNodeParameters from "./CanvasNodeParameters";
import CanvasImageChoices from "./CanvasImageChoices";
import VideoProgress from "./studio/VideoProgress";
import { midjourneyModeLabel } from "../lib/provider";
import { canvasVideoProgress } from "../lib/creationCanvasGeneration";
import ModelPicker from "./ModelPicker";
import PromptAssistButton from "./PromptAssistButton";
import WebReference from "./WebReference";
import useCanvasNodeMedia from "./useCanvasNodeMedia";
import "./creationCanvasStoryboard.css";

const StoryboardFrames = lazy(()=>import("./StoryboardFrames"));
const modes = { image: "分镜图", video: "视频" };
const assistLabels = { draft: "AI 助写", polish: "润色", complete: "补全" };
const seq = value => String(value).padStart(2, "0");
const runLabel = node => ({pending: "处理中", completed: "已完成", failed: "未完成"}[node?.run?.status] || "待生成");

function price(quote) {
  if (quote?.billingMode === "own_key") return "自带 Key";
  return Number.isFinite(quote?.credits) ? displayCredits(quote.credits) + " 积分" : "待核价";
}

function quoteDescription(quote, kind) {
  if (!quote) return "";
  const setting = key => quote.controls?.find(control => control.key === key)?.effectiveValue ?? quote.params?.[key];
  const length = setting("duration");
  return [quote.options?.find(option => option.value === quote.model)?.label || quote.model, setting("resolution"),
    quote.imageCount > 1 && `${midjourneyModeLabel(quote.model, quote.params)} · ${quote.imageCount} 张`,
    kind === "video" && (length > 0 ? length + " 秒" : "自动时长")].filter(Boolean).join(" · ");
}

// Keep composition and the cursor intact while IndexedDB acknowledges earlier keystrokes.
function DraftField({ label, value = "", onChange, multiline, purpose, ...props }) {
  const field = useRef(null);
  useEffect(() => {
    if (field.current && document.activeElement !== field.current) field.current.value = value;
  }, [value]);
  const Tag = multiline ? "textarea" : "input";
  return <div className="cs-field"><div className="flex flex-wrap items-center justify-between gap-2"><span>{label}</span>
    {purpose && <PromptAssistButton fieldLabel={label} purpose={purpose} value={value} onApply={onChange} freePrompt={!props.maxLength && ["image","video"].includes(purpose)} maxLength={props.maxLength} disabled={props.disabled}/>}
    {!purpose && multiline && <WebReference plain value={value} onChange={onChange} maxLength={props.maxLength} disabled={props.disabled}/>}
    </div><Tag ref={field} aria-label={label} defaultValue={value} onChange={event => onChange(event.target.value)} {...props}/>
  </div>;
}

function ShotMedia({ owner, projectId, node, kind }) {
  const media = useCanvasNodeMedia(owner, projectId, node);
  if (!media || node.run?.status !== "completed") return null;
  return <div className="cs-media">{kind === "video"
    ? <video controls playsInline preload="metadata" src={media} aria-label={node.title}/>
    : <img src={media} alt={node.title} loading="lazy"/>}</div>;
}

function ShotThumbnail({ owner, projectId, node }) {
  const media = useCanvasNodeMedia(owner, projectId, node);
  return media ? <img className="cs-thumb" alt="" loading="lazy" src={media}/> : null;
}

function PromptProposal({ proposal, project, context, onApply, onDismiss, busy }) {
  const { input } = proposal;
  const receipt = canvasTextReceipt(proposal);
  const split = input.action === "split";
  const shots = getStoryboard(project).shots;
  const target = shots.find(shot => shot.id === input.shotId);
  const targetPrompt = target && getShotNodes(project, target)[input.kind + "Prompt"];
  const hasTarget = split || Boolean(targetPrompt);
  const changed = targetPrompt && (targetPrompt.text || "") !== (input.text || "");
  function apply() {
    onApply(current => {
      if (input.workflowTemplate === SHORT_FILM.id) return applyShortFilmShots(current, context, proposal);
      if (split) return addStoryboardShots(current, proposal.shots, context, proposal.id);
      const currentShot = getStoryboard(current).shots.find(shot => shot.id === input.shotId);
      const currentPrompt = currentShot && getShotNodes(current, currentShot)[input.kind + "Prompt"];
      if (!currentPrompt) throw new Error("这个提示词节点已移除。");
      if ((currentPrompt.text || "") !== (targetPrompt.text || "")) throw new Error("提示词刚刚更新，请核对后再采纳。");
      return setShotPrompt(current, currentShot.id, input.kind, proposal.text);
    });
  }
  return <section className="cs-proposal" aria-label="AI 建议">
    <header><span className="cs-symbol"><Sparkles size={17}/></span><h3>{split ? "分镜草案" : "提示词建议"}</h3>
      <small>{split ? (proposal.shots?.length || 0) + " 镜" : (target?.title || "已移除的镜头") + " · " + modes[input.kind]}</small>
    </header>
    {receipt && <small>{receipt}</small>}
    {split ? <ol>{proposal.shots?.map((shot, index) => <li key={index}>
      <div><strong>{shot.title}</strong>{shot.duration > 0 && <small>{input.workflowTemplate === SHORT_FILM.id ? SHORT_FILM.seconds : shot.duration} 秒</small>}</div>
      <p>{shot.description}</p>
      {(shot.camera || shot.imagePrompt || shot.videoPrompt) && <details><summary>查看镜头设计</summary>
        {shot.camera && <p>运镜 · {shot.camera}</p>}{shot.imagePrompt && <p>分镜图 · {shot.imagePrompt}</p>}{shot.videoPrompt && <p>视频 · {shot.videoPrompt}</p>}
      </details>}
    </li>)}</ol> : <p className="cs-suggestion-text">{proposal.text}</p>}
    {!split && !hasTarget && <p role="status">原镜头或提示词节点已移除。</p>}
    {changed && <p role="status">当前提示词已编辑，采纳后会替换为这段建议。</p>}
    <footer><button type="button" onClick={onDismiss} disabled={busy}>舍弃</button>
      <button type="button" className="cs-accent" onClick={apply} disabled={busy || !hasTarget}><Check size={15}/>{split ? "将草案加入分镜" : "采纳提示词"}</button>
    </footer>
  </section>;
}

function GenerateReview({ project, snapshot, latest, working, onConfirm, onClose }) {
  const dialog = useRef(null);
  useEffect(() => {
    const previous = document.activeElement;
    if (!dialog.current.open) dialog.current.showModal();
    return () => previous?.focus?.({preventScroll:true});
  }, []);
  const { plan, kind, purpose } = snapshot;
  const changed = latest.signature !== plan.signature;
  const label = modes[kind];
  const blocked = plan.items.some(item => item.error);
  const ownKey = plan.items.every(item => item.quote?.billingMode === "own_key");
  return <dialog ref={dialog} className="cc-dialog cs-review" aria-label="确认生成清单"
    onCancel={event => { event.preventDefault(); if (!working) onClose(); }}>
    <header><h2>确认生成清单</h2><button type="button" onClick={onClose} disabled={working} aria-label="关闭生成清单"><X size={18}/></button></header>
    <p>{purpose === "retry" ? `本次只重试「${plan.items[0].title}」的${label}。` : `本次将为 ${plan.items.length} 个镜头生成${label}。`}</p>
    <ul>{plan.items.map(item => <li key={item.shotId}><div><strong>{item.title || "未命名镜头"}</strong>
      <small>{quoteDescription(item.quote, kind)}</small>
      {item.promptInfo?.extra > 0 && <small>合计超出 {item.promptInfo.extra} 字符，下一步核对节选</small>}
      {purpose && item.nodeId && <details className="cs-reviewed-prompt"><summary>查看本镜内容</summary><p>{canvasNodePrompt(project, item.nodeId)}</p></details>}
      {item.error && <span className="cs-error">{item.error}</span>}</div><b>{item.error ? "待处理" : price(item.quote)}</b></li>)}</ul>
    <div className="cs-total"><span>预计合计</span><strong>{blocked ? "待核价" : ownKey ? "自带 Key" : displayCredits(plan.credits) + " 积分"}</strong>
      {!blocked && !ownKey && plan.reservedCredits > plan.credits && <small>需预留 {displayCredits(plan.reservedCredits)} 积分</small>}
    </div>
    {changed && <p role="status">所选镜头或报价已更新，请返回重新查看清单。</p>}
    <footer><button type="button" onClick={onClose} disabled={working}>返回调整</button>
      <button type="button" className="cs-accent" disabled={blocked || changed || working} onClick={onConfirm}>{working ? "正在提交…" : plan.items.some(item => item.promptInfo?.extra) ? "核对超长提示词" : "确认生成" + label}</button>
    </footer>
  </dialog>;
}

function ShortFilmFlow({ project, shots, busy, aiBusy, hasProposal, onAI, onDraft, onStage, onFilm, onLibrary }) {
  const film = shortFilmStage(project, "video");
  const image = shortFilmStage(project, "image");
  const ratio = project.workflowTemplate.ratio;
  const configuredDurations = shots.map(shot => getShotNodes(project, shot).video?.params?.duration);
  const duration = configuredDurations.length && configuredDurations.every(value => value > 0)
    ? configuredDurations.reduce((total, value) => total + value, 0) + " 秒" : "目标 30 秒";
  const approved = shots.filter(shot => getShotNodes(project, shot).video?.run?.status === "completed").map(shot => shot.id);
  return <section className="cs-template-flow" aria-label="短片制作流程">
    <div className="cs-template-heading"><span className="cs-symbol"><Film size={19}/></span>
      <div><h3>{SHORT_FILM.label}</h3><p>{ratio} · {shots.length || SHORT_FILM.count} 镜 · {duration}</p></div>
      {onLibrary && <button type="button" onClick={onLibrary}>项目素材库<ArrowRight size={14}/></button>}</div>
    {!shots.length ? <div className="cs-template-start">
      <p>先把故事拆成六镜。草案可以逐镜编辑，确认生成清单后才提交图片或视频任务。</p>
      <div><button type="button" disabled={busy || hasProposal || !getStoryboard(project).script.trim()} onClick={onDraft}>使用六镜结构草稿</button>
        <button type="button" className="cs-accent" disabled={aiBusy || !getStoryboard(project).script.trim()} onClick={onAI}><Sparkles size={15}/>AI 拆成六镜</button></div>
      <small>{ASSIST_MODEL_NAME} · AI 拆镜{tokenBillingHint}。六镜结构草稿可直接编辑。</small>
    </div> : <div className="cs-stages">
      {[["image", image, "分镜图"], ["video", film, "视频镜头"]].map(([kind, stage, title]) => <div key={kind}>
        <div><strong>{title}</strong><small>{stage.completed}/{shots.length} 已完成{stage.pending ? ` · ${stage.pending} 处理中` : ""}{stage.failed ? ` · ${stage.failed} 失败` : ""}</small></div>
        <button type="button" disabled={busy || !stage.remaining.length} onClick={() => onStage(kind, stage.remaining)}>核对{kind === "image" ? "分镜图" : "视频"}清单<ArrowRight size={14}/></button>
      </div>)}
      <div><div><strong>成片</strong><small>{approved.length} 镜可加入</small></div>
        <button type="button" disabled={busy || !approved.length} onClick={() => onFilm(approved)}>加入已完成镜头<ArrowRight size={14}/></button></div>
    </div>}
  </section>;
}

function ShotEditor({ project, owner, shot, index, context, kind, setKind, onEdit, onAssist, aiBusy }) {
  const nodes = getShotNodes(project, shot);
  const node = nodes[kind];
  const promptNode = nodes[kind + "Prompt"];
  const quote = getShotQuote(project, shot, kind, context);
  const meter=canvasPromptMeter(kind,quote.model,node?canvasNodePrompt(project,node.id):"");
  const durationControl = quote.controls.find(control => control.key === "duration");
  const duration = durationControl?.effectiveValue ?? quote.params?.duration;
  const pending = node?.run?.status === "pending";
  const videoProgress = canvasVideoProgress(node, context);
  const connected = new Set(project.edges.filter(edge => edge.to === node?.id).map(edge => edge.from));
  const needsRepair = !node || !promptNode || !connected.has(promptNode.id);
  const referenceOptions = project.nodes.filter(item => item.id !== node?.id && item.type !== "prompt" &&
    (connected.has(item.id) || ((kind === "video" || ["image","reference","frame"].includes(item.type)) &&
      (item.run ? item.run.status === "completed" : item.assetId || item.url) &&
      (kind === "video" || !item.assetKind || item.assetKind === "image"))));
  const update = fields => onEdit(current => updateStoryboardShot(current, shot.id, fields));
  const assist = action => onAssist({
    action, kind, shotId:shot.id, text:promptNode?.text || "", script:getStoryboard(project).script,
    target_model:quote.model || "", context:[shot.title,shot.description,shot.camera].filter(Boolean).join("\n"),
  });
  return <section className="cs-edit" aria-label={"编辑镜头 " + (index + 1)}>
    <header className="cs-edit-head"><div><Clapperboard size={18}/><h3>镜头 {seq(index + 1)}</h3></div><span>{runLabel(node)}</span></header>
    <div className="cs-edit-body">
      <div className="cs-shot-writing">
        <DraftField label="镜头名称" maxLength={120} value={shot.title} onChange={title => update({title})} placeholder="给这个镜头起个名字"/>
        <DraftField purpose="video" label="镜头与运镜" value={shot.camera} onChange={camera => update({camera})} placeholder="例如，近景，镜头缓慢推向人物"/>
      </div>
      <DraftField purpose="image" label="画面描述" multiline rows={2} value={shot.description} onChange={description => update({description})}
        placeholder="谁在什么地方，正在发生什么？"/>
      <div className="cs-mode" role="group" aria-label="镜头生成类型">{Object.keys(modes).map(type => {
        const Icon = type === "image" ? ImageIcon : Film;
        return <button key={type} type="button" aria-pressed={kind === type} onClick={() => setKind(type)}><Icon size={15}/>{modes[type]}</button>;
      })}</div>
      {node && promptNode ? <div className="cs-kind-fields" key={kind}>
        <div className="cs-prompt">
          <DraftField label={modes[kind] + "提示词"} multiline rows={3} value={promptNode.text || ""} disabled={pending}
            onChange={text => onEdit(current => setShotPrompt(current, shot.id, kind, text))}
            placeholder={kind === "image" ? "描述主体、构图、光线与风格…" : "描述人物动作、镜头运动与节奏…"}/>
          <small title={kind==="video"?"合计包含提示词、画面描述和运镜":"合计包含提示词和画面描述"}>
            合计 {meter.count} / {meter.limit} 字符{meter.extra > 0 && <span role="status"> · 超出 {meter.extra}，生成前可选取发送内容</span>}</small>
          <div className="cs-assist-actions">{Object.entries(assistLabels).map(([action,label]) => <button type="button" key={action}
            disabled={pending || aiBusy || (action !== "draft" && !promptNode.text?.trim())}
            onClick={() => assist(action)}>{action === "draft" && <WandSparkles size={14}/>} {label}</button>)}<small><span title="Prompt Engineering Patterns · ZenStory">{ASSIST_MODEL_NAME}</span> · {tokenBillingHint}</small></div>
        </div>
        <div className="cs-setup"><div className="cs-field"><span>{modes[kind]}模型</span>
          <ModelPicker billingMode={quote.billingMode} aria-label={modes[kind] + "模型"} value={quote.model || ""} options={quote.options || []}
            disabled={pending || !quote.options?.length}
            onChange={model => onEdit(current => setShotModel(current, shot.id, kind, model, context))}/></div>
        <CanvasNodeParameters title={(shot.title || "当前镜头") + " · " + modes[kind]} quote={quote} disabled={pending}
          onChange={(key,value) => onEdit(current => setShotParam(current, shot.id, kind, key, value, context))}/>
        </div>
        {kind === "video" && shot.suggestedDuration > 0 && <p className="cs-note">剧本建议 {shot.suggestedDuration} 秒
          {duration !== shot.suggestedDuration && <> · 本次按{duration > 0 ? duration + " 秒生成" : "模型自动时长生成"}</>}</p>}
        <details className="cs-refs"><summary><span>画布参考素材</span><small>{[...connected].filter(id => project.nodes.some(n => n.id === id && n.type !== "prompt")).length} 份</small></summary>
          {referenceOptions.length ? referenceOptions.map(item => <label key={item.id}><input type="checkbox" checked={connected.has(item.id)} disabled={pending}
            onChange={event => { const enabled = event.target.checked; onEdit(current => setShotReference(current, shot.id, kind, item.id, enabled, context)); }}/>
            {item.filename || item.title}{item.id === shot.imageNodeId && "（本镜分镜图）"}</label>) : <p>可在节点画布添加参考素材，或先生成分镜图。</p>}
        </details>
        <div className="cs-shot-quote"><span>本镜预计{quote.imageCount > 1 && ` · ${quote.imageCount} 张`}</span><b>{quote.error ? "待核价" : price(quote)}</b>
          {!quote.error && quote.reservedCredits > quote.credits && <small>预留 {displayCredits(quote.reservedCredits)} 积分</small>}</div>
        {videoProgress && <VideoProgress key={node.run.requestId} {...videoProgress} compact />}
        {(quote.error || (!videoProgress && node.run?.message)) && <p className="cs-note" role="status">{quote.error || node.run.message}</p>}
        <ShotMedia owner={owner} projectId={project.id} node={node} kind={kind}/>
        <CanvasImageChoices node={node} onEdit={onEdit}/>
      </div> : null}
      {needsRepair && <button type="button" disabled={pending} onClick={() => onEdit(current => repairStoryboardShot(current, shot.id, context))}>恢复节点与提示词连接</button>}
    </div>
  </section>;
}

export default function CreationCanvasStoryboard({
  project, owner, generationContext, textConfigured, onEdit, onFrameEdit, onFrameRun, onGenerate, onTextAction, onApplyProposal, onDismissProposal, onBack, onAddToFilm, onShowLibrary,
}) {
  const { script, shots } = getStoryboard(project);
  const shortFilm = project.workflowTemplate?.id === SHORT_FILM.id;
  const [activeId, setActiveId] = useState(null);
  const [chosen, setChosen] = useState([]);
  const [kind, setKind] = useState(shortFilm || project.agentDraft ? "video" : "image");
  const [shotCount, setShotCount] = useState("");
  const [review, setReview] = useState(null);
  const [working, setWorking] = useState("");
  const [error, setError] = useState("");
  const [removeId, setRemoveId] = useState(null);
  const [framesOpen, setFramesOpen] = useState(false);
  const [scriptOpen, setScriptOpen] = useState(!shots.length);
  const gate = useRef(false);
  const active = (activeId === "last" ? shots.at(-1) : shots.find(shot => shot.id === activeId)) || shots[0];
  const selectedIds = shots.filter(shot => chosen.includes(shot.id)).map(shot => shot.id);
  const finishedIds = shots.filter(shot=>chosen.includes(shot.id)&&getShotNodes(project,shot).video?.run?.status==="completed").map(shot=>shot.id);
  const plan = storyboardPlan(project, selectedIds, kind, generationContext);
  const reviewLatest = review && storyboardPlan(project, review.shotIds, review.kind, generationContext);
  const problem = plan.items.some(item => item.error);
  const proposal = project.textProposal;
  const boardProposal = proposal && !proposal.input?.nodeId && !proposal.input?.scopedEdit;
  const aiBusy = textConfigured === false || Boolean(working || project.textRequest || proposal);
  const summary = problem ? "待核价" : plan.items.length && plan.items.every(item => item.quote?.billingMode === "own_key")
    ? "自带 Key" : displayCredits(plan.credits) + " 积分";

  async function perform(label, work) {
    if (gate.current) return;
    gate.current = true;
    setWorking(label); setError("");
    try { await work(); }
    catch (failure) { setError(failure.message || "操作未完成，请重试。"); }
    finally { gate.current = false; setWorking(""); }
  }
  function requestText(input) {
    if (aiBusy) return;
    void perform("text", () => onTextAction(input));
  }
  function add() {
    void perform("add", async () => {
      await onEdit(current => addStoryboardShots(current, [{}], generationContext));
      setActiveId("last"); setRemoveId(null);
    });
  }
  function toggle(id) {
    setChosen(ids => ids.includes(id) ? ids.filter(item => item !== id) : [...ids, id]);
  }
  function confirmGeneration() {
    if (!review || review.plan.signature !== reviewLatest.signature) return;
    void perform("generate", async () => {
      setReview(null);
      await onGenerate(review);
    });
  }

  function openReview(kind, shotIds, purpose) {
    if (gate.current || !shotIds.length) return;
    setReview({ kind, shotIds, purpose, plan: storyboardPlan(project, shotIds, kind, generationContext) });
  }

  return <section className="cs-workbench" aria-label="分镜工作台">
    <header className="cs-titlebar">
      <div className="cs-heading"><span className="cs-symbol"><Clapperboard size={21}/></span><h2>分镜工作台</h2></div>
      {onBack && <button className="cs-back" type="button" onClick={onBack}><ArrowLeft size={15}/>返回节点画布</button>}
    </header>
    <div className="cs-body">
      {shortFilm && <ShortFilmFlow project={project} shots={shots} busy={Boolean(working || project.textRequest)}
        aiBusy={aiBusy} hasProposal={Boolean(proposal)} onLibrary={onShowLibrary}
        onAI={() => requestText(shortFilmTextInput(project))}
        onDraft={() => void perform("draft", async () => {
          await onEdit(current => applyShortFilmShots(current, generationContext));
          setScriptOpen(false);
        })}
        onStage={(kind, ids) => openReview(kind, ids, "stage")}
        onFilm={ids => void perform("film", () => onAddToFilm(ids))}/>}
      <section className="cs-script">
        <button type="button" className="cs-script-toggle" aria-expanded={scriptOpen} onClick={() => setScriptOpen(open => !open)}>
          <FileText size={17}/><strong>创作剧本</strong>{!scriptOpen && script && <span>{script}</span>}<ChevronDown size={16}/></button>
        {scriptOpen && <div className="cs-script-body">
          <DraftField purpose="text" multiline label="剧本内容" value={script} onChange={text => onEdit(current => setStoryboardScript(current, text))}
            rows={3} placeholder="粘贴一段剧本或故事梗概，AI 可以把它拆成逐镜可编辑的草案。"/>
          {Array.from(script.trim()).length > 16000 && <small role="status">AI 单次拆镜可读 16,000 字符，发送前可确认节选。</small>}
          {(!shortFilm || shots.length > 0) && <div className="cs-script-foot"><small><span title="short-drama-storyboard">{ASSIST_MODEL_NAME}</span> · {tokenBillingHint}</small>
            <div className="cs-split-settings"><label>镜头数<select aria-label="拆分镜头数" value={shotCount} onChange={event => setShotCount(event.target.value)}>
              <option value="">自动</option>{Array.from({length:16},(_,i) => <option key={i+1} value={i+1}>{i+1} 镜</option>)}
            </select></label><button type="button" className="cs-accent" disabled={aiBusy || !script.trim()}
              onClick={() => requestText({action:"split",script,...(shotCount && {shot_count:Number(shotCount)})})}><Sparkles size={15}/>AI 拆镜</button></div></div>}
        </div>}
      </section>
      {shots.length>0 && <section className="cs-script">
        <button type="button" className="cs-script-toggle" aria-expanded={framesOpen} onClick={()=>setFramesOpen(value=>!value)}>
          <ImageIcon size={17}/><strong>分镜预览与切分</strong><span>已绑定 {shots.filter(s=>s.frame).length} / {shots.length}</span><ChevronDown size={16}/></button>
        {framesOpen && <Suspense fallback={<small>正在打开分镜图…</small>}><StoryboardFrames project={project} owner={owner} active={active}
          context={generationContext} onSelect={setActiveId} onEdit={onFrameEdit} onRun={onFrameRun} /></Suspense>}
      </section>}
      {boardProposal && <PromptProposal proposal={proposal} project={project} context={generationContext}
        onApply={mutate => perform("apply", async () => { await onApplyProposal(mutate); if (proposal.input.action === "split") setScriptOpen(false); })}
        onDismiss={() => perform("discard", onDismissProposal)} busy={Boolean(working)}/>}
      {error && <p className="cs-error" role="alert">{error}</p>}
      <div className="cs-layout">
        <section className="cs-list-panel" aria-label="镜头列表">
          <header><div><h3>镜头列表</h3><span>{shots.length} 镜</span></div><button type="button" onClick={add}
            disabled={Boolean(working || (shortFilm && !shots.length))}><Plus size={15}/>添加镜头</button></header>
          {shots.length ? <>
            <label className="cs-select-all"><input type="checkbox" checked={selectedIds.length === shots.length}
              ref={el => { if (el) el.indeterminate = Boolean(selectedIds.length && selectedIds.length < shots.length); }}
              onChange={event => setChosen(event.target.checked ? shots.map(shot => shot.id) : [])}/>全选镜头</label>
            <ol className="cs-shot-list">{shots.map((shot,i) => {
              const shotNodes = getShotNodes(project, shot);
              return <li key={shot.id} className={active?.id === shot.id ? "cs-active-shot" : undefined}>
                <input type="checkbox" aria-label={"选择镜头 " + (i + 1)} checked={chosen.includes(shot.id)} onChange={() => toggle(shot.id)}/>
                <button type="button" className="cs-select-shot" aria-current={active?.id === shot.id ? "true" : undefined}
                  onClick={() => { setActiveId(shot.id); setRemoveId(null); }}>
                  <span className="cs-number">{seq(i + 1)}</span>
                  {(shot.frame || shotNodes.image?.run?.status === "completed") && <ShotThumbnail owner={owner} projectId={project.id} node={shot.frame || shotNodes.image}/>}
                  <span className="cs-shot-name"><strong>{shot.title || "未命名镜头"}</strong>
                    <small>{shot.suggestedDuration > 0 && shot.suggestedDuration + " 秒 · "}图{runLabel(shotNodes.image)} · 视频{runLabel(shotNodes.video)}</small></span>
                </button>
                {shortFilm && Object.keys(modes).map(type => shotNodes[type]?.run?.status === "failed" && <button key={type}
                  type="button" className="cs-retry-shot" disabled={Boolean(working)} aria-label={`重试镜头 ${i + 1} ${modes[type]}`}
                  onClick={() => openReview(type, [shot.id], "retry")}><RotateCcw size={14}/>{`重试${modes[type]}`}</button>)}
              </li>;
            })}</ol>
          </> : <p className="cs-list-empty">拆解剧本后，镜头会按故事顺序显示在这里。也可以手动添加第一镜。</p>}
        </section>
        <div className="cs-detail-panel">
          {active ? <>
            <ShotEditor key={active.id} project={project} owner={owner} context={generationContext} shot={active}
              index={shots.indexOf(active)} kind={kind} setKind={setKind} onEdit={onEdit} onAssist={requestText} aiBusy={aiBusy}/>
            <div className="cs-shot-actions">
              {onShowLibrary && <button type="button" onClick={onShowLibrary}>打开项目素材库</button>}
              <button type="button" disabled={active === shots[0]} onClick={() => { setActiveId(active.id); onEdit(current => moveStoryboardShot(current, active.id, -1)); }}><ArrowUp size={14}/>上移</button>
              <button type="button" disabled={active === shots.at(-1)} onClick={() => { setActiveId(active.id); onEdit(current => moveStoryboardShot(current, active.id, 1)); }}><ArrowDown size={14}/>下移</button>
              {removeId !== active.id ? <button type="button" className="cs-remove" onClick={() => setRemoveId(active.id)}><Trash2 size={14}/>移出分镜表</button>
                : <div className="cs-remove-confirm"><span>保留画布节点，移出此镜？</span>
                  <button type="button" onClick={() => setRemoveId(null)}>取消</button>
                  <button type="button" onClick={() => perform("remove", async () => { await onEdit(current => removeStoryboardShot(current, active.id)); setRemoveId(null); })}>确认移出</button>
                </div>}
            </div>
          </> : <div className="cs-empty-edit"><Clapperboard size={32}/><h3>还没有分镜</h3>{!shortFilm && <button type="button" onClick={add} disabled={Boolean(working)}><Plus size={15}/>手动添加镜头</button>}</div>}
        </div>
      </div>
    </div>
    <footer className="cs-generate-bar">
      <div><ListChecks size={17}/><strong>已选 {selectedIds.length} 镜</strong>{selectedIds.length > 0 && <span>{modes[kind]} · {summary}</span>}</div>
      <div className="cs-finish-actions">{onAddToFilm && <button type="button" disabled={!finishedIds.length||Boolean(working)}
        onClick={()=>void perform("film",()=>onAddToFilm(finishedIds))}>{working==="film"?"正在准备…":`加入成片${finishedIds.length?"（"+finishedIds.length+" 镜）":""}`}</button>}
      <button type="button" className="cs-accent" disabled={!selectedIds.length || Boolean(working)} onClick={() => openReview(kind, selectedIds)}>
        {working === "generate" ? "正在提交…" : "查看生成清单"}</button>
      </div>
    </footer>
    {review && <GenerateReview project={project} snapshot={review} latest={reviewLatest} working={working === "generate"} onClose={() => setReview(null)} onConfirm={confirmGeneration}/>}
  </section>;
}
