import ImageToolButton from "./ImageToolButton";
import { ReferenceStrip } from "./CanvasReferenceOrder";
import { referenceLayout, sourceStatus } from "../lib/canvasReferenceOrder.js";
import { useEffect, useRef, useState } from "react";
import { ASSIST_MODEL_NAME } from "../lib/creationCanvasText";
import { createPortal } from "react-dom";
import { Aperture, ArrowRight, AudioLines, CircleAlert, Film, LoaderCircle, MoreHorizontal, Play,
  Plus, ScanLine, Sparkles, X } from "lucide-react";
import useCanvasNodeMedia from "./useCanvasNodeMedia";
import { canvasAudioModelName, canvasAudioValues } from "../lib/creationCanvasAudio";
import { CANVAS_NODE_TYPES, isCanvasAudioNode } from "./creationCanvasLayout";
import { CANVAS_ICONS } from "./creationCanvasIcons";
import CanvasNodeParameters from "./CanvasNodeParameters";
import CanvasImageChoices from "./CanvasImageChoices";
import CanvasReferenceContent from "./CanvasReferenceContent";
import ReferenceUploadProgress from "./ReferenceUploadProgress";
import VideoProgress from "./studio/VideoProgress";
import ModelPicker from "./ModelPicker";
import WebReference from "./WebReference";

import CanvasTimelineMedia from "./CanvasTimelineMedia.jsx";
import { canvasNodeDownloads } from "../lib/creationCanvasDownloads.js";

function NodeAudioPlayer({owner,projectId,item,onOpen,action}) {
  const url=useCanvasNodeMedia(owner,projectId,item);
  const [duration,setDuration]=useState(0);
  return <div className="cc-node-player">
    <button type="button" title={action} aria-label={action} onClick={onOpen}>
      {item.assetId && duration>0 && duration<=180000
        ? <CanvasTimelineMedia audio assetId={item.assetId} scope={{owner,projectId}} endMs={duration}/>
        : <><AudioLines size={18}/><span>{item.label}</span></>}
    </button>
    <audio controls src={url||undefined} aria-label={item.label} preload={item.assetId?"metadata":"none"}
      onLoadedMetadata={event=>setDuration(Math.round(event.currentTarget.duration*1000))}/>
  </div>;
}

export default function CreationCanvasCard({
  node, shotHint, projectId, owner, position, selected, connectSource, list, quote, inputs, outgoing, staleFrame, menuOpen, onEdit, extracting, frameStatus,
  scope, referenceLabel, highlighted, onHighlight, onAssign, onOrder, onOrderChange,
  onSelect, onConnectStart, onConnectEnd, onRun, onCancel, onUpload, onExtract, onNextShot, onOpenAudio, onVideoAudio, onText, onAssist, onMenu, onModelChange, onParamChange,
}) {
  const Icon = CANVAS_ICONS[node.type];
  const spec = CANVAS_NODE_TYPES[node.type];
  const media = useCanvasNodeMedia(owner, projectId, node);
  const [badMedia, setBadMedia] = useState(null);
  const [acting, setWorking] = useState(false);
  const working = acting || extracting;
  const [draft, setDraft] = useState(node.text || "");
  const updateText = text => { setDraft(text); onText(node.id, text); };
  const field = useRef(null);
  const uploader = useRef(null);
  const [expanded, setExpanded] = useState(false);
  const isGeneration = node.type === "image" || node.type === "video";
  const layout = isGeneration && referenceLayout(quote, inputs);
  const only = layout?.items?.length === 1 && layout.items[0].node;
  const showInputs = layout?.slots?.length > 0 && !(only && only.type !== "frame" && sourceStatus(only,frameStatus)
    && (!layout.pair || layout.auto));
  const inputNotice = layout?.items?.map(({node:n,label}) => {
    const status = sourceStatus(n,frameStatus);
    return status && (showInputs || n.type === "frame") ? label+" · "+status : "";
  }).find(Boolean);
  const speech = node.type === "tts";
  const audioAction = speech ? "设置语音合成" : "打开音频参数";
  const audioOutputs=isCanvasAudioNode(node) && node.run?.status==="completed"
    ? canvasNodeDownloads(null,node).filter(item=>item.kind==="audio") : [];
  const audioItem=audioOutputs.find(item=>item.index===node.outputIndex)||audioOutputs[0];
  const isPending = node.run?.status === "pending";
  const isPreparing = isPending && node.run.phase === "preparing";
  const pendingText = node.type === "video" && node.run?.message || "等待原任务结果";
  const isFailed = node.run?.status === "failed";
  const hasMedia = Boolean(media && media !== badMedia);
  const hasOutput = Boolean((node.run ? node.run.status === "completed" : true) && (node.assetId || media));
  useEffect(() => {
    if (document.activeElement !== field.current) setDraft(node.text || "");
  }, [node.text]);
  const act = async action => {
    if (working) return;
    setWorking(true);
    try { await action(); } finally { setWorking(false); }
  };
  const cost = quote?.billingMode === "own_key" ? (quote.imageCount > 1 ? `${quote.imageCount} 张 · 自带 Key` : "自带 Key") : Number.isFinite(quote?.credits)
    ? quote.imageCount > 1 ? `${quote.imageCount} 张 · ${quote.credits} 积分`
      : `预计 ${quote.credits} 积分${node.type === "image" ? " / 张" : ""}` : "";
  const reservation = quote?.reservedCredits > quote?.credits ? `预留 ${quote.reservedCredits} 积分` : "";
  const runLabel = isPending ? "查询原任务" : quote?.needsDuration ? "读取时长" : hasOutput ? "重新生成" : node.type === "image" ? "生成图片" : "生成视频";
  const canReceive = !["reference", "prompt"].includes(node.type);
  const stateText = isPending ? "待确认" : isFailed ? "未完成" : hasOutput ? "已就绪" : "";
  const displayMedia = <>{node.type === "video"
    ? <video src={media} controls playsInline preload="metadata" onError={() => setBadMedia(media)} aria-label={node.title} />
    : <button className="cc-media-preview" title="放大图片" onClick={() => setExpanded(true)}><img src={media} draggable={false} alt={node.title} onError={() => setBadMedia(media)} /></button>}</>;
  const outputPort = <button type="button" className={`cc-port cc-out ${connectSource === node.id ? "cc-armed" : ""}`}
    data-output-port={node.id} aria-label={`从${node.title}输出`} aria-pressed={connectSource === node.id}
    onClick={event => { if (list || event.detail === 0) onConnectStart(node.id); }}>{list ? <>输出<ArrowRight size={12} /></> : <i />}</button>;
  const inputPort = canReceive && <button className={`cc-port cc-in ${connectSource && connectSource !== node.id ? "cc-available" : ""}`}
    data-input-port={node.id} aria-label={`连接到${node.title}输入`} onClick={() => onConnectEnd(node.id)}>
    {list ? <><Plus size={12} />输入</> : <i />}</button>;
  return <article className={`cc-node cc-kind-${node.type}${selected ? " cc-selected" : ""}${highlighted ? " cc-ref-highlight" : ""}`}
    style={{ "--cc-node-color": spec.color, ...(list ? {} : { left: position.x, top: position.y, width: position.width, height: position.height }) }}
    data-node-id={node.id} data-canvas-node-type={node.type} aria-label={node.title} onPointerDown={() => onSelect(node.id)}>
    {!list && ["n", "e", "s", "w", "nw", "ne", "sw", "se"].map(edge =>
      <span key={edge} aria-hidden="true" className={"cc-resize cc-resize-" + edge} data-resize={edge} title="拖动调整节点大小" />)}
    <header className="cc-node-header" data-node-handle={node.id} tabIndex={list ? undefined : 0}
      role="group" aria-label={`${node.title}节点位置`} aria-description={list ? undefined : "方向键移动，Alt 加方向键调整大小，按住 Shift 可加快"}
      title={list ? undefined : "拖动节点，或聚焦后用方向键移动"}>
      <div className="cc-node-icon"><Icon size={15} /></div>
      <h3>{node.title}</h3>
      {layout && !isPending && (layout.slots.length > 0 || layout.maxImages > 0) &&
        <button className="cc-ref-open" title="选择来源、调整素材顺序" aria-label={node.title+"的素材顺序"}
          type="button" disabled={working} onClick={()=>onOrder(null)}>
          {layout.pair ? "首尾帧" : "素材"+(layout.items.length ? " "+layout.items.length : " +")}
        </button>}
      {node.type === "prompt" && <WebReference compact plain value={draft} onChange={updateText}/>}
      {node.type === "reference" && <WebReference compact imageOnly disabled={working}
        onImage={file => act(() => onUpload(node.id, file, true))}/>}
      <button className="cc-more" aria-expanded={menuOpen} aria-label={`${node.title}节点操作`} onClick={() => onMenu(node.id)}><MoreHorizontal size={17} /></button>
    </header>
    <div className="cc-node-contents">
      {shotHint && <div className="cc-shot-hint" title={"在分镜工作台修改 · " + shotHint}>{shotHint}</div>}
      {node.type === "prompt" ? <textarea ref={field} aria-label="节点提示词" placeholder="输入提示词，可连接生图或视频节点…" value={draft}
        onChange={e => updateText(e.target.value)} />
      : node.type === "reference" ? <CanvasReferenceContent node={node} media={media} hasMedia={hasMedia} uploader={uploader} working={working}
        onUpload={file => act(() => onUpload(node.id, file))} onExpand={() => setExpanded(true)} onMediaError={() => setBadMedia(media)} />
      : audioItem ? <NodeAudioPlayer action={audioAction} key={node.run.requestId+"-"+audioItem.id} item={audioItem} owner={owner} projectId={projectId} onOpen={()=>onOpenAudio(node.id)}/>
      : isCanvasAudioNode(node) ? <button className="cc-placeholder cc-audio-summary" type="button" onClick={() => onOpenAudio(node.id)}>
        {isPending ? <LoaderCircle className="cc-spin" size={23}/> : <Icon size={26}/>}
        <strong>{canvasAudioModelName(isPending && node.run.model || canvasAudioValues(node).model)}</strong>
        <span>{isPending || isFailed ? node.run.message || "任务待确认" : node.run?.outputs?.length ? node.run.outputs.length + " 个结果文件" : speech ? node.audioValues?.prompt?.trim()?.slice(0,48) || (inputs.length ? "已连接提示词，点击选择音色" : "输入朗读文本或连接提示词") : "设置配声、翻配或分轨"}</span>
      </button>
      : quote?.upload ? <div className="cc-upload-progress"><ReferenceUploadProgress progress={quote.upload} /></div>
      : quote?.videoProgress ? <div className="cc-video-progress"><VideoProgress key={node.run.requestId} {...quote.videoProgress} compact /></div>
      : hasMedia && !staleFrame ? displayMedia
      : showInputs && !working && !isPending && !isFailed ? <ReferenceStrip target={node.id} layout={layout} scope={scope}
          onOpen={onOrder} onHighlight={onHighlight} onAssign={onAssign} connecting={connectSource}
          onChange={change=>onOrderChange({...change,stamp:layout.stamp})}/>
      : <div className={`cc-placeholder cc-placeholder-${node.type}`}>
        {isPending || working ? <LoaderCircle className="cc-spin" size={21} /> : isFailed ? <CircleAlert size={21} /> : node.type === "video" ? <Film size={24} /> : node.type === "frame" ? <ScanLine size={25} /> : <Aperture size={24} />}
        <span>{extracting ? "正在提取尾帧…" : staleFrame ? "视频已变化，请重新取帧" : badMedia && badMedia === media ? "素材暂时无法预览" : isPreparing ? "准备素材中" : isPending ? pendingText : isFailed ? node.run?.message || "生成未完成" : node.type === "video" ? "视频预览" : node.type === "image" ? "分镜预览" : "视频末帧"}</span>
      </div>}
      <CanvasImageChoices node={node} onEdit={onEdit}/>
      {hasMedia && !staleFrame && (node.type === "image" || node.type === "frame" || (node.type === "reference" && (node.assetKind || "image") === "image")) &&
        <ImageToolButton className="absolute bottom-1.5 right-1.5" source={{ name: node.filename || node.title, url: media }} />}
    </div>
    {isGeneration && quote && <div className="cc-node-model">
      <ModelPicker billingMode={quote.billingMode} aria-label={`${node.title}的模型`} value={quote.model || ""} disabled={isPending || working || !quote.options.length}
        onChange={model => onModelChange(node.id, model)} options={quote.options} className="cc-model-picker"/>
    </div>}
    {isGeneration && quote && <CanvasNodeParameters title={node.title} quote={quote} disabled={isPending || working}
      onModelChange={model => onModelChange(node.id, model)} onChange={(key, value) => onParamChange(node.id, quote.model, key, value)} />}
    <footer className="cc-node-footer">
      {node.type === "prompt" ? <><button type="button" title="Prompt Engineering Patterns · ZenStory" onClick={() => onAssist(node.id)}><Sparkles size={13}/>AI 助写 <small>{ASSIST_MODEL_NAME}</small></button><span title="原文完整保留，提交时按连接的模型分别校验">{Array.from(draft).length} 字符</span></>
      : node.type === "reference" ? <><span title={node.filename}>{node.filename || "参考素材"}</span><button onClick={() => uploader.current?.click()}>{hasMedia ? "替换" : "选择"}</button></>
      : isCanvasAudioNode(node) ? <><span>{inputs.length} 个连接输入</span><button className="cc-run" onClick={() => onOpenAudio(node.id)}><Icon size={13}/>{node.run ? "查看任务" : audioAction}</button></>
      : isGeneration ? <>{node.type === "video" && node.run?.status === "completed" && <button type="button" title="连接音频节点为视频配声" onClick={() => onVideoAudio(node)}><AudioLines size={13}/>配声</button>}<span title={quote?.error || [cost, reservation, quote?.model, quote?.promptInfo?.extra ? "合计超出 " + quote.promptInfo.extra + " 字符，确认后只发送节选" : ""].filter(Boolean).join(" · ")}>{quote?.error || reservation || cost || (quote?.needsDuration ? "待核对报价" : stateText)}</span>{isPreparing ? <button className="cc-run"
        onClick={() => onCancel(node.id,node.run.requestId)}><X size={12}/>取消准备</button> : <button className="cc-run" disabled={working || Boolean((quote?.error || inputNotice) && !isPending)} title={!isPending && inputNotice || undefined}
        onClick={() => act(() => onRun(node.id, node.run?.requestId || null, quote))}>{working ? <LoaderCircle className="cc-spin" size={12}/> : <Play size={11} fill="currentColor" />}{quote?.promptInfo?.extra && !isPending && !quote.needsDuration ? "核对节选" : runLabel}</button>}</>
      : <><button className="cc-run" disabled={working} onClick={() => act(() => onExtract(node.id))}>{working ? <LoaderCircle className="cc-spin" size={12}/> : <ScanLine size={12}/>}{hasOutput ? "重新取帧" : "提取尾帧"}</button>
        {hasOutput && !staleFrame && <>
          <button disabled={working} onClick={() => onNextShot(node,"image")}>接生图</button>
          <button disabled={working} onClick={() => onNextShot(node,"video")}>接视频</button>
        </>}</>}
    </footer>
    {!list && <>{inputPort}{outputPort}
      {referenceLabel && <span aria-hidden="true" className="cc-ref-wire">{referenceLabel}</span>}</>}
    {list && <div className="cc-list-ports">{inputPort}<span>{inputs.length ? `输入 ${inputs.length}` : ""}{outgoing ? ` · 输出 ${outgoing}` : ""}</span>{outputPort}</div>}
    {expanded && createPortal(<div className="cc-image-scrim" role="dialog" aria-modal="true" aria-label="图片预览" onClick={() => setExpanded(false)} onKeyDown={e => { if (e.key === "Escape") setExpanded(false); }}>
      <button autoFocus onClick={() => setExpanded(false)} aria-label="关闭预览"><X size={18} /></button><img alt={node.title} src={media} /></div>, document.body)}
  </article>;
}
