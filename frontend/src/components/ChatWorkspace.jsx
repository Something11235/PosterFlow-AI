import { userCredits } from "../lib/credits";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUp, Check, Copy, Download, FileText, History, MessageCircle, Paperclip, Plus, Settings2, Trash2, X } from "lucide-react";
import { attachmentMB, buildChatFile, chatArchive, chatBudget, chatFiles, chatConnection, chatRequest, historyArchive, fitAttachments, formats, historyReserve, htmlFile, makeFile, prepareContext, replyParts, requestedFiles } from "../lib/aiChat";
import {useProfile} from "./useServiceProfile";
import {clearProfile, writeProfile} from "../lib/serviceProfiles";
import RememberService from "./RememberService";
import "./chat-workspace.css";
import ModelPicker from "./ModelPicker";
import { recordModelUse } from "../lib/modelChoices";
import { MODEL_WARNINGS, publishModelStatus, usePlatformStatus } from "../lib/modelBadges";

const effortLabels = { none:"关闭", low:"低", medium:"中", auto:"模型默认", high:"高", xhigh:"超高", max:"最高" };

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

function ChatService({owner, profile, signedIn, onLogin, onClose}) {
  const dialog = useRef();
  const [draft,setDraft] = useState(profile);
  const [error,setError] = useState("");
  const own = draft.mode === "own_key";
  useEffect(()=>{
    const node = dialog.current;
    node.showModal();
    return ()=>node.close();
  },[]);
  function update(field,value) {
    setError("");
    setDraft(prev=>({...prev,[field]:value}));
  }
  function apply(event) {
    event.preventDefault();
    if (own && !signedIn) { onClose(); onLogin(); return; }
    try {
      const fields = own ? chatConnection(draft) : profile;
      writeProfile(owner,"chat",{...fields,mode:draft.mode,remember:own ? draft.remember : profile.remember});
      onClose();
    } catch (err) { setError(err.message); }
  }
  return <dialog className="chat-service" ref={dialog} aria-label="对话服务" onCancel={onClose}>
    <form onSubmit={apply} autoComplete="off">
      <div className="chat-actions"><h2>对话服务</h2>
        <button type="button" aria-label="关闭服务设置" onClick={onClose}><X/></button>
      </div>
      <div className="chat-service-modes">
        <button type="button" aria-pressed={!own} onClick={()=>update("mode","platform")}>平台积分</button>
        <button type="button" aria-pressed={own} onClick={()=>update("mode","own_key")}>自定义 API</button>
      </div>
      {own ? <>
        <label>中转站地址
          <input type="url" value={draft.endpoint||""} onChange={e=>update("endpoint",e.target.value)}
            placeholder="https://api.example.com/v1" spellCheck={false} required/>
        </label>
        <small>支持兼容 OpenAI Chat Completions 的 HTTPS 服务，可填写基础地址或完整接口地址。</small>
        <label>API Key
          <input type="password" autoComplete="new-password" placeholder="输入你的 API Key" value={draft.apiKey||""}
            onChange={e=>update("apiKey",e.target.value)} required/>
        </label>
        <label>模型 ID
          <input value={draft.model||""} onChange={e=>update("model",e.target.value)}
            placeholder="填写中转站提供的模型 ID" spellCheck={false} maxLength={200} required/>
        </label>
        <small>消息、对话上下文及附件摘录将经本站转发到你填写的中转站。费用由中转站收取，不扣平台积分。</small>
        <RememberService checked={Boolean(draft.remember)} onChange={v=>update("remember",v)} guest={!signedIn}/>
      </> : <small>使用平台提供的模型，按实际用量结算积分。</small>}
      {error && <p role="alert">{error}</p>}
      <div className="chat-actions">
        {(profile.apiKey || profile.invalidated || profile.unreadable) && <button type="button" onClick={()=>{
          clearProfile(owner,"chat"); onClose();
        }}>清除配置</button>}
        <button className="chat-primary" type="submit">{own && !signedIn ? "登录后设置" : "保存设置"}</button>
      </div>
    </form>
  </dialog>;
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
  const [files, setFiles] = useState([]);
  const [history, setHistory] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [partial, setPartial] = useState("");
  const [notice, setNotice] = useState("");
  const [unsaved, setUnsaved] = useState(false);
  const input = useRef(), upload = useRef(), log = useRef(), lock = useRef(false);
  const thread = threads.find(t => t.id === selected);
  const turns = useMemo(()=>thread?.turns || [],[thread]);
  const pending = turns.at(-1)?.pending;
  const selectedModel = models.find(m => m.id === model);
  const ready = custom || Boolean(selectedModel?.credits_per_million);
  const paused = usePlatformStatus(model, custom ? "own_key" : "platform") === "paused";
  const disabled = busy || reading;
  const hasHistory = turns.some(t=>t.reply);
  const available = chatBudget - (hasHistory ? historyReserve : 0);
  const attached = useMemo(()=>fitAttachments({text:draft.trim(),format,files,context},available),[draft,format,files,context,available]);

  useEffect(() => {
    if (custom) return;
    const controller = new AbortController();
    fetch("/api/chat/config", {signal:controller.signal}).then(r => r.json()).then(data => {
      if (!Array.isArray(data?.models)) throw new Error();
      setModels(data.models); setModel(data.default_model);
    }).catch(() => { if (!controller.signal.aborted) setNotice("读取模型列表失败，请刷新页面重试。"); });
    return () => controller.abort();
  }, [custom]);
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
    select(id); setHistory(false); setNotice(""); setDraft(""); setFiles([]);
    input.current?.focus();
  }
  async function attach(event) {
    const selectedFiles = Array.from(event.target.files || []);
    event.target.value = "";
    if (!selectedFiles.length || disabled) return;
    setReading(true); setNotice("");
    try {
      const {importPptFile} = await import("../lib/pptFiles");
      let loaded = files.slice(), size = loaded.reduce((a,f)=>a+f.text.length,0);
      const failures = [];
      for (const [i,file] of selectedFiles.entries()) {
        setNotice("正在读取附件 "+(i+1)+" / "+selectedFiles.length);
        try {
          const {source} = await importPptFile(file,"chat",{limit:chatBudget+1,maxMB:attachmentMB,pages:Infinity});
          loaded.push(source);
          size += source.text.length;
          if (size > chatBudget*8) {
            const reduced = fitAttachments({files:loaded},chatBudget*4);
            if (!reduced) throw new Error("文件名与数量已超过消息容量，请分批添加。");
            loaded = reduced;
            size = loaded.reduce((a,f)=>a+f.text.length,0);
          }
        } catch(err) { failures.push(file.name+" · "+err.message); }
        if (i%8===7) await new Promise(resolve=>setTimeout(resolve,0));
      }
      setFiles(loaded);
      setNotice(failures.length ? failures.length+" 个附件未加入。"+failures.slice(0,2).join("，") : "");
    } catch (err) { setNotice(err.message); }
    finally { setReading(false); }
  }
  async function send(recover = false) {
    if (!signedIn) {
      if (assistant) onLogin({text:draft,format});
      else onLogin();
      return;
    }
    if (!recover && paused) { setNotice(MODEL_WARNINGS.paused.detail); return; }
    if (lock.current || disabled || (!recover && (!draft.trim() || pending || !ready))) return;
    if (custom && !recover) {
      try { chatConnection(profile); } catch { setSettings(true); return; }
    }
    const prepared = recover ? null : prepareContext(turns,{text:draft.trim(),format,files,context});
    if (!recover && !prepared) { setNotice("附件超过消息容量，请减少文件再试。"); return; }
    lock.current = true;
    setBusy(true); setNotice("");
    const id = selected || crypto.randomUUID();
    const turn = recover ? turns.at(-1) : {rid:crypto.randomUUID(), text:draft.trim(), files:prepared.files, format, custom, model:custom ? profile.model : model, effort:custom ? undefined : effort, pending:true, compressed:prepared.compressed, summary:prepared.summary};
    const prior = recover ? turns.slice(0,-1) : turns;
    // Keep a local draft distinct from a complete assistant reply. Never feed
    // an interrupted stream back into context or package it as a finished file.
    let incomplete = turn.incomplete || "";
    let checkpoint = Date.now();
    function receive(text) {
      incomplete = text;
      setPartial(text);
      if (Date.now() - checkpoint >= 10000) {
        checkpoint = Date.now();
        save({...turn, incomplete});
      }
    }
    function save(last) {
      const updated = {id, turns:[...prior, last]};
      setThreads(prev => [updated, ...prev.filter(t => t.id !== id)].slice(0,30));
    }
    if (!recover) {
      if (!custom) recordModelUse(owner, "platform", model);
      save(turn); select(id); setDraft(""); setFiles([]);
    }
    try {
      const result = await chatRequest(authHeaders, turn.rid, recover ? null : {
        model, messages:prepared.messages, reasoning_effort:effort, prompt_edit:prepared.promptEdit,
        ...(!custom && assistant?.kind ? {assistant:assistant.kind} : {})
      }, receive, !recover && custom ? profile : undefined);
      if (result.error_code === "AI_CHAT_PROMPT_MISMATCH") {
        const billing = turn.custom ? "请核对自定义服务用量。" : "本次预留积分已释放。";
        save({...turn, incomplete:undefined, pending:false, error:"模型返回了绘图代码，未生成可用的提示词。" + billing + "可恢复输入后重试或切换模型。"});
        return;
      }
      if (turn.custom && (result.status !== "succeeded" || !result.reply)) throw new Error();
      if (result.status === "succeeded" && result.reply) {
        save({...turn, incomplete:undefined, pending:false, reply:result.reply, charge:result.billing?.charged_credits});
      } else if (result.status === "failed" || result.status === "succeeded") {
        const reason = {
          AI_CHAT_TIMEOUT: "模型响应超时，可降低思考强度或切换模型。",
          AI_CHAT_CONTEXT_EXCEEDED: "对话超过模型的上下文上限，请减少附件或新建对话。",
          AI_CHAT_EVENT_TOO_LARGE: "服务返回的单个数据包过大，回复已中止。",
          AI_CHAT_RESPONSE_INTERRUPTED: "连接中断或服务未返回完整回复。",
        }[result.error_code] || "生成失败。";
        save({...turn, incomplete, pending:false, error: result.status === "failed" ? reason + "预留积分已释放。" : "回复已过期，无法恢复。"});
      } else setNotice("仍在生成，稍后可查询原消息。");
    } catch (err) {
      if (turn.custom) {
        save({...turn,incomplete,pending:false,error:err.rejected?err.message:"自定义服务响应中断，请先核对中转站记录。"});
      } else if (!recover && err.code === "MODEL_PAUSED") {
        // The server caught a change before the next client refresh. Leave the
        // original input intact and remove only this unsubmitted local turn.
        publishModelStatus(turn.model, "paused");
        setThreads(prev => prev.flatMap(t => t.id !== id ? [t] : prior.length ? [{...t, turns:prior}] : []));
        if (!prior.length) select(null);
        setDraft(current => current || draft); setFiles(files); setNotice(MODEL_WARNINGS.paused.detail);
      } else if (err.rejected && !recover) {
        save({...turn, pending:false, error:err.message});
      } else {
        save({...turn, incomplete});
        setNotice("暂未确认结果，请查询原消息以免重复扣费。");
      }
    } finally {
      lock.current = false; setBusy(false); setPartial(""); if (!turn.custom) Promise.resolve(onAccountRefresh?.()).catch(() => {});
    }
  }
  return <section className="ai-chat">
    <header>{!assistant && <h1><MessageCircle/>AI 对话</h1>}
      <button className="chat-service-toggle" aria-label="对话服务" title="对话服务" disabled={disabled} onClick={()=>{setHistory(false);setSettings(true);}}>
        <Settings2/><span>{custom?"自定义 API":"对话服务"}</span>
      </button>
      <button disabled={disabled} onClick={() => setHistory(!history)} aria-expanded={history}><History/>历史记录</button>
      <button disabled={disabled} onClick={() => open()}><Plus/>新对话</button>
    </header>
    {settings && <ChatService owner={owner} profile={profile} signedIn={signedIn} onLogin={onLogin}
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
        <p>上传资料一起分析，或直接让我生成 PDF、网页和 Python 脚本。</p>
      </div>) : <div className="chat-log" ref={log}>
        {turns.map(t => <article key={t.rid}>
          <div className="chat-question">{t.files?.length>3 ? <details><summary>{t.files.length} 个附件{t.files.some(f=>f.partial)?" · 包含摘录":""}</summary>
              {t.files.map((f,i)=><p key={i}>{f.name}{f.partial?"（部分）":""}</p>)}</details> :
              t.files?.map((f,i) => <small key={i}>{f.name}{f.partial?"（部分）":""} · </small>)}{t.text}</div>
          {t.summary && <details className="chat-summary">
            <summary>已自动压缩前 {t.compressed} 轮对话 · 查看摘要</summary>
            <p>{t.summary}</p>
          </details>}
          <small>{t.custom ? "自定义 API · "+t.model : models.find(m => m.id === t.model)?.label || t.model}{t.effort && " · 思考强度 " + effortLabels[t.effort]}</small>
          {t.incomplete && !(t.pending && busy && partial) && <>
            <div className="chat-prose">{t.incomplete}</div>
            <div className="chat-actions"><span>未完成的回复</span><CopyButton text={t.incomplete}/></div>
          </>}
          {t.pending ? <div className="chat-prose">{busy && requestedFiles(t).length ? "正在生成文件…" : partial || (busy ? "正在思考…" : "等待确认回复")}</div>
            : t.error ? <p>{t.error} <button disabled={disabled || pending} onClick={() => {
              setDraft(t.text); setFiles(t.files); setFormat(t.format || "chat"); if (!t.custom) {setModel(t.model); setEffort(t.effort || "high");} if (Boolean(t.custom)!==custom) setSettings(true); input.current?.focus();
            }}>恢复输入</button></p> : <Answer admin={admin} turn={t}/>}
        </article>)}
      </div>}
      {assistant?.controls({custom, format, disabled:disabled || !!pending})}
      <div className="chat-composer">
        {files.length>0 && <div className="chat-attachments">
          <div className="chat-actions"><small>{files.length} 个附件</small>
            <button disabled={disabled} onClick={()=>setFiles([])}>全部移除</button></div>
          <div className="chat-attachment-list">{(attached||files).map((f,i) => <button key={i} title={f.text.slice(0,160)} disabled={disabled} onClick={() => setFiles(files.filter((_,n) => i !== n))}>
          <FileText/><span>{f.name} · {f.text.length} 字符{f.partial?" · 部分":""}</span><X/></button>)}</div>
          {!attached ? <p role="alert">超出本轮容量，请移除部分附件。</p>
            : attached.some(f=>f.partial) && <p role="status">标有「部分」的附件仅发送开头摘录。移除其他附件可增加可读篇幅。</p>}
        </div>}
        <textarea aria-label="输入消息" ref={input} maxLength={12000} rows={3} value={draft}
          placeholder={assistant?.placeholder || "输入消息，Shift + Enter 换行"} onChange={e => setDraft(e.target.value)}
          onKeyDown={e => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && !pending) { e.preventDefault(); send(); }
          }}/>
        <div className="chat-actions">
          <input hidden type="file" multiple ref={upload} onChange={attach} accept=".txt,.md,.csv,.pdf,.docx,.pptx,.xlsx,.html,.htm,.py"/>
          <button disabled={disabled || pending} aria-label="上传附件" title={"支持混合多选，每份最多 "+attachmentMB+" MB，按消息剩余容量提取文字"} onClick={() => upload.current.click()}><Paperclip/></button>
          {custom ? <button className="chat-model chat-own-model" disabled={disabled || pending} onClick={()=>setSettings(true)}>
            <span>自定义 API · {profile.model || "请配置"}</span>
          </button> : <ModelPicker className="chat-model" aria-label="对话模型" disabled={disabled || Boolean(pending)} value={model}
            options={models.map(m => ({value:m.id, label:m.label}))}
            onChange={next => { setModel(next); setEffort("high"); }}/>}
          {!custom && selectedModel?.efforts?.length > 0 && <select className="chat-effort" aria-label="思考强度" title="思考强度越高，回复可能越慢，消耗的积分也可能越多。"
            disabled={disabled || pending} value={effort} onChange={e => setEffort(e.target.value)}>
            <option value="auto">模型默认</option>
            {selectedModel.efforts.map(id => <option key={id} value={id}>思考 · {effortLabels[id]}</option>)}
          </select>}
          <select className={custom?"chat-own-format":undefined} aria-label="输出形式" disabled={disabled || pending} value={format} onChange={e => setFormat(e.target.value)}>
            {Object.entries(formats).map(([id,[label]]) => <option key={id} value={id}>{label}</option>)}
          </select>
          <button className="chat-submit" disabled={disabled || (signedIn && !pending && (paused || !draft.trim() || !ready || !attached))} onClick={() => send(Boolean(pending))} aria-label={!signedIn ? "登录" : pending ? "查询原消息" : "发送消息"}>
            {reading ? "读取中" : busy ? "生成中" : pending ? "查询原消息" : !signedIn ? "登录" : <ArrowUp/>}
          </button>
        </div>
      </div>
      {unsaved && <p role="alert">本机存储空间不足，最新对话未保存。</p>}
      {notice && (paused || notice !== MODEL_WARNINGS.paused.detail) && <p role="status">{notice}</p>}
    </div>
  </section>;
}
