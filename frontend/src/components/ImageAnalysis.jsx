import { useContext, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Copy, ImagePlus, Loader2, ScanSearch } from "lucide-react";
import { tokenBillingHint } from "../lib/textBilling";
import { ASSIST_MODEL_NAME, canvasTextFailure, canvasTextReceipt, fetchCanvasText } from "../lib/creationCanvasText";
import { analysisImageData, clearAnalysisTask, readAnalysisTask, rememberAnalysisTask } from "../lib/imageAnalysis";
import { usePlatformStatus } from "../lib/modelBadges";
import { PromptAssistSession } from "../lib/promptAssistSession";
import { prepareReferenceImage, REFERENCE_FILE_ACCEPT } from "../lib/referenceImage";

const primary = "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-accent px-4 text-sm font-semibold text-bg-primary transition hover:brightness-110 disabled:opacity-45";
const secondary = "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-border-default px-3 text-sm text-text-secondary hover:bg-bg-elevated disabled:opacity-50";
const dimensions = ["画质标签", "主体", "外貌特征", "服装", "场景环境", "光影气氛", "风格", "构图/镜头", "情绪与氛围", "材质与细节"];

export default function ImageAnalysis({ file, references = [], currentPrompt, onApply, onBack, onClose }) {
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
  const picker = useRef(null);
  const image = useRef(null);
  const output = useRef(null);
  const active = useRef(false);
  const lock = useRef(false);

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
      setPreview({ url, name: normalized.name });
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
        const input = { action: "image-analysis", image: analysisImageData(image.current) };
        task = { id: crypto.randomUUID(), input };
        // Keep only the ID for recovery, never the image or answer.
        rememberAnalysisTask(session.owner, task);
        setPending({ id: task.id });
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
        setResult(response);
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
      {!recovering && <div className="flex min-w-0 flex-col gap-2">
        <input type="file" hidden ref={picker} accept={REFERENCE_FILE_ACCEPT} aria-label="选择反推图片" disabled={locked}
          onChange={e => { select(e.target.files?.[0]); e.target.value = ""; }}/>
        <button type="button" disabled={locked} aria-label={preview ? "更换反推图片" : "上传反推图片"}
          onClick={() => picker.current.click()} onDragOver={e => e.preventDefault()}
          onDrop={e => { e.preventDefault(); select(e.dataTransfer.files[0]); }}
          className="relative flex min-h-40 flex-1 flex-col items-center justify-center gap-2 overflow-hidden rounded-xl border border-dashed border-border-default bg-bg-primary text-sm text-text-secondary enabled:hover:border-accent md:min-h-72">
          {preview ? <img ref={image} className="absolute inset-0 size-full object-contain" src={preview.url} alt="反推原图"
            onLoad={() => setReady(true)} onError={() => { setReady(false); setPreview(null); setMessage("图片无法显示，请重新选择。"); }}/> :
            <><ImagePlus size={28} className="text-accent"/>点击选择或拖入图片<small className="text-text-muted">单张最多 32 MB</small></>}
        </button>
        <div className="flex min-w-0 items-center justify-between gap-2 text-xs text-text-muted">
          <span className="truncate" title={preview?.name}>{preview?.name}</span>
          {selected && !locked && <button className="min-h-9 shrink-0 text-accent" type="button" onClick={() => picker.current.click()}>更换图片</button>}
        </div>
        {references.length > 1 && !locked && <div className="flex flex-wrap gap-1.5" role="group" aria-label="从参考图选择">
          {references.map((ref, i) => <button type="button" key={i} aria-pressed={selected === ref}
            className={secondary + " aria-pressed:border-accent aria-pressed:text-accent"} onClick={() => select(ref)}>图{i + 1}</button>)}
        </div>}
      </div>}
      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">{result ? "中文提示词" : recovering ? "上次反推任务" : "从图片提取提示词"}</h3>
          <span className="text-xs text-text-secondary">{result ? canvasTextReceipt(result) : ASSIST_MODEL_NAME}</span>
        </div>
        {result ? <>
          <textarea ref={output} className="min-h-44 w-full flex-1 resize-y rounded-lg border border-border-default bg-bg-primary p-3 text-base leading-7 focus:border-accent"
            aria-label="反推结果" maxLength={6000} value={suggestion} rows={9}
            onChange={e => { setSuggestion(e.target.value); setCopied(false); }}/>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={secondary} disabled={!suggestion.trim()} onClick={copy}>
              {copied ? <Check size={15}/> : <Copy size={15}/>}{copied ? "已复制" : "复制"}</button>
            <button type="button" className={primary + " flex-1"} disabled={!suggestion.trim() || suggestion.length > 6000}
              onClick={() => onApply(suggestion.trim())}>{currentPrompt.trim() ? "替换正面提示词" : "填入正面提示词"}<ArrowRight size={15}/></button>
          </div>
        </> : pending ? <>
          <p className="text-sm leading-6 text-text-secondary">关闭窗口不会取消已提交的请求。重新打开「提示词反推」可查询原任务，查询不扣积分。</p>
          <button type="button" className={primary} disabled={busy} onClick={run}>
            {busy && <Loader2 size={16} className="animate-spin"/>}{busy ? "正在处理…" : "查询原任务"}</button>
          {missing && !busy && <button type="button" className={secondary} onClick={() => {
            finish(pending); setRecovering(false); setMessage("");
          }}>清除查询记录</button>}
        </> : <>
          <p className="text-sm leading-6 text-text-secondary">从以下十个维度还原画面，生成一段可编辑、可复用的中文绘画提示词。</p>
          <ul className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm text-text-secondary">
            {dimensions.map((name, i) => <li key={name} className="flex items-center gap-2 py-1">
              <span className="font-mono text-xs text-accent">{String(i+1).padStart(2, "0")}</span>{name}
            </li>)}
          </ul>
          <div className="mt-auto border-t border-border-subtle pt-3 text-xs leading-5 text-text-muted">
            <p>确认后发送压缩图片，使用平台积分。{tokenBillingHint}。</p>
          </div>
          {!session.owner ? <button type="button" className={primary} onClick={() => { onClose(); session.login?.(); }}>登录后反推</button>
            : <button type="button" className={primary} disabled={busy || !ready || paused} onClick={run}>
              <ScanSearch size={16}/>{paused ? "模型已暂停服务" : "开始反推"}</button>}
        </>}
        {message && <p role="status" className="text-sm leading-6 text-text-secondary">{message}</p>}
      </div>
    </div>
  </section>;
}
