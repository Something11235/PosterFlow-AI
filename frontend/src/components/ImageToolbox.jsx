import WebReference from "./WebReference";
import {lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowLeft, ArrowRight, BookOpen, Brush, Camera, Clapperboard, Columns3,
  Grid3X3, Image as ImageIcon, Loader2, Maximize2, Palette, ScanFace, ScanSearch, Shirt, Sparkles, X,
} from "lucide-react";
import { fetchImageBlob } from "../lib/client";
import { prepareReferenceImage } from "../lib/referenceImage";
import { IMAGE_MODEL_OPTIONS, IMAGE_RATIOS } from "../lib/provider";
import { pausedModelMessage, useModelBadges } from "../lib/modelBadges";
import { IMAGE_RECIPES, recipePlan } from "../lib/imageTools";
import { canvasEditCapability } from "../lib/canvasImageEditing";
import ImageAnalysis from "./ImageAnalysis";
import ModelPicker from "./ModelPicker";
import ImageGridSplitter from "./ImageGridSplitter";

const LocalTools=lazy(()=>import("./LocalTools"));
const icons = { turnaround: Columns3, emotions: ScanFace, costume: Shirt, design: BookOpen,
  angles: Camera, storyboard: Clapperboard, background: ImageIcon, style: Palette, expand: Maximize2, detail: Sparkles };
const tile = "flex min-h-12 items-center gap-2 rounded-lg border border-border-subtle bg-bg-tertiary/70 px-3 text-sm font-medium transition hover:border-accent/50 hover:bg-bg-elevated focus-visible:outline-accent";
const primary = "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-accent px-4 text-sm font-semibold text-bg-primary transition hover:brightness-110 disabled:opacity-45";
const inputStyle = "mt-2 w-full rounded-lg border border-border-default bg-bg-primary px-3 py-2 text-sm leading-6 text-text-primary focus:border-accent";

async function readSource(source, authHeaders, authenticated, signal, refresh) {
  let blob;
  if (source.file) blob = source.file;
  else if (source.load) blob = await source.load();
  else if (source.url) {
    const response = await fetch(source.url, { signal, credentials: "omit", referrerPolicy: "no-referrer" });
    if (!response.ok) throw new Error("画布原图暂时无法读取，请检查素材是否过期。");
    blob = await response.blob();
  } else blob = await fetchImageBlob(source.filename, { headers: authHeaders, authenticated, forceRefresh: refresh });
  return prepareReferenceImage(blob, { name: source.name || source.filename || blob?.name, maxBytes: 32 * 1024 * 1024, signal });
}

function RecipeForm({ recipe, file, currentModel, resolution, imageService, onApply, goBack }) {
  const [text, setText] = useState(recipe.prompt);
  const [model, setModel] = useState(currentModel);
  const [error, setError] = useState("");
  const { health } = useModelBadges();
  const { reason, ratio, price } = recipePlan(recipe, model, currentModel, resolution, imageService, file.size);
  const unavailable = reason || pausedModelMessage(model, imageService.billingMode, health);
  return <div className="min-w-0">
    <button type="button" className="mb-3 flex min-h-9 items-center gap-2 text-sm text-text-secondary hover:text-accent" onClick={goBack}>
      <ArrowLeft size={15}/>返回工具箱
    </button>
    <h3 className="mb-4 text-lg font-semibold">{recipe.title}</h3>
    <label className="block text-sm text-text-secondary">正面提示词
      <textarea className={inputStyle} value={text} rows={5} onChange={e => setText(e.target.value)}/>
    </label>
    <WebReference value={text} onChange={setText} plain/>
    {recipe.hint && <p className="text-xs leading-5 text-text-muted">{recipe.hint}</p>}
    {imageService.billingMode === "platform" ?
      <div className="mt-3 text-sm text-text-secondary">图片模型
        <ModelPicker className="mt-2" aria-label="图片模型" value={model} options={IMAGE_MODEL_OPTIONS}
          onChange={next => { setModel(next); setError(""); }}/>
      </div> : <p className="mt-3 break-all text-sm">自定义模型 · {model || "未设置"}</p>}
    <div className="my-3 flex flex-wrap justify-between gap-2 text-sm">
      <span>1 张 · {IMAGE_RATIOS[ratio] || "自动比例"} · PNG</span>
      {!unavailable && <strong className="text-accent" aria-live="polite">{price}</strong>}
    </div>
    {(unavailable || error) && <p role="alert" className="mb-3 text-sm text-amber-300">{unavailable || error}</p>}
    <p className="mb-3 text-xs leading-5 text-text-muted">将替换当前提示词和参考图，保留原图。回到图像创作后，点击生成才会提交。</p>
    <button type="button" className={primary + " w-full"} disabled={Boolean(unavailable) || !text.trim()}
      onClick={() => {
        try { onApply({ file, model, prompt: text.trim(), ratio }); }
        catch (e) { setError(e.message); }
      }}>填入图像创作 <ArrowRight size={16}/></button>
  </div>;
}

function ToolMenu({ choose, onEdit, canvasAllowed }) {
  return <section>
    <h3 className="mb-3 text-sm text-text-secondary">处理图片</h3>
    <div className="grid grid-cols-2 gap-2">
      <button type="button" className={tile} onClick={()=>choose("local")}>裁剪、压缩与格式</button>
      <button type="button" className={tile} onClick={() => choose("split")}>
        <Grid3X3 size={17} className="text-accent"/>图片切分<span aria-hidden="true" className="ml-auto hidden text-xs text-text-muted sm:inline">本机</span>
      </button>
      <button type="button" className={tile + " disabled:opacity-50"} onClick={onEdit} disabled={!canvasAllowed}>
        <Brush size={17} className="text-accent"/>局部重绘
      </button>

    </div>
    <p className="mt-2 text-xs leading-5 text-text-muted">切分在本机完成，不扣积分。{canvasAllowed ? "局部重绘将在无限画布中打开，生成前可确认费用。" : "当前模型未开放无限画布，请先切换图片模型。"}</p>
    <button type="button" className={tile + " mt-3 w-full"} onClick={() => choose("reverse")}>
      <ScanSearch size={17} className="text-accent"/>提示词反推
      <span className="ml-auto text-xs text-text-muted">提取中文提示词</span><ArrowRight size={14}/>
    </button>
    <h3 className="mb-3 mt-5 text-sm text-text-secondary">参考图创作</h3>
    <div className="grid grid-cols-2 gap-2">
      {IMAGE_RECIPES.map(item => {
        const Icon = icons[item.id];
        return <button type="button" key={item.id} className={tile} onClick={() => choose(item)}>
          <Icon className="shrink-0 text-accent" size={17}/>{item.title}
        </button>;
      })}
    </div>
  </section>;
}

export default function ImageToolbox({ source, authHeaders, authenticated, onClose, onSendToCanvas, currentPrompt, onUsePrompt, ...options }) {
  const dialog = useRef(null);
  const body = useRef(null);
  const [attempt, setAttempt] = useState(0);
  const [image, setImage] = useState(null);
  const [failure, setFailure] = useState("");
  const [tool, setTool] = useState(source.analysis || null);
  const analyzing = tool === "reverse";

  useLayoutEffect(() => {
    const node = dialog.current;
    const trigger = document.activeElement;
    node.showModal();
    return () => {
      node.close();
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    if (source.analysis) return;
    const controller = new AbortController();
    let url;
    readSource(source, authHeaders, authenticated, controller.signal, attempt > 0).then(file => {
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(file);
      setImage({ file, url });
    }).catch(e => {
      if (!controller.signal.aborted) setFailure(e.message || "原图暂时无法读取，请重试。");
    });
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [source, authHeaders, authenticated, attempt]);

  function choose(next) {
    setTool(next);
    body.current.scrollTop = 0;
    body.current.focus({ preventScroll: true });
  }
  const goBack = () => choose(null);
  return <dialog ref={dialog} aria-labelledby="toolbox-title" onCancel={e => { e.preventDefault(); onClose(); }}
      onKeyDown={e => e.stopPropagation()} onClick={e => { if (e.target === dialog.current) onClose(); }}
      className="m-auto w-[min(940px,96vw)] max-w-none overflow-hidden rounded-2xl border border-border-default bg-bg-secondary p-0 text-text-primary shadow-2xl backdrop:bg-black/65">
    <header className="flex items-center justify-between border-b border-border-subtle px-4 py-2 sm:px-6">
      <h2 id="toolbox-title" className="text-base font-semibold">{analyzing ? "提示词反推" : "图片创作工具箱"}</h2>
      <button className="grid size-11 place-items-center rounded-lg text-text-muted hover:bg-bg-elevated hover:text-text-primary" type="button" aria-label="关闭工具箱" onClick={onClose}><X size={19}/></button>
    </header>
    <div ref={body} tabIndex={-1} className="max-h-[calc(92dvh-62px)] overflow-y-auto overscroll-contain outline-none">
      {analyzing ? <ImageAnalysis file={image?.file} references={source.files} currentPrompt={currentPrompt}
        currentModel={options.currentModel} settings={options.analysisSettings}
        onApply={onUsePrompt} onClose={onClose} onBack={source.analysis ? null : goBack} />
        : failure ? <div role="alert" className="space-y-4 p-6 text-sm">
        <p>{failure}</p>
        <button className={tile} type="button" onClick={() => { setImage(null); setFailure(""); setAttempt(a => a + 1); }}>重新读取原图</button>
      </div> : !image ? <div role="status" className="flex items-center gap-2 p-8"><Loader2 className="animate-spin" size={18}/>正在读取原图…</div>
        : tool === "local" ? <Suspense fallback={<p>正在打开本机工具…</p>}><LocalTools initialFile={image.file} onBack={goBack} onSendToCanvas={onSendToCanvas}/></Suspense>
        : tool === "split" ? <ImageGridSplitter file={image.file} onSendToCanvas={onSendToCanvas} onBack={goBack}/>
        : <div className="grid gap-4 p-4 sm:gap-6 sm:p-6 md:grid-cols-[minmax(0,4fr)_minmax(0,5fr)]">
          <figure className="flex min-w-0 flex-col gap-2">
            <div className="relative min-h-32 flex-1 overflow-hidden rounded-xl bg-bg-primary md:min-h-64">
              <img className="absolute inset-0 size-full object-contain" src={image.url} alt="工具箱原图"
                onError={() => setFailure("原图无法显示，请确认图片完整或选择其他图片。")}/>
            </div>
            <figcaption className="truncate text-xs text-text-muted" title={image.file.name}>原图 · {image.file.name}</figcaption>
          </figure>
          {tool ? <RecipeForm {...options} recipe={tool} file={image.file} goBack={goBack}/> :
            <ToolMenu choose={choose} canvasAllowed={canvasEditCapability(options.currentModel).kind !== "disabled"}
              onEdit={() => onSendToCanvas([image.file], { redraw: true })}/>}
        </div>}
    </div>
  </dialog>;
}
