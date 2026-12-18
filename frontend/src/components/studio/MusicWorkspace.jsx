import { acceptPauseResponse, usePlatformStatus } from "../../lib/modelBadges";
import RememberService from '../RememberService';
import { useProfile } from '../useServiceProfile';
import { clearProfile, patchProfile, writeProfile } from '../../lib/serviceProfiles';
import MusicPromptField from "./MusicPromptField";
import { userCredits } from "../../lib/credits";
import CommunityPublishButton from "../community/CommunityPublishButton";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownToLine, Check, CircleHelp, Copy, KeyRound, LoaderCircle, Music2, RefreshCw } from "lucide-react";
import { buildMusicParameters, defaultFlow, defaultSuno, downloadMusic, FLOW_VERSIONS, musicApi, musicLength, musicJobCost, musicShouldPoll, musicFromProfile, musicModelConfig, readMusicSession, saveMusicSession, SUNO_VERSIONS } from "../../lib/music";
import { musicHistorySnapshot } from "../../lib/musicHistory";
import { captureDeliveredMedia, isHistoricalMediaQuery, workParameters } from "../../lib/localWorkMedia";
import { AUDIO_OPERATIONS, buildAudioOperationParameters, isRejectedMusicSelection, musicFailedBeforeSubmission, musicOperations, musicReferenceSelection } from "../../lib/musicReferences";
import { useMusicReferences } from "../../lib/useMusicReferences";
import SunoAudioComposer from "./SunoAudioComposer";
import FlowAudioComposer from "./FlowAudioComposer";
import MusicInspiration from "./MusicInspiration";
import ModelPicker from "../ModelPicker";
import { recordModelUse } from "../../lib/modelChoices.js";
import { rememberGuestPrompt } from "../../lib/promptHistory";
import { startVisibleTaskPolling } from "../../lib/taskPolling.js";
import { freshMediaJobs } from "../../lib/mediaCenter.js";
import { useMediaTasks } from "./useMediaTasks.js";
import "./music.css";

const STATUS = { submitting: "正在提交", submitted: "已受理", pending: "等待生成", processing: "生成中", completed: "生成完成", failed: "生成失败", unknown: "状态待确认", submission_unknown: "提交结果待确认" };
function Field({ label, hint, children }) {
  const control = typeof children.type === "string" ? React.cloneElement(children, { "aria-label": label, "aria-description": hint }) : children;
  return <label className="studio-field"><span>{label}</span>{control}{hint && <small>{hint}</small>}</label>;
}
function Select({ value, onChange, label, options }) {
  return <select aria-label={label} value={value} onChange={event => onChange(event.target.value)}>{options.map(option => typeof option === "string" ? <option key={option} value={option}>{option}</option> : <option key={option.value} value={option.value}>{option.label}</option>)}</select>;
}
function mergeJobs(previous, jobs) {
  const byId = new Map(previous.map(job => [job.request_id, job]));
  for (const job of jobs) {
    const selection = byId.get(job.request_id)?.referenceSelection;
    byId.set(job.request_id, selection ? { ...job, referenceSelection: selection } : job);
  }
  return [...byId.values()].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 50);
}

export default function MusicWorkspace({ active, identity, authHeaders, session, account, accountLoading, onLogin, onAccountRefresh, values, onChange, onTaskActivity, bgmIntent, onUseTavernBgm, remixId, onMediaDraft }) {
  const profile = useProfile(identity, 'music');
  const {mode, key = '', endpoint = '', queryTemplate = '', authType = 'bearer'} = profile;
  const [remember, setRemember] = useState(profile.remember);
  const [keyInput, setKeyInput] = useState(key);
  const [configNotice, setConfigNotice] = useState(null);
  const [endpointInput, setEndpointInput] = useState(endpoint);
  const [queryInput, setQueryInput] = useState(queryTemplate);
  const [authInput, setAuthInput] = useState(authType);
  useEffect(() => {
    if (key && mode === 'own_key') patchProfile(identity, 'music', musicModelConfig(values));
  }, [identity, key, mode, values]);
  useEffect(() => {
    setRemember(profile.remember);
    if (profile.invalidated) {
      setKeyInput(''); setEndpointInput(''); setQueryInput(''); setConfigNotice(null);
    }
  }, [profile.invalidated, profile.remember]);
  const [config, setConfig] = useState(null);
  const [jobs, setJobs] = useState([]);
  const [selected, setSelected] = useState("");
  const [results, setResults] = useState({});
  const [queryErrors, setQueryErrors] = useState({});
  const [message, setMessage] = useState("");
  const [submissionError, setSubmissionError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [querying, setQuerying] = useState(false);
  const [downloading, setDownloading] = useState("");
  const [listRevision, setListRevision] = useState(0);
  const pending = useRef(new Map());
  const consumedBgm = useRef(new Set());
  const generateBgm = useRef(null);
  const jobsRef = useRef(jobs); jobsRef.current = jobs;
  const lastQueried = useRef(new Map());
  const submissionDetails = useRef(new Map());
  const scope = `${identity}:${mode}:${key}:${endpoint}:${queryTemplate}:${authType}`;
  const activeCount = jobs.filter(job => job.status === "submitting" || musicShouldPoll(job)).length;
  const hasPending = jobs.some(musicShouldPoll);
  const queryingRef = useRef(null);
  const forms = useRef({ suno: defaultSuno(), flowmusic: defaultFlow(), custom: { ...defaultSuno(), ...defaultFlow(), model: "custom", custom_model: "", custom_version: "", parameter_format: "suno" } });
  const prompts = useRef({ inspiration: "", custom: "" });
  const options = useMemo(() => ({ mode, key, endpoint, queryTemplate, authType, authHeaders }), [mode, key, endpoint, queryTemplate, authType, authHeaders]);
  const audio = useMusicReferences(scope + ':' + (remixId || ''), options);
  const hasDraft = Boolean(audio.items.length || values.prompt || values.lyrics || values.sound_prompt || values.title || values.style || values.negative_tags);
  useEffect(() => { onMediaDraft?.("music", hasDraft); }, [onMediaDraft, hasDraft]);
  const scopeRef = useRef(scope);
  const liveScope = scopeRef.current === scope;
  const current = liveScope ? jobs.find(job => job.request_id === selected) : null;
  const result = results[selected];
  useEffect(() => { onTaskActivity?.(activeCount); }, [activeCount, onTaskActivity]);
  useEffect(() => () => onTaskActivity?.(0), [onTaskActivity]);
  const update = patch => onChange(previous => ({ ...previous, ...patch }));
  const isCustom = values.model === "custom";
  const paused = usePlatformStatus(values.model, mode) === "paused";
  const isSuno = values.model === "suno" || (isCustom && values.parameter_format !== "flowmusic");
  const operation = musicOperations(values.model).includes(values.operation) ? values.operation : "generate";
  const audioOperation = operation !== "generate";
  const audioLimit = operation === "inspo" ? 4 : 1;
  const referenceSelection = musicReferenceSelection(operation, audio.items);
  const rejectedSelection = isRejectedMusicSelection(jobs, referenceSelection);
  const audioSupported = Boolean(config?.audio_operations?.includes(operation)) && (mode === "platform" || endpoint.replace(/\/$/, "") === "https://api.apimart.ai/v1/music/generations");
  const canUpload = Boolean(session && account?.email_verified && account.profile?.status === "active");

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    musicApi("/config", { signal: controller.signal }).then(data => { if (!controller.signal.aborted) setConfig(data); }).catch(error => { if (!controller.signal.aborted) setMessage(error.message); });
    return () => controller.abort();
  }, [active]);

  useEffect(() => {
    scopeRef.current = scope;
    setJobs([]); setSelected(""); setResults({}); setQueryErrors({}); setMessage(""); setSubmissionError(null); setBusy(false); setQuerying(false);
    lastQueried.current.clear();
    submissionDetails.current.clear();
    const submissions = pending.current;
    return () => { for (const controller of submissions.values()) controller.abort(); submissions.clear(); queryingRef.current?.abort(); };
  }, [scope]);

  const canList = Boolean(active && config?.database_configured && (mode === "platform" ? session && config.platform_configured : key));
  useEffect(() => {
    if (!canList) return;
    const controller = new AbortController();
    musicApi("/tasks", { ...options, signal: controller.signal }).then(data => {
      if (controller.signal.aborted) return;
      const records = (data.jobs || []).filter(job => !job.billing_mode || job.billing_mode === mode);
      setJobs(previous => mergeJobs(previous, freshMediaJobs(previous, records)));
      const remembered = readMusicSession(identity, `selected.${mode}`);
      setSelected(previous => previous || (records.some(job => job.request_id === remembered) ? remembered : records[0]?.request_id || ""));
    }).catch(error => { if (!controller.signal.aborted) setMessage(error.message); });
    return () => controller.abort();
  }, [canList, options, mode, identity, listRevision]);

  const refresh = useCallback(async requestId => {
    if (!requestId || queryingRef.current) return "已有任务正在查询，请稍后刷新状态。";
    const controller = new AbortController();
    queryingRef.current = controller;
    lastQueried.current.set(requestId, Date.now());
    setQuerying(true);
    try {
      const historical = isHistoricalMediaQuery(jobsRef.current.find(job => job.request_id === requestId));
      const data = await musicApi(`/tasks/${encodeURIComponent(requestId)}`, { ...options, signal: controller.signal });
      if (controller.signal.aborted) return;
      captureDeliveredMedia(identity, "audio", data, submissionDetails.current.get(requestId), historical);
      setJobs(previous => mergeJobs(previous, [data.job]));
      setResults(previous => ({ ...previous, [requestId]: { ...data, requestId } }));
      setQueryErrors(previous => ({ ...previous, [requestId]: null }));
      lastQueried.current.set(requestId, Date.now());
      setMessage(data.warning || "");
      if (data.credit_balance != null) onAccountRefresh();
    } catch (error) {
      if (!controller.signal.aborted) setQueryErrors(previous => ({ ...previous, [requestId]: {
        message: error.name === "AbortError" ? "查询超时，请稍后刷新原任务。" : error.message,
        code: error.code || "MUSIC_QUERY_UNAVAILABLE",
      } }));
      return "音乐任务查询未完成，请核对服务设置后重试。";
    } finally {
      if (queryingRef.current === controller) { queryingRef.current = null; setQuerying(false); }
    }
  }, [identity, options, onAccountRefresh]);

  const { rememberDraft, outputRef, editorRef } = useMediaTasks({
    remixId, type: "music", active, scope, mode, jobs: liveScope ? jobs : [], errors: queryErrors, references: audio.items,
    ready: liveScope && (mode === "platform" ? Boolean(session) : Boolean(key)), busy: busy || audio.busy,
    select: id => {
      setSelected(id); setMessage("");
      saveMusicSession(identity, `selected.${mode}`, id);
    },
    query: refresh,
    restore: draft => {
      onChange(draft);
      setSubmissionError(null);
      setMessage("已恢复音乐参数，请核对后生成。");
    },
  });

  useEffect(() => {
    if (!hasPending) return;
    return startVisibleTaskPolling(async () => {
      if (queryingRef.current) return false;
      const waiting = jobsRef.current.filter(musicShouldPoll);
      const target = waiting.sort((a,b) => (lastQueried.current.get(a.request_id) || 0) - (lastQueried.current.get(b.request_id) || 0))[0];
      if (!target) return false;
      await refresh(target.request_id);
      return true;
    });
  }, [hasPending, refresh]);

  useEffect(() => {
    if (active && current?.provider_task_id && !results[selected]) refresh(selected);
  }, [active, selected, current?.provider_task_id, results, refresh]);

  function switchModel(model) {
    forms.current[values.model] = values;
    onChange(forms.current[model]);
    setMessage("");
  }
  function switchMode(custom) {
    if (values.custom === custom) return;
    prompts.current[values.custom ? "custom" : "inspiration"] = values.prompt;
    update({ custom, prompt: prompts.current[custom ? "custom" : "inspiration"] });
  }
  function changeBilling(next) {
    if (busy) return;
    if (next === "platform" && values.model === "custom") {
      forms.current.custom = values;
      onChange(defaultSuno());
    }
    if (next === 'own_key' && mode !== next && key && profile.model && values.model !== profile.model) {
      forms.current[values.model] = values;
      const restored = musicFromProfile({...profile, mode:next});
      onChange({...forms.current[restored.model], ...musicModelConfig(restored), prompt:values.prompt || ''});
    }
    patchProfile(identity, 'music', {mode:next});
    setConfigNotice(null);
  }
  function saveKey() {
    const next = keyInput.trim();
    if (!next || /\s/.test(next)) { setConfigNotice({ kind: "error", text: "请填写有效的 API Key，不能包含空格或换行。" }); return; }
    try {
      const target = new URL(endpointInput.trim());
      if (target.protocol !== "https:" || target.username || target.password || target.search || target.hash) throw new Error();
      if (queryInput && (queryInput.match(/\{task_id\}/g) || []).length !== 1) throw new Error();
    } catch { setConfigNotice({ kind: "error", text: "请填写完整的 HTTPS 生成接口；查询地址可留空，如有填写须包含一次 {task_id}。" }); return; }
    writeProfile(identity, 'music', {mode, key:next, endpoint:endpointInput.trim(), queryTemplate:queryInput.trim(),
      authType:authInput, remember, ...musicModelConfig(values)});
    setConfigNotice({kind:'success', text:'配置已应用，生成时验证接口和 Key。'});
    setListRevision(value => value + 1);
  }
  async function generate(event) {
    event.preventDefault();
    if (paused || rejectedSelection) return;
    const running = new Set([...jobsRef.current.filter(job => job.status === "submitting" || musicShouldPoll(job)).map(job => job.request_id), ...pending.current.keys()]);
    if (running.size >= 3) { setMessage("已有 3 个音乐任务正在进行，完成一个后可继续提交。"); return; }
    let parameters;
    try { parameters = audioOperation ? buildAudioOperationParameters(values, operation) : buildMusicParameters(values, { allowCustom: mode === "own_key" }); } catch (error) { setMessage(error.message); return; }
    if (mode === "platform" && !session) { onLogin(); return; }
    if (mode === "own_key" && !key) { setMessage("请先保存 API Key。"); return; }
    if (audioOperation && !session) { onLogin(); return; }
    if (audioOperation && (!audioSupported || !canUpload)) { setMessage("请使用已验证的正常账户，并选择支持音频创作的音乐服务。"); return; }
    if (audioOperation && (audio.busy || audio.ready.length !== audio.items.length || audio.ready.length < 1 || audio.ready.length > audioLimit)) { setMessage(`请添加并等待校验完成：${operation === "inspo" ? "1–4" : "1"} 段参考音频。`); return; }
    if (audioOperation && audio.ready.some(item => item.expires_at * 1000 <= Date.now() + 900000)) { setMessage("音频素材已过期或临近清理，请移除后重新添加。"); return; }
    recordModelUse(identity, mode, values.model);
    const references = audioOperation ? audio.ready.map(item => item.receipt) : [];
    const requestId = crypto.randomUUID(), controller = new AbortController();
    const snapshot = musicHistorySnapshot({...parameters, operation});
    if (!session) rememberGuestPrompt(snapshot.prompt, requestId, Date.now(), snapshot);
    rememberDraft(requestId, values);
    if (submissionDetails.current.size >= 50) submissionDetails.current.delete(submissionDetails.current.keys().next().value);
    submissionDetails.current.set(requestId, {model:parameters.model, prompt:snapshot.prompt,
      parameters:workParameters({...parameters, operation, reference_count:references.length})});
    pending.current.set(requestId, controller);
    setBusy(true); setMessage(""); setSubmissionError(null); setSelected(requestId);
    saveMusicSession(identity, `selected.${mode}`, requestId);
    const placeholder = { request_id: requestId, billing_mode: mode, model: values.model, version: isCustom ? values.custom_version : values.version, operation, reference_count: references.length, referenceSelection, status: "submitting", created_at: new Date().toISOString() };
    setJobs(previous => mergeJobs(previous, [placeholder]));
    try {
      const data = await musicApi(audioOperation ? `/operations/${operation}` : "/generations", { ...options, body: { request_id: requestId, parameters, ...(audioOperation ? { references } : {}) }, signal: controller.signal });
      if (controller.signal.aborted) return;
      captureDeliveredMedia(identity, "audio", data, submissionDetails.current.get(requestId));
      setJobs(previous => mergeJobs(previous, [data.job]));
      if (mode === "platform") onAccountRefresh();
    } catch (error) {
      if (controller.signal.aborted) return;
      // Validation/storage failures before reservation never become paid unknown tasks.
      acceptPauseResponse(values.model, mode, error);
      const rejectedBeforeSubmit = musicFailedBeforeSubmission(error);
      const failed = error.reason_code && !error.submission_unknown;
      setJobs(previous => rejectedBeforeSubmit ? previous.filter(job => job.request_id !== requestId) : mergeJobs(previous, [{ ...placeholder, status: failed ? "failed" : "submission_unknown", error_code: error.reason_code, failure_reason: failed ? error.message : undefined }]));
      setMessage(error.message);
      setSubmissionError({ requestId, message: error.name === "AbortError" ? "提交等待超时，请保留当前请求编号，勿重复生成。" : error.message });
      // A GET recovers an accepted intent; never replay the paid POST.
      if (!rejectedBeforeSubmit) {
        await refresh(requestId);
        if (failed && mode === "platform") onAccountRefresh();
      }
    } finally {
      pending.current.delete(requestId); setBusy(pending.current.size > 0);
    }
  }
  generateBgm.current = generate;
  useEffect(()=>{
    if(!active || !bgmIntent || bgmIntent.identity!==identity || consumedBgm.current.has(bgmIntent.id) || !config || accountLoading)return;
    consumedBgm.current.add(bgmIntent.id);
    if(values.prompt!==bgmIntent.prompt || !values.instrumental){setMessage('BGM 描述已修改，请核对后手动生成。');return;}
    if(mode==='platform' && (!config.platform_configured || !config.database_configured)){setMessage('平台音乐服务暂未就绪，未提交 BGM。');return;}
    if(mode==='platform' && session && (!account || !account.email_verified || account.profile?.status==='frozen' || Number(account.credits?.balance)<2)){setMessage('请完成邮箱验证并确认至少有 2 积分，未提交 BGM。');return;}
    void generateBgm.current({preventDefault(){}});
  },[active,bgmIntent,identity,config,accountLoading,account,session,mode,values.prompt,values.instrumental]);

  async function download(track, format) {
    const id = `${track.audio_index}-${format}`;
    setDownloading(id); setMessage("");
    try { await downloadMusic(format === "wav" ? track.wav_url : track.audio_url, track.title, format); }
    catch (error) { setMessage(error.name === "AbortError" ? "下载超时，可以打开音频链接后保存。" : error.message); }
    finally { setDownloading(""); }
  }
  function selectTask(job) {
    queryingRef.current?.abort();
    setSelected(job.request_id); setMessage("");
    saveMusicSession(identity, `selected.${mode}`, job.request_id);
  }
  const platformBlocked = mode === "platform" && (!config?.platform_configured || (session && (accountLoading || !account || !account.email_verified || account.profile?.status === "frozen" || Number(account.credits?.balance) < 2)));
  const disabled = paused || rejectedSelection || activeCount >= 3 || !config?.database_configured || platformBlocked || (mode === "own_key" && !key) || (audioOperation && (!audioSupported || (session && (!canUpload || audio.busy || !audio.ready.length || audio.ready.length > audioLimit || audio.ready.length !== audio.items.length))));
  const tracks = result?.requestId === selected ? result.tracks || [] : [];
  const canPublishResult = current?.billing_mode === "platform" && current.status === "completed" && current.billing_status === "settled";
  const AudioComposer = operation === "flow_cover" ? FlowAudioComposer : SunoAudioComposer;

  return <div className="studio-page studio-tone-music music-workspace" hidden={!active}>
    <div className="studio-page-title"><div><p className="studio-eyebrow">MUSIC WORKSPACE</p><h1>给灵感，一段旋律。</h1><p>从一句描述或一段歌词开始，用 Suno 与 Flow Music 创作。</p></div><CommunityPublishButton draft={{kind:"music"}}>发布已有音乐</CommunityPublishButton><span className="studio-outline-badge">2 积分 / 次</span></div>
    <div className="music-layout"><form ref={editorRef} tabIndex={-1} className="studio-editor-panel music-editor" onSubmit={generate}>
      <div className="studio-panel-heading"><span><Music2 size={17} />创作设置</span><small>01 / CREATE</small></div>
      <div className="studio-form-body">
        <div className="studio-segments" aria-label="音乐服务方式"><button type="button" disabled={busy} aria-pressed={mode === "platform"} onClick={() => changeBilling("platform")}>平台积分</button><button type="button" disabled={busy} aria-pressed={mode === "own_key"} onClick={() => changeBilling("own_key")}>自定义API Key</button></div>
        {mode === "platform" ? <div className="music-service-note"><span>网站积分 <strong>{!session ? "登录后可用" : accountLoading ? "加载中…" : userCredits(account?.credits?.balance, account?.is_admin, "暂不可用")}</strong></span><p>每次成功生成共 2 积分，返回一首或两首均不加价。提交时预留，生成失败自动退回。</p>{!session && <button type="button" className="studio-secondary" onClick={onLogin}>登录账户</button>}</div> : <div className="music-key-box"><Field label="API Key" hint="使用自己的服务，不扣网站积分。"><input type="password" aria-label="API Key" autoComplete="off" spellCheck={false} value={keyInput} onChange={event => { setKeyInput(event.target.value); setConfigNotice(null); }} /></Field><Field label="音乐生成接口地址" hint="填写服务商的完整 HTTPS 生成接口；支持兼容的异步音乐协议。"><input type="url" aria-label="音乐生成接口地址" value={endpointInput} onChange={event => { setEndpointInput(event.target.value); setConfigNotice(null); }} spellCheck={false} /></Field><Field label="任务查询地址（可选）" hint="用 {task_id} 表示任务编号。留空时使用生成接口同级的 tasks/{task_id}。"><input type="text" aria-label="任务查询地址" value={queryInput} onChange={event => { setQueryInput(event.target.value); setConfigNotice(null); }} spellCheck={false} /></Field><Field label="鉴权方式"><Select label="音乐鉴权方式" value={authInput} onChange={value => { setAuthInput(value); setConfigNotice(null); }} options={[{ value: "bearer", label: "Bearer Token" }, { value: "x-api-key", label: "x-api-key" }]} /></Field>
          <RememberService checked={remember} guest={!session} disabled={busy} onChange={next => { setRemember(next); setConfigNotice(null); }} />
          <div className="music-inline-actions"><button type="button" className="studio-secondary" onClick={saveKey} disabled={busy}>{configNotice?.kind === "success" ? <Check size={15} /> : <KeyRound size={15} />}{configNotice?.kind === "success" ? "已保存" : "保存配置"}</button><button type="button" className="studio-text-button" disabled={busy} onClick={() => { clearProfile(identity, 'music'); setRemember(false); setKeyInput(""); setEndpointInput(""); setQueryInput(""); setAuthInput("bearer"); setConfigNotice({ kind: "info", text: "配置已清除。" }); }}>清除配置</button></div>{configNotice && <p className="music-config-feedback" data-kind={configNotice.kind} role={configNotice.kind === "error" ? "alert" : "status"}>{configNotice.text}</p>}</div>}
        {config && !config.database_configured && <p className="music-config-note">音乐服务暂未配置，配置完成后即可开始生成。</p>}
        {mode === "platform" && config?.database_configured && !config.platform_configured && <p className="music-config-note">平台音乐服务尚未配置，可使用自定义API Key。</p>}
        <div className="music-field-pair"><Field label="音乐模型"><ModelPicker billingMode={mode} aria-label="音乐模型" value={values.model} onChange={switchModel} options={[{ value: "suno", label: "Suno" }, { value: "flowmusic", label: "Flow Music" }, ...(mode === "own_key" ? [{ value: "custom", label: "自定义模型" }] : [])]} /></Field>{isCustom ? <Field label="参数格式"><Select label="参数格式" value={values.parameter_format || "suno"} onChange={parameter_format => update({ parameter_format })} options={[{ value: "suno", label: "Suno 格式" }, { value: "flowmusic", label: "Flow Music 格式" }]} /></Field> : <Field label="模型版本"><Select label="模型版本" value={values.version || (isSuno ? "v6" : "lyria-3-pro")} onChange={version => update({ version })} options={isSuno ? SUNO_VERSIONS : FLOW_VERSIONS} /></Field>}</div>
        {!isCustom && <p className="music-config-note">{isSuno ? "Suno 返回的全部音轨都会展示，平台模式每次共 2 积分。" : "Flow Music 每次请求生成一首，平台模式每次 2 积分。"}</p>}
        {isCustom && <><Field label="自定义模型标识" hint="填写服务商支持的模型名称，请按该模型选择参数格式。"><input aria-label="自定义模型标识" value={values.custom_model || ""} onChange={event => update({ custom_model: event.target.value })} /></Field><Field label="自定义版本（可选）"><input aria-label="自定义版本" value={values.custom_version || ""} onChange={event => update({ custom_version: event.target.value })} /></Field></>}
        {!isCustom && <div className="studio-segments music-operation-picker" aria-label={`${isSuno ? "Suno" : "Flow Music"} 创作方式`}>{musicOperations(values.model).map(name => <button key={name} type="button" aria-pressed={operation === name} onClick={() => update({ operation: name })}>{AUDIO_OPERATIONS[name]}</button>)}</div>}
        {audioOperation && !audioSupported && <p className="music-config-note">当前服务尚未开放音频创作。可以先编辑设置或使用文字创作。</p>}
        {audioOperation && session && !canUpload && <p className="music-config-note">请完成邮箱验证，并使用状态正常的账户添加音频素材。</p>}
        {audioOperation ? <AudioComposer operation={operation} values={values} onChange={onChange} audio={audio} canUpload={canUpload && audioSupported && (mode !== "own_key" || Boolean(key))} onLogin={() => { if (!session) onLogin(); else setMessage("请先完成账户验证及音乐服务配置，再添加音频。"); }} /> : isSuno ? <>
          <div className="studio-segments" aria-label="音乐创作模式"><button type="button" aria-pressed={!values.custom} onClick={() => switchMode(false)}>灵感成曲</button><button type="button" aria-pressed={values.custom} onClick={() => switchMode(true)}>自定义歌词</button></div>
          {values.custom && <MusicPromptField label="歌曲标题（可选）" hint={`${musicLength(values.title)} / 80 字符`} fieldLabel="歌曲标题" limit={80}
            value={values.title} onChange={title => update({ title })} />}
          <MusicPromptField label={values.custom ? "歌词" : "音乐描述"} hint={`${musicLength(values.prompt)} / ${values.custom ? 5000 : 3000} 字符${values.custom && values.instrumental ? " · 纯音乐可留空" : ""}`} purpose={values.custom ? "lyrics" : "music"} limit={values.custom ? 5000 : 3000}
            rows={7} value={values.prompt} placeholder={values.custom ? "[Verse]\n写下你的歌词…" : "描述音乐风格、情绪、乐器或主题…"} onChange={prompt => update({ prompt })} />
          {!values.custom && <MusicInspiration onLoFi={() => update({ prompt: "适合深夜工作的 Lo-fi 纯音乐，温暖电钢琴、轻柔鼓点和雨声。" })} onChoose={prompt => update({ prompt })} />}
          {values.custom && <MusicPromptField label="音乐风格（可选）" hint={`${musicLength(values.style)} / 1000 字符`} fieldLabel="音乐风格描述" limit={1000}
            rows={2} value={values.style} placeholder="例如：indie pop、原声吉他、温暖女声" onChange={style => update({ style })} />}
          {values.custom && <MusicInspiration onChoose={style => update({ style })} />}
          <label className="studio-toggle"><span><strong>纯音乐</strong><small>开启后生成无人声作品</small></span><input type="checkbox" checked={values.instrumental} onChange={event => update({ instrumental: event.target.checked })} /><span className="studio-switch" aria-hidden="true" /></label>
          <details className="music-advanced"><summary>更多创作参数</summary><div className="music-advanced-body">
            <div className="music-field-pair"><Field label="人声"><Select label="人声" value={values.vocal_gender || ""} onChange={vocal_gender => update({ vocal_gender })} options={[{ value: "", label: "自动" }, { value: "Female", label: "女声" }, { value: "Male", label: "男声" }]} /></Field><Field label="音频格式"><Select label="音频格式" value={values.audio_format || ""} onChange={audio_format => update({ audio_format })} options={[{ value: "", label: "自动" }, "mp3", "m4a", "wav"]} /></Field></div>
            {values.custom && <><Field label="目标时长（秒）" hint="可留空；10–360 秒，实际时长以生成结果为准。"><input type="number" min="10" max="360" step="1" placeholder="自动" value={values.duration ?? ""} onChange={event => update({ duration: event.target.value })} /></Field><MusicPromptField label="排除风格（可选）" fieldLabel="排除的音乐风格标签" limit={1000}
            value={values.negative_tags || ""} onChange={negative_tags => update({ negative_tags })} /><label className="music-check"><input type="checkbox" checked={Boolean(values.auto_lyrics)} onChange={event => update({ auto_lyrics: event.target.checked })} />允许模型改写歌词</label></>}
            <Field label="风格变化"><Select label="风格变化" value={values.variety || ""} onChange={variety => update({ variety })} options={[{ value: "", label: "自动" }, "off", "normal", "high", "extra", "max"]} /></Field>
            {[["style_weight", "风格权重"], ["weirdness_constraint", "创意度"], ["audio_weight", "音频权重"]].map(([name, label]) => <Field key={name} label={label} hint="0–1；留空使用模型默认值。"><input type="number" min="0" max="1" step="0.01" value={values[name] ?? ""} onChange={event => update({ [name]: event.target.value })} /></Field>)}
          </div></details>
        </> : <>
          <MusicPromptField label="歌曲标题（可选）" fieldLabel="歌曲标题" limit={200}
            value={values.title || ""} onChange={title => update({ title })} />
          <MusicPromptField label="音乐描述" hint={`${musicLength(values.sound_prompt)} / 6000 字符（本站上限）`} limit={6000}
            rows={4} value={values.sound_prompt || ""} placeholder="描述曲风、情绪和乐器…" onChange={sound_prompt => update({ sound_prompt })} />
          <MusicInspiration onChoose={sound_prompt => update({ sound_prompt })} />
          <MusicPromptField label="歌词（可选）" hint={`${musicLength(values.lyrics)} / 6000 字符（本站上限）；音乐描述与歌词至少填写一项。`} purpose="lyrics" limit={6000}
            rows={5} value={values.lyrics || ""} onChange={lyrics => update({ lyrics })} />
          <div className="music-field-pair"><Field label="目标时长（秒）" hint="可留空，自动决定；指定时为 1–240 秒。"><input type="number" min="1" max="240" step="1" placeholder="自动" value={values.length ?? ""} onChange={event => update({ length: event.target.value })} /></Field><Field label="BPM（可选）" hint="不小于 1"><input type="number" min="1" step="0.01" value={values.bpm || ""} onChange={event => update({ bpm: event.target.value })} /></Field></div>
          <Field label="随机种子（可选）"><input value={values.seed || ""} onChange={event => update({ seed: event.target.value })} /></Field>
        </>}
        {rejectedSelection && <div role="status" className="music-query-error"><strong>请更换参考音频</strong><p>音乐服务商已拒绝这组素材。请移除并换用其他原创或已获授权的录音，也可以只用文字描述想要的音乐。</p><button type="button" className="studio-secondary" onClick={() => { update({ operation: "generate" }); setMessage(""); }}>改用文字创作</button></div>}
        {message && <p role="alert" className="studio-form-message"><CircleHelp size={16} />{message}</p>}
      </div>
      <div className="studio-form-footer music-submit"><button type="submit" className="studio-primary" disabled={disabled}>{busy ? <LoaderCircle className="music-spin" size={16} /> : <Music2 size={16} />}{activeCount >= 3 ? "任务已满（3/3）" : activeCount ? `继续生成（${activeCount} 个进行中）` : "生成音乐"}<small>{mode === "platform" ? "2 积分 / 次" : "使用自己的 Key"}</small></button></div>
    </form>
    <section ref={outputRef} tabIndex={-1} className="music-output" aria-label="音乐任务与作品"><div className="studio-panel-heading"><span><Music2 size={17} />我的音乐任务{activeCount > 0 && <small> · {activeCount} 个进行中</small>}</span><button type="button" className="studio-text-button" disabled={busy} onClick={() => setListRevision(value => value + 1)}><RefreshCw size={15} />刷新列表</button></div>
      <p className="music-retention-note">音频文件临时保留 72 小时，请及时下载。提示词可在「我的作品」查看近 7 天文本。</p>
      {jobs.length > 0 && <div className="music-task-tabs" aria-label="选择音乐任务">{jobs.map(job => <button type="button" key={job.request_id} aria-pressed={job.request_id === selected} onClick={() => selectTask(job)}><strong>{job.model === "flowmusic" ? "Flow Music" : "Suno"} · {job.model === "flowmusic" ? FLOW_VERSIONS.find(item => item.value === job.version)?.label || job.version : job.version}</strong><span>{job.operation && job.operation !== "generate" ? `${AUDIO_OPERATIONS[job.operation] || "音频创作"} · ` : ""}{STATUS[job.status] || "状态待确认"}</span><small>{new Date(job.created_at).toLocaleString("zh-CN", { hour12: false })}</small></button>)}</div>}
      {current ? <div className="music-task-detail"><div className="music-task-status"><span>{queryErrors[selected] ? "结果查询失败" : STATUS[current.status] || "状态待确认"}</span><button type="button" className="studio-secondary" disabled={querying || busy} onClick={() => refresh(selected)}><RefreshCw className={querying ? "music-spin" : ""} size={15} />{querying ? "查询中…" : "刷新状态"}</button></div><p className="music-task-id">请求编号：{current.request_id}</p>{current.provider_task_id && <p className="music-task-id">服务商任务：{current.provider_task_id}</p>}
        {queryErrors[selected] && <div role="alert" className="music-query-error"><strong>查询失败，尚未取得最新结果</strong><p>{queryErrors[selected].message}</p><code>{queryErrors[selected].code}</code><p>最近已知状态：{STATUS[current.status] || "状态待确认"}。请刷新原任务，不要重复生成；查询不会重新收取生成费用。</p></div>}
        {result?.warning && <p role="status" className="music-config-note">{result.warning}</p>}
        {musicShouldPoll(current) && <><p className="music-waiting">{current.flow_stage === "importing" ? "正在导入音频，完成后自动开始改编。" : current.flow_stage === "generating" ? "正在生成音频改编作品。" : ""}{queryErrors[selected] ? "暂未取得最新进度，正在等待查询恢复。" : typeof result?.progress === "number" ? `生成进度 ${result.progress}%。可继续提交其他音乐或切换到图像创作。` : "已提交，等待上游返回进度。可继续创作其他任务。"}</p><progress aria-label="音乐生成进度" max="100" value={typeof result?.progress === "number" ? result.progress : undefined} /></>}
        {submissionError?.requestId === selected && <p role="alert" className="studio-form-message">{submissionError.message}</p>}
        {["submitting", "submission_unknown", "unknown"].includes(current.status) && <p className="music-config-note">{current.provider_task_id ? "保留当前请求编号并刷新查询；查询不会重复生成。" : "尚未取得服务商任务编号，刷新只会核对本站记录。请先在服务商后台核对这次请求是否受理，再决定是否重新生成。"}</p>}
        {current.billing_status === "awaiting_balance" && <p role="status" className="music-config-note">已生成 {current.generated_count} 首，共需 {musicJobCost(current)} 积分，已预留 {current.reserved_credits} 积分。请补足余额后刷新状态领取。</p>}
        {current.status === "failed" && <p role="status" className="music-config-note">{current.failure_reason || "音乐生成未完成，服务未提供可识别的具体原因。请保留任务编号核对。"}{current.billing_mode === "own_key" ? "本次使用自带 Key，未扣网站积分。" : current.billing_status === "refunded" ? "预留的网站积分已退回。" : "请在账户记录中核对网站积分处理结果。"}</p>}
        {current.billing_status === "settled" && <p className="music-settled"><Check size={15} />{current.generated_count} 首 · 已扣 {userCredits(current.charged_credits)} 积分</p>}
        {tracks.map((track, index) => <article className="music-track" key={track.audio_index}><div className="music-track-title"><span className="music-track-art"><Music2 size={24} /></span><div><h2>{track.title}</h2><p>音轨 {track.audio_index} · {Math.floor(track.duration / 60)}:{String(Math.floor(track.duration % 60)).padStart(2, "0")}{track.tags ? ` · ${track.tags}` : ""}</p></div></div><audio controls preload="none" crossOrigin="anonymous" src={track.audio_url} aria-label={`播放 ${track.title}`} onPlay={event => { document.querySelectorAll(".music-track audio").forEach(audio => { if (audio !== event.currentTarget) audio.pause(); }); }} /><div className="music-inline-actions">{canPublishResult && <CommunityPublishButton draft={{kind:"music", source_id:selected, asset_index:index, title:track.title}} />}<button type="button" className="studio-secondary" disabled={Boolean(downloading)} onClick={() => download(track, "audio")}><ArrowDownToLine size={15} />下载音频</button>{onUseTavernBgm && <button type="button" className="studio-secondary" onClick={()=>{document.querySelectorAll(".music-track audio").forEach(audio=>audio.pause());onUseTavernBgm(track);}}><Music2 size={15}/>用于酒馆 BGM</button>}{track.wav_url && <button type="button" className="studio-secondary" disabled={Boolean(downloading)} onClick={() => download(track, "wav")}>下载 WAV</button>}<a href={track.audio_url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">打开音频</a></div>{track.lyrics && <details className="music-lyrics"><summary>查看歌词</summary><pre>{track.lyrics}</pre><button type="button" className="studio-secondary" onClick={async () => { try { await navigator.clipboard.writeText(track.lyrics); setMessage("歌词已复制。"); } catch { setMessage("复制失败，请选择歌词后手动复制。"); } }}><Copy size={15} />复制歌词</button></details>}</article>)}
      </div> : <div className="music-empty"><span className="music-empty-icon"><Music2 size={44} strokeWidth={1.25} /></span><p className="studio-eyebrow">YOUR NEXT TRACK</p><h2>让脑海里的声音<br />成为一首音乐。</h2><p>选择模型、写下描述或歌词。<br />生成后即可试听、查看歌词和下载。</p><div className="music-empty-steps"><span>01 写下灵感</span><span>02 生成音乐</span><span>03 试听与下载</span></div></div>}
    </section></div>
  </div>;
}
