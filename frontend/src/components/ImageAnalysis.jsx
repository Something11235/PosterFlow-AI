import { useContext, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Bookmark, Check, ChevronDown, Copy, FileText, ImagePlus, Loader2, ScanSearch } from "lucide-react";
import { tokenBillingHint } from "../lib/textBilling";
import { ASSIST_MODEL_NAME, canvasTextFailure, canvasTextReceipt, fetchCanvasText } from "../lib/creationCanvasText";
import { IMAGE_RATIOS, imageResolutionSpec } from "../lib/provider";
import { appendReferenceFiles } from "../lib/referenceSelection";
import { saveCustomPreset } from "../lib/presets";
import { analysisImageData, clearAnalysisTask, imageGeometry, readAnalysisTask, rememberAnalysisTask, reversePreview, reverseTarget, sampleImage } from "../lib/imageAnalysis";
import { usePlatformStatus } from "../lib/modelBadges";
import { PromptAssistSession } from "../lib/promptAssistSession";
import { prepareReferenceImage, REFERENCE_FILE_ACCEPT } from "../lib/referenceImage";

const primary = "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-accent px-4 text-sm font-semibold text-bg-primary transition hover:brightness-110 disabled:opacity-45";
const secondary = "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-border-default px-3 text-sm text-text-secondary hover:bg-bg-elevated disabled:opacity-50";
const dimensions = ["画质标签", "主体", "外貌特征", "服装", "场景环境", "光影气氛", "风格", "构图/镜头", "情绪与氛围", "材质与细节"];

const modes = {
  restore: ["精准还原", "还原主体、空间关系与光色，分别描述每个主体的动作和细节。", "例如，重点还原左侧人物的动作和前景的反光"],
  style: ["风格提取", "保留画风、色彩、用光和笔触，方便把同样的风格用到新题材。", "例如，重点提取纸张质感和色彩搭配"],
  character: ["人物提取", "只写人物外貌、服饰、表情和动作。请选择能看清人物的图片。", "例如，只提取右侧穿白衣的人物"],
  layout: ["构图提取", "保留主体位置、大小、遮挡和留白，用通用形体描述布局。", "例如，重点描述海报上方的留白和画面动线"],
  remix: ["创意改写", "只改你指定的部分，保留其余画面特征。", "例如，把白天改成雨夜，保留人物、机位和构图"],
};

const field = "mt-1.5 min-h-10 w-full rounded-lg border border-border-default bg-bg-primary px-2 text-sm text-text-primary focus:border-accent";

function PromptPreview({ options, submitted = false }) {
  const { system, user } = reversePreview(options);
  const [copied, setCopied] = useState(null);
  const content = useRef(null);
  const text = "系统提示词\n" + system + "\n\n用户提示词\n" + user;
  const incomplete = !options.width || (options.focus === "remix" && !options.note);

  async function copyAll() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied({ text, label: "已复制" });
    } catch {
      if (!content.current) return;
      window.getSelection()?.selectAllChildren(content.current);
      setCopied({ text, label: "已选中，请手动复制" });
    }
  }

  return <details className="group rounded-lg border border-border-default open:border-accent/50">
    <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg px-3 text-sm font-medium text-text-primary hover:bg-bg-elevated [&::-webkit-details-marker]:hidden">
      <FileText size={16} className="shrink-0 text-accent"/>
      {submitted ? "查看本次提示词" : "查看实际提示词"}
      <span className="ml-auto text-xs font-normal text-text-secondary">{submitted ? "已提交" : "免费预览"}</span>
      <ChevronDown size={15} className="shrink-0 text-text-secondary group-open:rotate-180"/>
    </summary>
    <div className="border-t border-border-subtle px-3 pb-3">
      <div className="flex items-center justify-between gap-2 py-1 text-xs text-text-secondary">
        <p>{submitted ? "本次随压缩图发送的文字" : incomplete ? "补齐设置后自动更新" : "随设置更新，可滚动查看全文"}</p>
        <button type="button" onClick={copyAll} className="inline-flex min-h-9 shrink-0 items-center gap-1 text-accent">
          <Copy size={13}/>{copied?.text === text ? copied.label : "复制全部"}
        </button>
      </div>
      <div ref={content} role="region" aria-label="反推指令全文" tabIndex={0}
        className="max-h-60 select-text space-y-3 overflow-y-auto rounded-md bg-bg-primary p-3 text-sm leading-6 text-text-secondary [overflow-wrap:anywhere]">
        <div><h4 className="mb-1 font-semibold text-text-primary">系统提示词</h4>
          <p className="whitespace-pre-wrap">{system}</p></div>
        <div className="border-t border-border-subtle pt-2"><h4 className="mb-1 font-semibold text-text-primary">用户提示词</h4>
          <p className="whitespace-pre-wrap">{user}</p></div>
      </div>
    </div>
  </details>;
}

function Palette({ colors }) {
  const [feedback, setFeedback] = useState("");
  async function copyColor(hex) {
    try { await navigator.clipboard.writeText(hex); setFeedback("已复制 " + hex); }
    catch { setFeedback("色值 " + hex); }
  }
  if (!colors.length) return null;
  return <div className="text-xs text-text-secondary">
    <div className="mb-2 flex items-center justify-between">
      <span>主要配色 · 估算占比</span><span role="status">{feedback || "点击复制色值"}</span>
    </div>
    <div className="flex gap-1">
      {colors.map(({ hex, percent }) => <button type="button" key={hex} onClick={() => copyColor(hex)}
        aria-label={"复制色值 " + hex} className="group min-w-0 flex-1 hover:text-accent">
        <span className="mb-1 block h-7 rounded border border-black/10 group-hover:ring-1 group-hover:ring-accent" style={{ backgroundColor: hex }}/>
        <span className="block font-mono text-[11px]">{hex}</span>{percent || "<1"}%
      </button>)}
    </div>
  </div>;
}

function SavePreset({ text }) {
  const [name, setName] = useState("");
  const [saved, setSaved] = useState("");
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  async function save() {
    if (saving || !name.trim() || !text) return;
    setSaving(true);
    try {
      await saveCustomPreset({ id: "custom-" + crypto.randomUUID(), name: name.trim(), category: "图片反推",
        prompt: text, cover: "", source: "custom", updatedAt: new Date().toISOString() });
      window.dispatchEvent(new Event("posterflow:preset-added"));
      setSaved(text);
      setEditing(false);
      setName("");
    } catch { setError("无法写入本机预设库，请复制提示词保存。"); }
    finally { setSaving(false); }
  }
  if (!editing) return <button type="button" className={secondary} disabled={!text || saved === text}
    onClick={() => { setEditing(true); setError(""); }}><Bookmark size={15}/>{saved && saved === text ? "已存入预设库" : "存为预设"}</button>;
  return <div className="order-last w-full space-y-2 text-xs text-text-secondary">
    <div>保存到当前浏览器的预设库，只保存文字。</div>
    <div className="flex gap-2">
      <input className={field + " mt-0 min-w-0 flex-1"} aria-label="预设名称" placeholder="输入预设名称" maxLength={60} value={name}
        onChange={e => setName(e.target.value)}/>
      <button type="button" className={secondary} disabled={saving} onClick={() => setEditing(false)}>取消</button>
      <button type="button" className={secondary} disabled={!text || !name.trim() || saving} onClick={save}>保存</button>
    </div>
    {error && <p role="alert">{error}</p>}
  </div>;
}

export default function ImageAnalysis({ file, references = [], currentPrompt, currentModel, settings = {}, onApply, onBack, onClose }) {
  const session = useContext(PromptAssistSession);
  const paused = usePlatformStatus("gpt-6.3-astra") === "paused";
  const [pending, setPending] = useState(() => readAnalysisTask(session.owner));
  const [recovering, setRecovering] = useState(Boolean(pending));
  const [selected, setSelected] = useState(file || references[0]);
  const [preview, setPreview] = useState(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [result, setResult] = useState(null);
  const [suggestion, setSuggestion] = useState("");
  const [copied, setCopied] = useState(false);
  const [missing, setMissing] = useState(false);
  const [focus, setFocus] = useState("restore");
  const [adapt, setAdapt] = useState(true);
  const [language, setLanguage] = useState("auto");
  const [notes, setNotes] = useState({});
  const note = notes[focus] || "";
  const [colors, setColors] = useState([]);
  const [useRatio, setUseRatio] = useState(false);
  const [useReference, setUseReference] = useState(false);
  const target = adapt ? reverseTarget(currentModel) : "general";
  const autoLanguage = target === "mj" ? "en" : "zh";
  const reverseOptions = {
    focus, target, language: language === "auto" ? autoLanguage : language,
    note: note.trim(), width: preview?.width, height: preview?.height,
  };
  const geometry = ready && preview ? imageGeometry(preview.width, preview.height, settings.ratios || []) : null;
  const { spec, files = [] } = settings;
  const batch = geometry && spec && !spec.disabled && appendReferenceFiles(files, [preview.file], spec.limit, spec);
  const valid = suggestion.trim() && suggestion.trim().length <= 6000;

  function apply() {
    try {
      onApply(suggestion.trim(), {
        ratio: useRatio && geometry?.nearest,
        reference: useReference && batch?.added ? preview.file : null,
      });
    } catch (e) { setMessage(e.message || "请检查参考图与画幅。"); }
  }

  function imageLoaded(e) {
    const img = e.currentTarget;
    setPreview(prev => ({ ...prev, width: img.naturalWidth, height: img.naturalHeight }));
    try { setColors(sampleImage(img)); } catch { setColors([]); }
    setReady(true);
  }

  const picker = useRef(null);
  const image = useRef(null);
  const output = useRef(null);
  const active = useRef(false);
  const lock = useRef(false);
  const [previousResult, setPreviousResult] = useState(null);

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  useEffect(() => {
    if (!selected || recovering) return;
    let url;
    const controller = new AbortController();
    prepareReferenceImage(selected, { maxBytes: 32 * 1024 * 1024, signal: controller.signal }).then(normalized => {
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(normalized);
      setPreview({ url, name: normalized.name, file: normalized });
    }).catch(e => {
      if (!controller.signal.aborted) setMessage(e.message || "无法读取图片，请换一张试试。");
    });
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [selected, recovering]);

  function select(next) {
    if (!next || next === selected || busy || pending || result) return;
    setPreview(null);
    setReady(false);
    setSelected(next);
    setSuggestion("");
    setPreviousResult(null);
    setMessage("");
  }

  function finish(task) {
    clearAnalysisTask(session.owner, task.id);
    setPending(null);
    setMissing(false);
  }

  async function run() {
    if (lock.current || !session.owner || (!pending && (paused || !ready || !image.current))) return;
    lock.current = true;
    setBusy(true);
    setMessage("");
    let task = pending;
    try {
      if (!task) {
        const input = { action: "image-analysis", image: analysisImageData(image.current), reverseOptions };
        task = { id: crypto.randomUUID(), input };
        // Keep only the ID for recovery, never the image or answer.
        rememberAnalysisTask(session.owner, task);
        setPending({ id: task.id, submittedOptions: reverseOptions });
      }
      const response = await fetchCanvasText(session.authHeaders, task, !pending);
      if (!active.current) return;
      if (response.status === "processing") {
        setMessage("原任务仍在处理，稍后可再次查询。");
        return;
      }
      finish(task);
      Promise.resolve(session.refresh?.()).catch(() => {});
      if (response.status === "succeeded" && response.prompt?.trim()) {
        // A recovered ID has no settings. Never reconstruct a historical prompt from a new form.
        const completed = { ...response, submittedOptions: task.submittedOptions ?? task.input?.reverseOptions };
        setPreviousResult(completed);
        setCopied(false);
        setResult(completed);
        setSuggestion(response.prompt.trim());
      } else {
        setRecovering(false);
        setMessage(canvasTextFailure(response, "未获得有效提示词，请重试。"));
      }
    } catch (e) {
      if (!active.current) return;
      if (!task) setMessage(e.message || "图片处理失败，请换一张试试。");
      else if (pending && e.code === "CANVAS_AI_NOT_FOUND") {
        setMissing(true);
        setMessage("暂未查到原任务，可稍后再查，或清除本次查询记录。");
      } else if (!pending && (e.notSubmitted || [400, 401, 403, 413, 423, 429].includes(e.status))) {
        finish(task);
        setMessage(e.message || "未提交，请稍后重试。");
      } else setMessage("暂未确认结果，请查询原任务，无需重新提交。");
    } finally {
      lock.current = false;
      if (active.current) setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(suggestion.trim());
      setCopied(true);
      setMessage("");
    } catch {
      output.current?.select();
      setMessage("已选中提示词，请用系统复制功能复制。");
    }
  }

  const locked = Boolean(pending || result || busy);
  return <section className="p-4 sm:p-6">
    {onBack && <button type="button" className="mb-3 flex min-h-9 items-center gap-2 text-sm text-text-secondary hover:text-accent" onClick={onBack}>
      <ArrowLeft size={15}/>返回工具箱
    </button>}
    <div className={recovering ? "mx-auto max-w-xl" : "grid gap-4 sm:gap-6 md:grid-cols-[minmax(0,4fr)_minmax(0,5fr)]"}>
      {!recovering && <div className="flex min-w-0 flex-col gap-2 md:sticky md:top-4 md:max-h-[34rem]">
        <input type="file" hidden ref={picker} accept={REFERENCE_FILE_ACCEPT} aria-label="选择反推图片" disabled={locked}
          onChange={e => { select(e.target.files?.[0]); e.target.value = ""; }}/>
        <button type="button" disabled={locked} aria-label={preview ? "更换反推图片" : "上传反推图片"}
          onClick={() => picker.current.click()} onDragOver={e => e.preventDefault()}
          onDrop={e => { e.preventDefault(); select(e.dataTransfer.files[0]); }}
          className="relative flex min-h-40 flex-1 flex-col items-center justify-center gap-2 overflow-hidden rounded-xl border border-dashed border-border-default bg-bg-primary text-sm text-text-secondary enabled:hover:border-accent md:min-h-72">
          {preview ? <img ref={image} className="absolute inset-0 size-full object-contain" src={preview.url} alt="反推原图"
            onLoad={imageLoaded} onError={() => { setReady(false); setPreview(null); setMessage("图片无法显示，请重新选择。"); }}/> :
            <><ImagePlus size={28} className="text-accent"/>点击选择或拖入图片<small className="text-text-muted">单张最多 32 MB</small></>}
        </button>
        <div className="flex min-w-0 items-center justify-between gap-2 text-xs text-text-muted">
          <span className="truncate tabular-nums" title={preview?.name}>{geometry
            ? preview.width + " × " + preview.height + " px · " + geometry.ratio : preview?.name}</span>
          {selected && !locked && <button className="min-h-9 shrink-0 text-accent" type="button" onClick={() => picker.current.click()}>更换图片</button>}
        </div>
        {geometry && <Palette key={preview.url} colors={colors}/>}
        {(references.length > 1 || (references.length > 0 && !references.includes(selected))) && !locked && <div className="flex flex-wrap gap-1.5" role="group" aria-label="从参考图选择">
          {references.map((ref, i) => <button type="button" key={i} aria-pressed={selected === ref}
            className={secondary + " aria-pressed:border-accent aria-pressed:text-accent"} onClick={() => select(ref)}>图{i + 1}</button>)}
        </div>}
      </div>}
      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">{result ? "反推结果" : recovering ? "上次反推任务" : "反推模式"}</h3>
          <span className="text-xs text-text-secondary">{result ? canvasTextReceipt(result) : ASSIST_MODEL_NAME}</span>
        </div>
        {result ? <>
          <textarea ref={output} className="min-h-44 w-full flex-1 resize-y rounded-lg border border-border-default bg-bg-primary p-3 text-base leading-7 focus:border-accent"
            aria-label="反推结果" value={suggestion} rows={9}
            onChange={e => { setSuggestion(e.target.value); setCopied(false); }}/>
          {suggestion.trim().length > 6000 && <p role="alert">提示词超过 6000 字，请精简后再填入。</p>}
          {geometry && <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-text-secondary">
            {geometry.nearest && <label className="flex items-center gap-2">
              <input type="checkbox" className="size-4 accent-accent" checked={useRatio} onChange={e => setUseRatio(e.target.checked)}/>
              {geometry.exact ? "套用原图比例" : "套用最接近的比例"} {IMAGE_RATIOS[geometry.nearest]}
            </label>}
            {batch?.added ? <label className="flex items-center gap-2">
              <input type="checkbox" className="size-4 accent-accent" checked={useReference} onChange={e => setUseReference(e.target.checked)}/>
              追加为参考图
            </label> : <span className="text-xs text-text-muted">{batch?.duplicates ? "已在参考图中" : "当前无法追加参考图"}</span>}
          </div>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={secondary} disabled={!suggestion.trim()} onClick={copy}>
              {copied ? <Check size={15}/> : <Copy size={15}/>}{copied ? "已复制" : "复制"}</button>
            <SavePreset text={valid ? suggestion.trim() : ""}/>
            <button type="button" className={primary + " grow"} disabled={!valid}
              onClick={apply}>{currentPrompt?.trim() ? "替换正面提示词" : "填入正面提示词"}<ArrowRight size={15}/></button>
          </div>
          {result.submittedOptions && <PromptPreview options={result.submittedOptions} submitted/>}
          <button type="button" className="flex min-h-9 items-center gap-1 self-start text-sm text-accent" onClick={() => {
            if (recovering) {
              // Only a request ID survives reopening. Never attach the recovered text to a different photo.
              setPreviousResult(null);
              setSuggestion("");
              setSelected(null);
            }
            setResult(null); setRecovering(false); setUseRatio(false); setUseReference(false); setMessage(""); setCopied(false);
          }}><ArrowLeft size={14}/>{recovering ? "重新选择图片" : "返回调整"}</button>
        </> : pending ? <>
          <p className="text-sm leading-6 text-text-secondary">关闭窗口不会取消已提交的请求。重新打开「提示词反推」可查询原任务，查询不扣积分。</p>
          <button type="button" className={primary} disabled={busy} onClick={run}>
            {busy && <Loader2 size={16} className="animate-spin"/>}{busy ? "正在处理…" : "查询原任务"}</button>
          {missing && !busy && <button type="button" className={secondary} onClick={() => {
            finish(pending); setRecovering(false); setMessage("");
          }}>清除查询记录</button>}
        </> : <>
          <div>
            <div role="group" aria-label="反推模式" className="grid grid-cols-3 gap-1 rounded-xl bg-bg-primary p-1 sm:grid-cols-5">
              {Object.entries(modes).map(([key, [title]]) => <button key={key} type="button" aria-pressed={focus === key}
                className="min-h-10 rounded-lg border border-transparent text-xs font-medium text-text-secondary hover:text-accent aria-pressed:border-accent/50 aria-pressed:bg-accent/15 aria-pressed:text-accent"
                onClick={() => setFocus(key)}>{title}</button>)}
            </div>
            <p className="mt-2 text-sm leading-6 text-text-secondary">{modes[focus][1]}</p>
          </div>
          <div className="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-3 text-sm">
            <label>适配生图模型
              <select className={field} value={adapt ? "current" : "general"} onChange={e => setAdapt(e.target.value === "current")}>
                <option value="current">{imageResolutionSpec(currentModel)?.label || "当前模型（通用）"}</option>
                <option value="general">通用描述</option>
              </select>
            </label>
            <label>输出语言
              <select className={field} value={language} onChange={e => setLanguage(e.target.value)}>
                <option value="auto">自动（{autoLanguage === "zh" ? "中文" : "英文"}）</option>
                <option value="zh">简体中文</option><option value="en">英文</option>
              </select>
            </label>
          </div>
          <label className="text-sm">
            <span className="float-right text-xs tabular-nums text-text-muted">{note.length}/300</span>
            {focus === "remix" ? "改写要求（必填）" : "补充要求（选填）"}
            <textarea className={field + " resize-y py-2 leading-6"} rows={2} maxLength={300}
              placeholder={modes[focus][2]} value={note} onChange={e => setNotes({ ...notes, [focus]: e.target.value })}/>
          </label>
          <PromptPreview options={reverseOptions}/>
          {focus === "restore" && <details className="text-xs leading-5 text-text-secondary">
            <summary className="cursor-pointer">查看十个观察维度</summary>
            <p className="mt-1">{dimensions.join("、")}。只写适用的部分。</p>
          </details>}
          {previousResult && <button type="button" className="self-start text-sm text-accent" onClick={() => { setResult(previousResult); setMessage(""); }}>回到上次结果</button>}
          <div className="mt-auto border-t border-border-subtle pt-3 text-xs leading-5 text-text-muted">
            <p>每次开始反推会发送压缩图和反推设置，使用平台积分。{tokenBillingHint}。</p>
          </div>
          {!session.owner ? <button type="button" className={primary} onClick={() => { onClose(); session.login?.(); }}>登录后反推</button>
            : <button type="button" className={primary} disabled={busy || !ready || paused || (focus === "remix" && !note.trim())} onClick={run}>
              <ScanSearch size={16}/>{paused ? "模型已暂停服务" : "开始反推"}</button>}
        </>}
        {message && <p role="status" className="text-sm leading-6 text-text-secondary">{message}</p>}
      </div>
    </div>
  </section>;
}
