import { createPortal } from "react-dom";
import {effortHint,effortLabels,effortOptions} from '../lib/reasoningEffort';
import AccountEntry from "./AccountEntry";
import WebReference from "./WebReference";
import {WebSources} from "./WebSearch";
import {assistedSearchHint, needsResearch, researchContext, searchModel, searchIntent} from "../lib/webSearch";
import { continuationId, MAX_AUTO_CONTINUATIONS } from "../lib/autoContinuation";
import { chatBody, chatCharge, confirmChatSegment, decodeChatSegment } from "../lib/chatContinuation";
import { userCredits } from "../lib/credits";
import { textBalanceMessage, textChargeNote, tokenBillingHint } from "../lib/textBilling";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUp, Check, Copy, Download, FileText, History, MessageCircle, Paperclip, Plus, Trash2, X } from "lucide-react";
import { TEXT_BODY_LIMIT } from "../lib/contextTokens";
import { attachmentMB, chatAcceptsImages, imagePrompt, buildChatFile, chatArchive, chatFiles, chatConnection, chatRequest, historyArchive, fitAttachments, formats, htmlFile, makeFile, prepareContext, replyParts, requestedFiles } from "../lib/aiChat";
import { chatImageTypes, encodeChatImage, isChatImage, maxChatImages, pastedChatImages } from "../lib/chatImages";
import {useProfile} from "./useServiceProfile";
import {clearProfile, writeProfile} from "../lib/serviceProfiles";
import ChatConnectionFields from "./ChatConnectionFields";
import { ServiceButton, ServiceDialog, ServiceModes, ServiceSummary } from "./ServiceSettings";
import "./chat-workspace.css";
import ModelPicker from "./ModelPicker";
import { recordModelUse } from "../lib/modelChoices";
import { MODEL_WARNINGS, publishModelStatus, usePlatformStatus } from "../lib/modelBadges";


function loadThreads(key) {
  try {
    const rows = JSON.parse(localStorage.getItem(key));
    return Array.isArray(rows) ? rows.filter(row => row?.id && Array.isArray(row.turns)).map(row=>({...row,turns:row.turns.map(turn=>
      turn.pending && turn.custom ? {...turn,pending:false,error:"自定义服务的回复已中断，请核对中转站记录。"} : turn
    )})) : [];
  } catch { return []; }
}

function CopyButton({text, code = false}) {
  const [state, setState] = useState("");
  const timer = useRef();
  useEffect(() => () => clearTimeout(timer.current), []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setState("已复制");
    } catch {
      const field = document.createElement("textarea");
      field.value = text;
      field.style.cssText = "position:fixed;left:-9999px;top:0";
      document.body.append(field);
      field.select();
      try { setState(document.execCommand("copy") ? "已复制" : "请手动复制"); }
      catch { setState("请手动复制"); }
      finally { field.remove(); }
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState(""), 2000);
  }
  return <button type="button" onClick={copy} aria-live="polite">
    {state === "已复制" ? <Check/> : <Copy/>}{state || (code ? "复制代码" : "复制全文")}
  </button>;
}

function download(file) {
  const link = document.createElement("a");
  const url = URL.createObjectURL(file);
  link.href = url;
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function FileAnswer({items, turn, admin}) {
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const [expanded,setExpanded] = useState(-1);
  const built = useRef(new Map());
  async function save(selected) {
    setBusy(true);
    setError("");
    try {
      const files = [];
      for (const item of selected) {
        if (!built.current.has(item)) built.current.set(item,await buildChatFile(item));
        files.push(built.current.get(item));
      }
      download(files.length > 1 ? await chatArchive(files) : files[0]);
    } catch {
      setError("文件打包失败，请重试下载，或展开内容复制原文。");
    } finally { setBusy(false); }
  }
  const missing = requestedFiles(turn).filter(ext=>!items.some(item=>item.ext===ext));
  return <div className="chat-files">
    {items.map((item,i)=><div key={item.name}>
      <div className="chat-file">
        <span className={"chat-file-icon type-"+item.ext}><FileText/></span>
        <button type="button" aria-expanded={expanded===i} onClick={()=>setExpanded(expanded===i?-1:i)}>
          <span title={item.name}>{item.name}</span>
          <small>{formats[item.ext][0]} · {expanded===i?"收起":"查看内容"}</small>
        </button>
        <button type="button" disabled={busy} onClick={()=>save([item])} aria-label={"下载 "+item.name}><Download/>下载</button>
      </div>
      {expanded===i && <div className="chat-code">
        <div className="chat-code-head"><span>{item.ext}</span><CopyButton text={item.source} code={["py","html"].includes(item.ext)}/></div>
        <pre><code>{item.source}</code></pre>
      </div>}
    </div>)}
    <div className="chat-actions">
      {items.length>1 && <button disabled={busy} onClick={()=>save(items)}><Download/>全部下载 ZIP</button>}
      {busy && <small role="status">正在打包…</small>}
      {turn.charge != null && <small>{userCredits(turn.charge, admin)} 积分</small>}
    </div>
    {missing.length>0 && <p role="status">{missing.join("、").toUpperCase()} 文件内容不完整，请让助手补充。</p>}
    {error && <p role="alert">{error}</p>}
  </div>;
}

const Answer = React.memo(function Answer({turn, admin}) {
  const items = useMemo(()=>chatFiles(turn),[turn]);
  return items.length ? <FileAnswer admin={admin} items={items} turn={turn}/> : <TextAnswer admin={admin} turn={turn}/>;
});

function TextAnswer({turn, admin}) {
  const parts = replyParts(turn.reply);
  const html = parts.filter(part => part.language === "html").length === 1;
  const [format, setFormat] = useState(html ? "html" : ["txt","md"].includes(turn.format) ? turn.format : "docx");
  return <>
    {requestedFiles(turn).length>0 && <p role="status">未识别到完整文件，以下是原始回复。</p>}
    <div className="chat-prose">{parts.map(({code, text, language}, index) => code
      ? <div className="chat-code" key={index}>
          <div className="chat-code-head">
            <span>{language || "代码"}</span>
            {language === "html" && <button type="button" onClick={() => download(htmlFile(text))}>
              <Download/>下载 HTML
            </button>}
            <CopyButton text={text} code/>
          </div>
          <pre><code>{text}</code></pre>
        </div>
      : text.split("\n").map((line, n) => /^#{1,6} /.test(line)
        ? <strong key={n}>{line.replace(/^#+ /,"")}</strong>
        : <p key={n}>{line.split(/\*\*(.+?)\*\*/g).map((s,i) => i%2 ? <b key={i}>{s}</b> : s)}</p>))}</div>
    <div className="chat-actions">
      <CopyButton text={turn.reply}/>
      <select aria-label="下载格式" value={format} onChange={e => setFormat(e.target.value)}>
        {html && <option value="html">HTML</option>}
        {["docx","md","txt"].map(k => <option key={k} value={k}>{k.toUpperCase()}</option>)}
      </select>
      <button onClick={() => download(makeFile(turn, format))}><Download/>下载文件</button>
      {turn.charge != null && <small>{userCredits(turn.charge, admin)} 积分</small>}
    </div>
  </>;
}

function ChatService({owner, profile, signedIn, onLogin, onClose, models, model, onModelChange, pending}) {
  const formId = React.useId();
  const [draft,setDraft] = useState(profile);
  const [platformModel,setPlatformModel] = useState("");
  const [error,setError] = useState("");
  const own = draft.mode === "own_key";
  const selected = models.find(option => option.id === (platformModel || model));
  const update = patch => { setError(""); setDraft(prev => ({...prev,...patch})); };
  function apply(event) {
    event.preventDefault();
    if (own && !signedIn) { onClose(); onLogin(); return; }
    try {
      const fields = own ? chatConnection(draft) : profile;
      writeProfile(owner,"chat",{...fields,mode:draft.mode,remember:own ? draft.remember : profile.remember});
      if (!own && selected && selected.id !== model) onModelChange(selected.id);
      onClose();
    } catch (err) { setError(err.message); }
  }
  return createPortal(<ServiceDialog kind="对话" onClose={onClose} footer={<>
    {(profile.apiKey || profile.invalidated || profile.unreadable) && <button type="button" className="pf-service-secondary"
      onClick={() => { clearProfile(owner,"chat"); onClose(); }}>清除配置</button>}
    <button type="button" className="pf-service-secondary" onClick={onClose}>取消</button>
    <button className="pf-service-primary" type="submit" form={formId} formNoValidate={own && !signedIn}>
      {own ? signedIn ? "保存并使用" : "登录后设置" : "使用平台积分"}
    </button>
  </>}>
    <form id={formId} onSubmit={apply} autoComplete="off">
      <ServiceModes value={draft.mode} onChange={mode => update({mode})}/>
      {own ? <ChatConnectionFields area="chat" draft={draft} update={update} guest={!signedIn}/>
        : <ServiceSummary kind="对话" model={selected?.label || "暂未读取"}
          selector={models.length > 0 && <ModelPicker aria-label="平台对话模型" value={selected?.id || model} disabled={pending}
            options={models.map(m => ({value:m.id, label:m.label}))} onChange={setPlatformModel}/>}>
          <p className="pf-service-note">生成时分次暂占少量积分。{tokenBillingHint}，结算后退回差额。</p>
        </ServiceSummary>}
      {error && <p role="alert" className="text-sm text-error">{error}</p>}
    </form>
  </ServiceDialog>, document.body);
}

function ChatHistory({threads,onClose,onOpen,onDelete}) {
  const [exporting,setExporting] = useState(false);
  const [checked,setChecked] = useState([]);
  const [error,setError] = useState("");
  function save(rows) {
    try {
      download(historyArchive(rows));
      setError(""); setExporting(false); setChecked([]);
    } catch { setError("导出失败，请减少所选对话后重试。"); }
  }
  return <aside aria-label="对话历史记录">
    <div className="chat-history-title">
      <b>{exporting?"选择对话":"历史记录"}</b>
      <button disabled={!threads.length} onClick={()=>{setChecked([]);setError("");setExporting(!exporting);}}>
        {exporting ? "返回" : <><Download/>导出</>}
      </button>
      <button aria-label="关闭记录" onClick={onClose}><X/></button>
    </div>
    {!threads.length && <p>本机还没有对话记录</p>}
    {exporting && <small>可选本机最近 30 段对话。ZIP 包含 Markdown、JSON 和附件摘录。</small>}
    {threads.map((t,i)=>{
      const title = t.turns[0]?.text || "未命名对话";
      return exporting ? <label className="chat-history-option" key={t.id}>
        <input type="checkbox" checked={checked.includes(t.id)}
          onChange={e=>setChecked(e.target.checked ? [...checked,t.id] : checked.filter(id=>id!==t.id))}/>
        <span title={title}>{title}</span><small>{t.turns.length} 轮</small>
      </label> : <div key={t.id}>
        <button onClick={()=>onOpen(t.id)}><span>{title}</span></button>
        <button aria-label={"删除第 "+(i+1)+" 段对话"} onClick={()=>onDelete(t.id)}><Trash2/></button>
      </div>;
    })}
    {exporting && <div className="chat-export-actions">
      <button disabled={!checked.length} onClick={()=>setChecked([])}>全部取消</button>
      <button onClick={()=>save(threads)}>全部导出</button>
      <button className="chat-primary" disabled={!checked.length} onClick={()=>save(threads.filter(t=>checked.includes(t.id)))}>导出所选 ({checked.length})</button>
    </div>}
    {error && <p role="alert">{error}</p>}
  </aside>;
}

export default function ChatWorkspace({admin, owner, signedIn, authHeaders, onLogin, onAccountRefresh, assistant}) {
  const key = assistant?.historyKey ?? "posterflow.chat.v1:" + owner;
  const context = assistant?.context;
  const profile = useProfile(owner,"chat");
  const custom = profile.mode === "own_key";
  const [settings,setSettings] = useState(false);
  const [threads, setThreads] = useState(() => signedIn ? loadThreads(key) : []);
  const [selected, select] = useState(threads[0]?.id);
  const [models, setModels] = useState([]);
  const [model, setModel] = useState("gpt-6.3-astra");
  const [format, setFormat] = useState(assistant?.initial?.format || "chat");
  const [effort, setEffort] = useState("high");
  const [draft, setDraft] = useState(assistant?.initial?.text || "");
  const canSearch = !custom && [searchModel, "gpt-6.2-sol"].includes(model);
  const assisted = useMemo(()=>!custom && needsResearch(model,draft), [custom,model,draft]);
  const search = useMemo(()=>canSearch ? searchIntent(draft) : undefined, [canSearch,draft]);
  const [files, setFiles] = useState([]);
  const [images, setImages] = useState([]);
  const [missingImages, setMissingImages] = useState(0);
  // Only retain the latest request in this tab for a manual retry. A historical
  // turn has a count, never a data URL or a provider endpoint.
  const lastImages = useRef(null);
  const [history, setHistory] = useState(false);
  const [runState, setRunState] = useState("");
  const busy = Boolean(runState);
  const [reading, setReading] = useState(false);
  const [partial, setPartial] = useState("");
  const [notice, setNotice] = useState("");
  const [unsaved, setUnsaved] = useState(false);
  const input = useRef(), upload = useRef(), log = useRef(), lock = useRef(null);
  useEffect(() => () => { lock.current = null; }, [key]);
  const thread = threads.find(t => t.id === selected);
  const turns = useMemo(()=>thread?.turns || [],[thread]);
  const latest = turns.at(-1);
  const pending = latest?.pending;
  const selectedModel = models.find(m => m.id === model);
  const ready = custom || Boolean(selectedModel?.credits_per_million);
  const paused = usePlatformStatus(model, custom ? "own_key" : "platform") === "paused";
  const disabled = busy || reading;
  const text = draft.trim() || (images.length ? imagePrompt : "");
  const supportsImages = !images.length || chatAcceptsImages(model, custom);
  const requestModel = custom ? profile.model : model;
  const request = useMemo(()=>({text,format,files,context,images,model:requestModel,search,assisted}),
    [text,format,files,context,images,requestModel,search,assisted]);
  const [preview,setPreview] = useState(null);
  const previewJob = useRef(null);
  useEffect(() => {
    setPreview(null);
    if (disabled || pending || (!request.text && !request.files.length)) return;
    let disposed = false;
    const timer = setTimeout(async () => {
      // Coalesce keystrokes while the worker is processing an earlier large document.
      await previewJob.current;
      if (disposed) return;
      const job = prepareContext(turns,request);
      previewJob.current = job.catch(()=>null);
      try {
        const result = await job;
        if (!disposed) setPreview({turns,request,result});
      } catch {
        // A failed preview must not prevent a retry when the user presses Send.
      } finally { previewJob.current = null; }
    },300);
    return () => { disposed = true; clearTimeout(timer); };
  }, [turns,request,disabled,pending]);
  const preparedPreview = preview?.turns === turns && preview.request === request ? preview.result : undefined;
  const attached = preparedPreview === null ? null : preparedPreview?.files || files;
  const service = custom ? profile.endpoint : "platform";
  const canSend = text && ready && attached && supportsImages && images.length >= missingImages;

  const needModels = !custom || settings;
  useEffect(() => {
    if (!needModels || models.length) return;
    const controller = new AbortController();
    fetch("/api/chat/config", {signal:controller.signal}).then(r => r.json()).then(data => {
      if (!Array.isArray(data?.models)) throw new Error();
      setModels(data.models); setModel(data.default_model);
    }).catch(() => { if (!controller.signal.aborted) setNotice("读取模型列表失败，请刷新页面重试。"); });
    return () => controller.abort();
  }, [needModels, models.length]);
  useEffect(() => {
    if (!signedIn) return;
    try {
      if (threads.length) localStorage.setItem(key, JSON.stringify(threads));
      else localStorage.removeItem(key);
      setUnsaved(false);
    } catch { setUnsaved(true); }
  }, [threads, key, signedIn]);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [turns, partial, selected]);

  function open(id) {
    if (!id) { setEffort("high"); setFormat("chat"); }
    select(id); setHistory(false); setNotice(""); setDraft(""); setFiles([]); setImages([]); setMissingImages(0);
    input.current?.focus();
  }
  function paste(event) {
    const pasted = pastedChatImages(event.clipboardData);
    if (!pasted.length) return;
    if (!event.clipboardData.getData("text/plain")) event.preventDefault();
    attach(pasted);
  }
  async function attach(selectedFiles, fromWeb = false) {
    if (!selectedFiles.length || disabled || pending) return;
    setReading(true); setNotice("");
    try {
      const pictures = images.slice();
      let loaded = files.slice(), size = loaded.reduce((a,f)=>a+f.text.length,0);
      const failures = [];
      for (const [i,file] of selectedFiles.entries()) {
        setNotice("正在读取附件 "+(i+1)+" / "+selectedFiles.length);
        try {
          if (!assistant && isChatImage(file)) {
            if (pictures.length >= maxChatImages) throw new Error("每次最多发送 "+maxChatImages+" 张图片。");
            pictures.push(await encodeChatImage(file));
            continue;
          }
          const {importPptFile} = await import("../lib/pptFiles");
          const {source} = await importPptFile(file,"chat",{limit:TEXT_BODY_LIMIT,maxMB:attachmentMB,pages:Infinity});
          if (size + source.text.length > TEXT_BODY_LIMIT * 2) {
            // Bound retained attachment text even if many large documents were selected.
            const reduced = await fitAttachments({model:requestModel,files:[...loaded,source]});
            if (!reduced) throw new Error("文件名与数量已超过消息容量，请分批添加。");
            loaded = reduced;
            size = loaded.reduce((a,f)=>a+f.text.length,0);
          } else {
            loaded.push(source);
            size += source.text.length;
          }
        } catch(err) {
          if (fromWeb) throw err;
          failures.push(file.name+" · "+err.message);
        }
        if (i%8===7) await new Promise(resolve=>setTimeout(resolve,0));
      }
      setFiles(loaded); setImages(pictures);
      if (pictures.length >= missingImages) setMissingImages(0);
      setNotice(failures.length ? failures.length+" 个附件未加入。"+failures.slice(0,2).join("，") : "");
    } catch (err) {
      if (fromWeb) {setNotice(""); throw err;}
      setNotice(err.message);
    }
    finally { setReading(false); }
  }
  async function send(action = "send") {
    if (!signedIn) {
      if (assistant) onLogin({text:draft,format});
      else onLogin();
      return;
    }
    const recover = action === "query", resume = action === "resume", fresh = !recover && !resume;
    if (lock.current || disabled || (recover ? !pending : pending || (fresh && !canSend))) return;
    if (fresh && paused) { setNotice(MODEL_WARNINGS.paused.detail); return; }
    const cached = lastImages.current?.rid === latest?.rid && lastImages.current?.service === service;
    if (resume) {
      if (!latest?.resumable || !latest.incomplete) return;
      if (custom !== latest.custom || (custom && profile.model !== latest.model)) {
        setNotice("请先切回原对话服务和模型，再继续写。"); return;
      }
      if (custom && !cached) {
        setNotice("无法确认原中转站。请复制未完成的回复，核对对话服务后再发送。"); return;
      }
      if (latest.imageCount && !cached && images.length !== latest.imageCount) {
        setNotice("原图未保存在本机。请重新添加原来的 "+latest.imageCount+" 张图片，再点「继续写」。"); return;
      }
    }
    if (custom && !recover) {
      try { chatConnection(profile); } catch { setSettings(true); return; }
    }
    const pictures = resume ? (cached ? lastImages.current.images : latest.imageCount ? images : []) : images;
    const prior = fresh ? turns : turns.slice(0,-1);
    const run = {stopped:false};
    lock.current = run;
    const active = () => lock.current === run;
    setNotice(""); setHistory(false);
    let prepared;
    if (!recover) {
      setRunState("counting");
      try {
        prepared = resume ? await prepareContext(prior,{...latest,images:pictures}) :
          preparedPreview ?? await prepareContext(prior,request);
        if (!active()) return;
        if (!prepared) { setNotice("超出本轮上下文容量，请缩短消息或减少附件。"); return; }
      } catch {
        if (active()) setNotice("无法计算本轮 Token，消息尚未发送，请重试。");
        return;
      } finally {
        if (active() && !prepared) { lock.current = null; setRunState(""); }
      }
    }
    setRunState(recover ? "query" : "writing");
    const id = selected || crypto.randomUUID();
    let turn = fresh ? {rid:crypto.randomUUID(), text, context, search,
      imageCount:images.length || undefined, files:prepared.files, format, custom, model:requestModel,
      effort:custom ? undefined : effort, pending:true, compressed:prepared.compressed, summary:prepared.summary} : latest;
    // prefixLength is the already settled part. Replace the active stream with
    // its canonical result on GET, never append the same generation twice.
    let incomplete = turn.incomplete || "";
    let checkpoint = 0;
    function receive(text) {
      if (!active()) return;
      incomplete = (turn.incomplete || "").slice(0, turn.prefixLength || 0) + text;
      setPartial(incomplete);
      if (Date.now() - checkpoint >= 5000) {
        checkpoint = Date.now();
        save({...turn, incomplete});
      }
    }
    function save(last) {
      if (!active()) return;
      const updated = {id, turns:[...prior, last]};
      setThreads(prev => [updated, ...prev.filter(t => t.id !== id)].slice(0,30));
    }
    function pause(error, resumable = false) {
      save({...turn, pending:false, incomplete, error, resumable});
    }
    if (fresh) {
      if (!custom) recordModelUse(owner, "platform", model);
      lastImages.current = {rid:turn.rid,service,images:pictures};
      save(turn); select(id); setDraft(""); setFiles([]); setImages([]); setMissingImages(0);
    }
    try {
      if (assisted && fresh) {
        let reference;
        try {
          reference=await researchContext(authHeaders,text,chatRequest);
        } catch (error) {
          pause(error.rejected?error.message:"联网结果未确认，本轮未提交给 DeepSeek，请先核对积分记录。");
          return;
        }
        turn={...turn,reference:reference.context,sources:reference.sources,lookupCharge:reference.charge};
        save(turn);
      }
      for (let attempt = 0; active(); attempt++) {
        const continuing = resume || attempt > 0;
        let body;
        try {
          body = recover ? null : await chatBody(turn, prepared, pictures, assistant?.kind, continuing ? incomplete : "");
        } catch {
          pause("计算上下文失败，本段尚未发送，请重试。", continuing);
          return;
        }
        if (!active()) return;
        if (!recover && !body) {
          pause("本段上下文过长，请缩短消息或减少附件后再试。");
          return;
        }
        if (continuing) {
          const rid = await continuationId(turn.rid);
          if (!active()) return;
          if (run.stopped) { pause("自动续写已停止。", true); return; }
          turn = {...turn, rid, pending:true, error:undefined, resumable:false, attempt,
            incomplete, prefixLength:incomplete.length, segments:(turn.segments || 1) + 1};
          lastImages.current = {rid,service,images:pictures};
          if (resume && !attempt && !cached && turn.imageCount) setImages([]);
          checkpoint = 0;
          save(turn);
          setPartial(incomplete);
        }
        const result = await confirmChatSegment(
          payload => chatRequest(authHeaders, turn.rid, payload, receive, turn.custom ? profile : undefined),
          body, {custom:turn.custom, active, checking:value => {
            if (active() && !run.stopped) setRunState(value ? "checking" : "writing");
          }}
        );
        if (!active()) return;
        if (result.error_code === "AI_CHAT_PROMPT_MISMATCH") {
          const billing = turn.custom ? "请核对自定义服务用量。" : textChargeNote(result.billing, admin);
          incomplete = (turn.incomplete || "").slice(0, turn.prefixLength || 0);
          pause("模型返回了绘图代码，未生成可用的提示词。可恢复输入后重试或切换模型。" + billing);
          return;
        }
        if (turn.custom && (result.status !== "succeeded" || !result.reply)) throw new Error();
        if (result.status === "succeeded" && result.reply) {
          let segment;
          try {
            segment = decodeChatSegment(turn, result);
          } catch {
            pause("已收到回复，但无法核对内容或来源，已停止自动续写。" + textChargeNote(result.billing, admin));
            return;
          }
          incomplete = segment.reply;
          turn = {...turn, sources:segment.sources, charge:segment.charge};
          if (segment.stopped) { pause(textBalanceMessage("AI_CHAT_BALANCE_EXHAUSTED"), true); return; }
          if (!segment.advanced) { pause("未收到新的内容，已停止自动续写。", true); return; }
          if (!segment.interrupted) {
            lastImages.current = null;
            save({...turn, pending:false, reference:undefined, context:undefined, incomplete:undefined, reply:incomplete});
            return;
          }
          if (recover || run.stopped || attempt >= MAX_AUTO_CONTINUATIONS) {
            pause(recover ? "原消息已确认，回复尚未完成。" : run.stopped ? "自动续写已停止。" :
              "本次已自动续写 "+MAX_AUTO_CONTINUATIONS+" 次，回复尚未完成。", true);
            return;
          }
          continue;
        }
        if (result.status === "failed" || result.status === "succeeded") {
          const reason = textBalanceMessage(result.error_code) || {
            AI_CHAT_OUTPUT_LIMIT: "达到单次输出上限，请缩短本次任务后再试。",
            AI_CHAT_TIMEOUT: "模型响应超时，可降低思考强度或切换模型。",
            ...(turn.search==="answer" ? {AI_CHAT_RESULT_INVALID:"未获得可核对的联网结果，请调整问题后重试。"} : {}),
            AI_CHAT_CONTEXT_EXCEEDED: "对话超过模型的上下文上限，请减少附件或新建对话。",
            AI_CHAT_EVENT_TOO_LARGE: "服务返回的单个数据包过大，回复已中止。",
            AI_CHAT_RESPONSE_INTERRUPTED: "连接中断或服务未返回完整回复。",
          }[result.error_code] || "生成失败。";
          const message = result.status === "failed" ? reason : "回复已过期，无法恢复。";
          turn = {...turn,charge:chatCharge(turn.charge,result.billing)};
          const resumable = Boolean(turn.prefixLength && ["AI_CHAT_BALANCE_EXHAUSTED","AI_CHAT_BUDGET_UNAVAILABLE",
            "AI_CHAT_TIMEOUT","AI_CHAT_RESPONSE_INTERRUPTED"].includes(result.error_code));
          pause([message, result.billing?.status === "refunded" && textChargeNote(result.billing, admin)].filter(Boolean).join(" "), resumable);
        } else {
          save({...turn,incomplete});
          setNotice(result.status === "processing" ? "仍在生成，稍后可查询原消息。" : "暂未确认结果，请查询原消息以免重复扣费。");
        }
        return;
      }
    } catch (err) {
      if (!active()) return;
      if (turn.custom) {
        pause(err.rejected?err.message:"自定义服务响应中断，请先核对中转站记录。");
      } else if (textBalanceMessage(err.code) && (!recover || err.code !== "INSUFFICIENT_CREDITS")) {
        pause([textBalanceMessage(err.code), textChargeNote(err.billing, admin)].filter(Boolean).join(" "), Boolean(turn.prefixLength));
      } else if (!recover && err.code === "MODEL_PAUSED") {
        publishModelStatus(turn.model, "paused");
        if (turn.prefixLength) { pause(MODEL_WARNINGS.paused.detail, true); return; }
        setThreads(prev => prev.flatMap(t => t.id !== id ? [t] : prior.length ? [{...t, turns:prior}] : []));
        if (!prior.length) select(null);
        setDraft(current => current || draft); setFiles(files); setImages(images); setNotice(MODEL_WARNINGS.paused.detail);
      } else if (err.rejected && !recover) {
        pause(err.message);
      } else {
        save({...turn, incomplete});
        setNotice("暂未确认结果，请查询原消息以免重复扣费。");
      }
    } finally {
      if (active()) {
        lock.current = null; setRunState(""); setPartial("");
        if (!turn.custom) Promise.resolve(onAccountRefresh?.()).catch(() => {});
      }
    }
  }
  return <section className="ai-chat">
    <header>{!assistant && <h1><MessageCircle/>AI 对话</h1>}
      <ServiceButton kind="对话" compact={Boolean(assistant)} custom={custom} disabled={disabled}
        configured={custom ? Boolean(profile.apiKey && profile.endpoint && profile.model) : ready}
        onClick={()=>{setHistory(false);setSettings(true);}}/>
      <button className="chat-header-action" aria-label="历史记录" disabled={disabled} onClick={() => setHistory(!history)} aria-expanded={history}><History/><span>历史记录</span></button>
      <button className="chat-header-action" aria-label="新对话" disabled={disabled} onClick={() => open()}><Plus/><span>新对话</span></button>
      {!assistant && <AccountEntry compact/>}
    </header>
    {settings && <ChatService owner={owner} profile={profile} signedIn={signedIn}
      onLogin={assistant ? () => onLogin({text:draft,format}) : onLogin} models={models} model={model} pending={Boolean(pending)}
      onModelChange={next => { setModel(next); setEffort("high"); }}
      onClose={()=>{setSettings(false);setNotice("");}}/>}
    {history && <ChatHistory threads={threads} onClose={()=>setHistory(false)} onOpen={open} onDelete={id=>{
      if (!window.confirm("删除本机的这段对话？")) return;
      setThreads(prev => prev.filter(item => item.id !== id));
      if (selected === id) open();
    }}/>}
    <div className={"chat-body" + (turns.length ? "" : " empty")}>
      {!turns.length ? (assistant ? assistant.welcome((text, type = "chat") => {
        setDraft(text); setFormat(type); input.current?.focus();
      }) : <div className="chat-welcome">
        <div className="chat-symbol"><MessageCircle/><i/></div>
        <h2>今天想聊点什么？</h2>
        <p>粘贴截图或上传资料一起分析，也可以生成 PDF、网页和 Python 脚本。</p>
        <small>回复中断时最多自动续写 {MAX_AUTO_CONTINUATIONS} 次，每段{custom ? "由中转站计费" : tokenBillingHint}。</small>
      </div>) : <div className="chat-log" ref={log}>
        {turns.map(t => <article key={t.rid}>
          <div className="chat-question">
            {t.imageCount > 0 && <small className="chat-question-images" title="原图仅随本轮消息发送">附图 {t.imageCount} 张</small>}
            {t.files?.length>3 ? <details><summary>{t.files.length} 个附件{t.files.some(f=>f.partial)?" · 包含摘录":""}</summary>
              {t.files.map((f,i)=><p key={i}>{f.name}{f.partial?"（部分）":""}</p>)}</details> :
              t.files?.map((f,i) => <small key={i}>{f.name}{f.partial?"（部分）":""} · </small>)}{t.text}</div>
          {t.summary && <details className="chat-summary">
            <summary>已自动压缩前 {t.compressed} 轮对话 · 查看摘要</summary>
            <p>{t.summary}</p>
          </details>}
          <small>{t.custom ? "自定义 API · "+t.model : models.find(m => m.id === t.model)?.label || t.model}{t.effort && " · 思考强度 " + effortLabels[t.effort]}
            {t.segments > 1 && " · "+t.segments+" 段回复"}</small>
          {t.incomplete && !(t.pending && busy && partial) && <>
            <div className="chat-prose">{t.incomplete}</div>
            <div className="chat-actions"><span>未完成的回复</span><CopyButton text={t.incomplete}/></div>
          </>}
          {t.pending ? <div className="chat-prose">{busy && requestedFiles(t).length ? "正在生成文件…" : partial || (busy ? (t.search==="answer" ? "正在联网检索并整理资料…" : "正在思考…") : "等待确认回复")}</div>
            : t.error ? <div className="chat-actions">{t.error}
            {t === latest && t.resumable && t.incomplete && <button type="button" className="chat-resume" disabled={disabled}
              title={t.custom ? "后续由中转站计费" : "后续每段按实际 Token 计费"}
              onClick={() => send("resume")}>继续写</button>}
            <button disabled={disabled || pending} onClick={() => {
              const last = lastImages.current;
              const restored = last?.rid === t.rid && last.service === service ? last.images : [];
              setImages(restored); setMissingImages(restored.length ? 0 : t.imageCount || 0);
              setDraft(t.text); setFiles(t.files || []); setFormat(t.format || "chat");
              if (!t.custom) {setModel(t.model); setEffort(t.effort || "high");}
              if (Boolean(t.custom)!==custom) setSettings(true);
              input.current?.focus();
            }}>恢复输入</button></div> : <Answer admin={admin} turn={t}/>}
          {t.error && t.charge!=null && <small>实扣 {userCredits(t.charge,admin)} 积分</small>}
          {t.lookupCharge!=null && <small>独立联网搜索 · {userCredits(t.lookupCharge,admin)} 积分</small>}
          <WebSources sources={t.sources}/>
        </article>)}
      </div>}
      {assistant?.controls({custom, format, disabled:disabled || !!pending})}
      {busy && runState !== "query" && runState !== "counting" && <div className="chat-run">
        <small role="status">
          {runState === "checking" ? "连接中断，正在核对原消息" : runState === "stopped" ? "自动续写已关，当前段将继续生成" :
            latest?.attempt ? "正在自动续写 "+latest.attempt+" / "+MAX_AUTO_CONTINUATIONS : "生成中 · 最多自动续写 "+MAX_AUTO_CONTINUATIONS+" 次"}
          <span>{latest?.custom ? "由中转站分段计费" : "每段按实际 Token 计费"}</span>
        </small>
        {runState !== "stopped" && !(latest?.attempt >= MAX_AUTO_CONTINUATIONS) &&
          <button type="button" onClick={() => {
            if (lock.current) lock.current.stopped = true;
            setRunState("stopped");
          }}>停止自动续写</button>}
      </div>}
      <div className="chat-composer">
        {assisted && <small role="status">{assistedSearchHint}</small>}
        {search==="answer" && <small role="status">将联网查找公开资料，{tokenBillingHint}</small>}
        {(images.length > 0 || files.length > 0) && <div className="chat-attachments">
          <div className="chat-actions"><small>{images.length + files.length} 个附件</small>
            <button disabled={disabled} onClick={()=>{setFiles([]); setImages([]);}}>全部移除</button></div>
          {images.length > 0 && <div className="chat-image-list">
            {images.map((src,i) => <div key={i}>
              <img src={src} alt={"附图 "+(i+1)}/>
              <button type="button" aria-label={"移除第 "+(i+1)+" 张图片"} disabled={disabled}
                onClick={() => setImages(images.filter((_,n) => i !== n))}><X/></button>
            </div>)}
          </div>}
          {!supportsImages && <p role="alert">当前模型不支持看图，请切换到 GPT-6.3 Astra 或 GPT-6.2 Sol。图片已保留。</p>}
          {images.length > 0 && custom && <p role="status">图片将发送到你设置的中转站，请确认所选模型支持看图。</p>}
          <div className="chat-attachment-list">{(attached||files).map((f,i) => <button key={i} title={f.text.slice(0,160)} disabled={disabled} onClick={() => setFiles(files.filter((_,n) => i !== n))}>
          <FileText/><span>{f.name} · {f.text.length} 字符{f.partial?" · 部分":""}</span><X/></button>)}</div>
          {attached?.some(f=>f.partial) && <p role="status">标有「部分」的附件仅发送开头摘录。移除其他附件可增加可读篇幅。</p>}
        </div>}
        {missingImages > images.length && <div className="chat-missing-images" role="alert">
          <span>原消息含 {missingImages} 张图片，无法完整恢复。请补充 {missingImages - images.length} 张图片。</span>
          <button type="button" disabled={disabled} onClick={() => upload.current.click()}>重新添加</button>
          <button type="button" disabled={disabled} onClick={() => setMissingImages(0)}>
            {images.length ? "仅使用现有图片" : "不带图片继续"}
          </button>
        </div>}
        {preparedPreview && <div><small title="已为系统指令及本轮使用的图片、联网搜索预留空间。实际计费以服务商返回的用量为准。">
          文本上下文 {preparedPreview.tokens.toLocaleString()} / {preparedPreview.budget.toLocaleString()} Token
          {preparedPreview.compressed > 0 && " · 已压缩早期 "+preparedPreview.compressed+" 轮"}
        </small></div>}
        {!attached && <p role="alert">超出本轮上下文容量，请缩短消息或减少附件。</p>}
        <textarea aria-label="输入消息" readOnly={runState==="counting"} onPaste={assistant ? undefined : paste} ref={input} rows={3} value={draft}
          placeholder={assistant?.placeholder || "输入消息，Shift + Enter 换行"} onChange={e => setDraft(e.target.value)}
          onKeyDown={e => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && !pending) { e.preventDefault(); send(); }
          }}/>
        <div className="chat-actions">
          <input hidden type="file" multiple ref={upload} onChange={event => {
            const selectedFiles = Array.from(event.target.files || []);
            event.target.value = "";
            attach(selectedFiles);
          }} accept={".txt,.md,.csv,.pdf,.docx,.pptx,.xlsx,.html,.htm,.py"+(assistant ? "" : ","+chatImageTypes)}/>
          <button disabled={disabled || pending} aria-label="上传附件" title={(assistant ? "" : "可粘贴截图或选择最多 "+maxChatImages+" 张图片。")+"文档支持混合多选，每份最多 "+attachmentMB+" MB。"} onClick={() => upload.current.click()}><Paperclip/></button>
          <span className="chat-web-reference">
            <WebReference value={draft} onChange={setDraft} authHeaders={authHeaders} maxLength={TEXT_BODY_LIMIT}
              disabled={disabled || !!pending} compact={!!assistant}
              onImage={!assistant && chatAcceptsImages(model,custom) ? file=>attach([file],true) : undefined}
              imageDisabled={images.length>=maxChatImages}/>
          </span>
          {custom ? <button className="chat-model chat-own-model" disabled={disabled || pending} onClick={()=>setSettings(true)}>
            <span>自定义 API · {profile.model || "请配置"}</span>
          </button> : <ModelPicker className="chat-model" aria-label="对话模型" disabled={disabled || Boolean(pending)} value={model}
            options={models.map(m => ({value:m.id, label:m.label}))}
            onChange={next => { setModel(next); setEffort("high"); }}/>}
          {!custom && selectedModel?.efforts?.length > 0 && <select className="chat-effort" aria-label="思考强度" title={effortHint}
            disabled={disabled || pending} value={effort} onChange={e => setEffort(e.target.value)}>
            {effortOptions(selectedModel.efforts).map(id => <option key={id} value={id}>{id==='auto'?'':'思考 · '}{effortLabels[id]}</option>)}
          </select>}
          <select className={custom?"chat-own-format":undefined} aria-label="输出形式" disabled={disabled || pending} value={format} onChange={e => setFormat(e.target.value)}>
            {Object.entries(formats).map(([id,[label]]) => <option key={id} value={id}>{label}</option>)}
          </select>
          <button className="chat-submit" disabled={disabled || (signedIn && !pending && (paused || !canSend))} onClick={() => send(pending ? "query" : "send")} aria-label={!signedIn ? "登录" : pending ? "查询原消息" : "发送消息"}>
            {reading ? "读取中" : runState === "counting" ? "计算中" : runState === "query" ? "查询中" : busy ? "生成中" : pending ? "查询原消息" : !signedIn ? "登录" : <ArrowUp/>}
          </button>
        </div>
      </div>
      {unsaved && <p role="alert">本机存储空间不足，最新对话未保存。</p>}
      {notice && (paused || notice !== MODEL_WARNINGS.paused.detail) && <p role="status">{notice}</p>}
    </div>
  </section>;
}
