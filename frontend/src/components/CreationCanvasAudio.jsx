import { usePlatformStatus } from "../lib/modelBadges";
import { displayCredits } from "../lib/credits";
import { useEffect, useRef, useState } from "react";
import { AudioLines, Link2, Mic2, X } from "lucide-react";
import { canvasAudioInputs, canvasAudioModelName, canvasAudioRecoveryMessage, canvasAudioValues, probeCanvasAudioDuration } from "../lib/creationCanvasAudio";
import { canvasNodeDownloads, readCanvasDownload } from "../lib/creationCanvasDownloads";
import { buildSeedAudioParameters, loadSeedAudioConnection, seedAudioAccess, seedAudioApi, seedAudioConnectionScope } from "../lib/seedAudio";
import { useSeedAudioQuote } from "../lib/useSeedAudioQuote";
import AudioTrackPlayer from "./studio/AudioTrackPlayer";
import AudioTaskDetails from "./studio/AudioTaskDetails";
import SeedTtsForm from "./studio/SeedTtsForm";
import SeedAudioForm from "./studio/SeedAudioForm";
import SeedAudioMedia from "./studio/SeedAudioMedia";
import SeedAudioConnection from "./studio/SeedAudioConnection";
import { CanvasDownloadAction } from "./CreationCanvasExport";
import useCanvasNodeMedia from "./useCanvasNodeMedia";

function Output({ item, scope }) {
  const url = useCanvasNodeMedia(scope.owner, scope.projectId, item);
  const [subtitle, setSubtitle] = useState(null);
  const [unplayable, setUnplayable] = useState("");
  async function previewSubtitle(event) {
    if (!event.currentTarget.open || subtitle?.loading || subtitle?.text != null) return;
    setSubtitle({ loading: true });
    try {
      const blob = await readCanvasDownload(item, scope);
      const limit = 64 * 1024;
      const text = await blob.slice(0, limit).text();
      setSubtitle({ text, clipped: blob.size > limit });
    } catch (error) { setSubtitle({ error: error.message }); }
  }
  return <article className="cc-audio-output">
    <strong>{item.label}</strong>
    {item.kind === "audio" && <AudioTrackPlayer src={url} label={item.label}/>}
    {item.kind === "video" && <video controls playsInline preload="metadata" src={url} aria-label={item.label} onError={() => setUnplayable(url)}/>}
    {url && unplayable === url && <p>浏览器无法播放此文件，可下载原件。</p>}
    {item.kind === "subtitle" && <details className="cc-subtitle-preview" onToggle={previewSubtitle}><summary>查看字幕内容</summary>
      {subtitle?.loading ? <p>正在读取字幕…</p> : subtitle?.error ? <p role="status">{subtitle.error}</p> :
      <><pre>{subtitle?.text}</pre>{subtitle?.clipped && <small>预览显示前 64 KB，下载可查看完整字幕。</small>}</>}</details>}
    <div className="cc-audio-actions"><CanvasDownloadAction item={item} scope={scope}/></div>
  </article>;
}

export default function CreationCanvasAudio({ project, node, scope, user, authHeaders, onClose, onPatch, onRun, onCancel, onRefresh }) {
  const speech = node.type === "tts";
  const title = speech ? "语音合成" : "音频生成";
  const dialog = useRef(null);
  const [values, setValues] = useState(() => canvasAudioValues(node));
  const [direct, setDirect] = useState(node.audioReferences || []);
  const [connection, setConnection] = useState(() => loadSeedAudioConnection(scope.owner));
  const [config, setConfig] = useState(null);
  const [configError, setConfigError] = useState("");
  const [retry, setRetry] = useState(0);
  const [working, setWorking] = useState(false);
  const [uploads, setUploads] = useState(0);
  const [failure, setFailure] = useState("");
  const [probeAttempt, setProbeAttempt] = useState(0);
  const [probeError, setProbeError] = useState(null);
  const run = node.run;
  const pending = run?.status === "pending";
  const preparing = pending && run.phase === "preparing";
  const inputs = canvasAudioInputs(project, { ...node, audioValues: values, audioReferences: direct });
  const platform = connection.mode !== "own_key";
  const unavailable = speech ? !config?.tts_configured || !platform : config?.platform_configured === false;
  const paused = usePlatformStatus(inputs.values.model, connection.mode) === "paused";
  const connectionScope = seedAudioConnectionScope(connection);
  const access = seedAudioAccess(connection, user);
  const recoveryMessage = pending ? canvasAudioRecoveryMessage(run, connection) : "";
  const probeKey = JSON.stringify(inputs.missingDurations);
  const probeContext = useRef(null);
  probeContext.current = { onPatch, inputs, measured: node.audioMeasured };
  const pricing = useSeedAudioQuote(inputs.values, inputs.references, config, {
    enabled: platform && !pending && !inputs.unavailable.length && !inputs.missingDurations.length,
  });
  const quote = pricing.quote;
  const outputs = canvasNodeDownloads(project, node);
  const reusable = outputs.filter(item => ["audio", "video"].includes(item.kind));
  const mediaKinds = values.mode === "reference" ? ["audio", "image", "video"] : [values.mode === "dubbing" ? "video" : "audio"];
  const service = { ...connection, ...access, authHeaders, config, identity: scope.owner };
  const uploadChanged = busy => setUploads(count => Math.max(0, count + (busy ? 1 : -1)));
  let validation = "";
  try { buildSeedAudioParameters(inputs.values, inputs.references); }
  catch (error) { validation = error.message; }
  if (speech && !platform) validation = "语音合成仅支持平台积分，请先在音频服务配置中切换。";
  else if (speech && config?.tts_configured === false) validation = "平台语音合成服务暂未开通。";
  if (inputs.unavailable.length) validation = "请先为「" + inputs.unavailable.join("、") + "」准备好素材。";
  useEffect(() => {
    if (!platform || pending || probeKey === "[]") return;
    const controller = new AbortController();
    const missing = probeContext.current.inputs.missingDurations;
    async function measure() {
      const results = await Promise.allSettled(missing.map(input => probeCanvasAudioDuration(scope.owner, scope.projectId, input, controller.signal)));
      if (controller.signal.aborted) return;
      const current = probeContext.current;
      const measurements = Object.fromEntries(Object.entries(current.measured || {}).filter(([key]) => current.inputs.durationKeys.includes(key)));
      let changed = false;
      for (const [index, result] of results.entries()) {
        if (result.status === "fulfilled" && current.inputs.durationKeys.includes(missing[index].key)) {
          measurements[missing[index].key] = result.value;
          changed = true;
        }
      }
      if (changed) current.onPatch({ audioMeasured: measurements });
      const failed = missing.filter((_, i) => results[i].status === "rejected");
      if (failed.length) setProbeError({ key: probeKey, message: "无法读取「" + failed.map(input => input.name).join("、") + "」的时长，请重新读取或替换素材。" });
    }
    void measure();
    return () => controller.abort();
  }, [platform, pending, probeKey, probeAttempt, scope.owner, scope.projectId]);
  useEffect(() => {
    const el = dialog.current;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    const read = event => { if (event.detail?.identity === scope.owner) setConnection(loadSeedAudioConnection(scope.owner)); };
    window.addEventListener("posterflow:seed-audio-connection", read);
    return () => window.removeEventListener("posterflow:seed-audio-connection", read);
  }, [scope.owner]);
  useEffect(() => {
    const controller = new AbortController();
    setConfigError("");
    seedAudioApi("/config", { signal: controller.signal }).then(setConfig).catch(error => {
      if (!controller.signal.aborted) setConfigError(error.message || "音频服务配置读取失败。");
    });
    return () => controller.abort();
  }, [retry]);
  function changeValues(next) {
    setValues(next);
    onPatch({ model: next.model, audioValues: next });
    setFailure("");
  }
  function changeReferences(next) {
    setDirect(next);
    onPatch({ audioReferences: next });
    setFailure("");
  }
  async function submit() {
    if (working) return;
    setFailure("");
    setWorking(true);
    try {
      const result = await onRun({ signature: inputs.signature, connectionScope, reservedCredits: platform ? quote?.reserved_credits : 0 });
      if (result?.quoteChanged) pricing.refresh();
    } catch (error) { setFailure(error.message || "任务未能开始。"); }
    finally { setWorking(false); }
  }
  return <dialog className="cc-dialog cc-audio-dialog" ref={dialog} aria-label={title} onCancel={event => { if (event.target === dialog.current) { event.preventDefault(); onClose(); } }}>
    <header><h2>{speech ? <Mic2 size={19}/> : <AudioLines size={19}/>}{title}</h2><button type="button" aria-label={speech ? "关闭语音合成节点" : "关闭音频节点"} onClick={onClose}><X size={18}/></button></header>
    {speech && platform ? <p className="cc-tts-service">{canvasAudioModelName(values.model)} · 平台积分 · MP3</p> :
    <SeedAudioConnection identity={scope.owner} session={user ? {user} : null} config={config} connection={{...connection,model:values.model}} disabled={working || pending || uploads>0} canvas
      onChange={setConnection}/>}
    <fieldset disabled={pending || working}>
      {project.edges.some(edge => edge.to === node.id) && <div className="cc-audio-inputs"><strong><Link2 size={14}/>来自画布连线</strong>
        {project.edges.filter(edge => edge.to === node.id).map(edge => {
          const source = project.nodes.find(input => input.id === edge.from);
          return source && <div key={edge.id}>{source.title}{source.type === "prompt" && source.text && <small>{source.text}</small>}</div>;
        })}</div>}
      {speech ? <>
        {inputs.values.prompt !== (values.prompt || "").trim() && <p>合成时先朗读上方连接的提示词，再朗读下方文本。</p>}
        <SeedTtsForm identity={scope.owner} authHeaders={authHeaders} values={values} onChange={changeValues} voices={config?.tts_voices} disabled={pending || working}/>
      </> : <SeedAudioForm key={connectionScope} allowTts={false} values={values} onChange={changeValues} references={inputs.references} onReferencesChange={changeReferences}
        mediaSlot={<SeedAudioMedia key={values.mode} kinds={mediaKinds} references={direct} onChange={changeReferences}
          connection={service} onBusyChange={uploadChanged} connected={inputs.connected} voiceCount={values.voices?.length || 0}/>}
        connection={service} onBusyChange={uploadChanged} disabled={pending || working} showPrompt/>}
    </fieldset>
    {configError && <p role="alert">{configError} <button onClick={() => setRetry(n => n + 1)}>重读配置</button></p>}
    {run && <div className="cc-audio-receipt" role="status"><strong>{({ completed: "已完成", pending: "待确认", failed: "未完成" })[run.status]}</strong>
      {(recoveryMessage || run.message) && <p>{recoveryMessage || run.message}</p>}{run.billingMode === "platform" && Number.isFinite(run.chargedCredits) && <p>实际结算 {displayCredits(run.chargedCredits)} 积分</p>}
      <AudioTaskDetails key={run.requestId} requestId={run.requestId} model={canvasAudioModelName(run.model)}/></div>}
    {outputs.length > 0 && <section className="cc-audio-outputs" aria-label="音频任务结果">
      {outputs.map(item => <Output key={run.requestId + "-" + item.id} item={item} scope={scope}/>)}
      {speech && outputs.some(item => !item.assetId) && <button type="button" disabled={working} onClick={async () => {
        setFailure(""); setWorking(true);
        try { await onRefresh(); } catch (error) { setFailure(error.message); }
        finally { setWorking(false); }
      }}>刷新试听链接</button>}
      {reusable.length > 1 && <label>下游连线使用<select value={reusable.some(item => item.index === node.outputIndex) ? node.outputIndex : (reusable.find(item => item.kind === "audio") || reusable[0]).index}
        onChange={event => onPatch({ outputIndex: Number(event.target.value) })}>{reusable.map(item => <option key={item.id} value={item.index}>{item.label}</option>)}</select></label>}
    </section>}
    {(failure || !pending && validation) && <p role="status">{failure || validation}</p>}
    {!pending && platform && !inputs.unavailable.length && inputs.missingDurations.length > 0 && <p role="status">{probeError?.key === probeKey
      ? <>{probeError.message} <button type="button" onClick={() => { setProbeError(null); setProbeAttempt(n => n + 1); }}>重新读取时长</button></> : "正在读取素材时长…"}</p>}
    {!pending && platform && pricing.error && <p role="status">{pricing.error} <button type="button" onClick={pricing.refresh}>重新报价</button></p>}
    <footer><span>{pending ? (run.billingMode === "own_key" ? "原任务使用自带 Key" : "原任务使用平台积分") : platform ?
      (speech && quote ? quote.characters + " 个计费字符 · " + quote.reserved_credits + " 积分" :
       quote ? "预计计费 " + Number((quote.estimated_duration_ms / 1000).toFixed(2)) + " 秒" +
        (quote.estimate_source === "stems" ? "（" + quote.estimated_tracks + " 条音轨合计）" : "") +
        "，预留 " + quote.reserved_credits + " 积分，完成后按实际用量结算" : pricing.pending ? "正在估算…" : "") : "自带 Key"}</span>
      {preparing ? <button onClick={onCancel}>取消准备</button> :
        <button className="cc-primary" type="button" disabled={working || uploads > 0 || Boolean(recoveryMessage) || !pending && Boolean(paused || validation || (platform && (quote?.reserved_credits == null || unavailable)) || access.needsKey || access.needsEndpoint)}
          onClick={submit}>{working ? "正在处理…" : pending ? "查询原任务" : speech ? (run?.status === "completed" ? "重新合成" : "开始合成") : run?.status === "completed" ? "重新生成音频" : "生成音频"}</button>}
    </footer>
  </dialog>;
}
