import React, { useEffect, useRef, useState } from "react";
import { ArrowUp, Check, Copy, Download, FileText, History, MessageCircle, Paperclip, Plus, Trash2, X } from "lucide-react";
import { chatRequest, contextFor, formats, makeFile } from "../lib/aiChat";
import "./chat-workspace.css";

const effortLabels = { none:"关闭", low:"低", medium:"中", auto:"模型默认", high:"高", xhigh:"超高", max:"最高" };

function loadThreads(key) {
  try {
    const rows = JSON.parse(localStorage.getItem(key));
    return Array.isArray(rows) ? rows.filter(row => row?.id && Array.isArray(row.turns)) : [];
  } catch { return []; }
}

function Answer({turn}) {
  const [copied, setCopied] = useState(false);
  const [format, setFormat] = useState(turn.format === "chat" ? "docx" : turn.format);
  function download() {
    const file = makeFile(turn, format);
    const link = document.createElement("a");
    link.href = URL.createObjectURL(file);
    link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }
  return <>
    <div className="chat-prose">{turn.reply.split(/^\x60\x60\x60.*$/m).map((part, index) => index % 2
      ? <pre key={index}>{part.trim()}</pre>
      : part.split("\n").map((line, n) => /^#{1,6} /.test(line)
        ? <strong key={n}>{line.replace(/^#+ /,"")}</strong>
        : <p key={n}>{line.split(/\*\*(.+?)\*\*/g).map((s,i) => i%2 ? <b key={i}>{s}</b> : s) || null}</p>))}</div>
    <div className="chat-actions">
      <button onClick={async () => {
        try { await navigator.clipboard.writeText(turn.reply); setCopied(true); }
        catch { setCopied("failed"); }
        setTimeout(() => setCopied(false), 2000);
      }}>{copied === true ? <Check/> : <Copy/>}{copied === "failed" ? "请手动复制" : copied ? "已复制" : "复制"}</button>
      <select aria-label="下载格式" value={format} onChange={e => setFormat(e.target.value)}>
        {["docx","md","txt"].map(k => <option key={k} value={k}>{k.toUpperCase()}</option>)}
      </select>
      <button onClick={download}><Download/>下载文件</button>
      {turn.charge != null && <small>{Number(turn.charge)} 积分</small>}
    </div>
  </>;
}

export default function ChatWorkspace({owner, signedIn, authHeaders, onLogin, onAccountRefresh}) {
  const key = "posterflow.chat.v1:" + owner;
  const [threads, setThreads] = useState(() => signedIn ? loadThreads(key) : []);
  const [selected, select] = useState(threads[0]?.id);
  const [models, setModels] = useState([]);
  const [model, setModel] = useState("gpt-6.3-astra");
  const [format, setFormat] = useState("chat");
  const [effort, setEffort] = useState("high");
  const [draft, setDraft] = useState("");
  const [files, setFiles] = useState([]);
  const [history, setHistory] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [partial, setPartial] = useState("");
  const [notice, setNotice] = useState("");
  const [unsaved, setUnsaved] = useState(false);
  const input = useRef(), upload = useRef(), log = useRef(), lock = useRef(false);
  const thread = threads.find(t => t.id === selected);
  const turns = thread?.turns || [];
  const pending = turns.at(-1)?.pending;
  const selectedModel = models.find(m => m.id === model);
  const rates = selectedModel?.credits_per_million;
  const disabled = busy || reading;

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/chat/config", {signal:controller.signal}).then(r => r.json()).then(data => {
      if (!Array.isArray(data?.models)) throw new Error();
      setModels(data.models); setModel(data.default_model);
    }).catch(() => { if (!controller.signal.aborted) setNotice("读取模型列表失败，请刷新页面重试。"); });
    return () => controller.abort();
  }, []);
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
    if (!id) setEffort("high");
    select(id); setHistory(false); setNotice(""); setDraft(""); setFiles([]);
    input.current?.focus();
  }
  async function attach(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setReading(true); setNotice("");
    try {
      const {importPptFile} = await import("../lib/pptFiles");
      const {source} = await importPptFile(file);
      setFiles(prev => [...prev, source]);
      if (source.text.length >= 12000) setNotice("该文件已读取前 12,000 个字符。");
    } catch (err) { setNotice(err.message); }
    finally { setReading(false); }
  }
  async function send(recover = false) {
    if (!signedIn) { onLogin(); return; }
    if (lock.current || disabled || (!recover && (!draft.trim() || pending || !rates))) return;
    lock.current = true;
    setBusy(true); setNotice("");
    const id = selected || crypto.randomUUID();
    const turn = recover ? turns.at(-1) : {rid:crypto.randomUUID(), text:draft.trim(), files, format, model, effort, pending:true};
    const prior = recover ? turns.slice(0,-1) : turns;
    function save(last) {
      const updated = {id, turns:[...prior, last]};
      setThreads(prev => [updated, ...prev.filter(t => t.id !== id)].slice(0,30));
    }
    if (!recover) {
      save(turn); select(id); setDraft(""); setFiles([]);
    }
    try {
      const result = await chatRequest(authHeaders, turn.rid, recover ? null : {
        model, messages:contextFor(turns, turn), reasoning_effort:effort
      }, setPartial);
      if (result.status === "succeeded" && result.reply) {
        save({...turn, pending:false, reply:result.reply, charge:result.billing?.charged_credits});
      } else if (result.status === "failed" || result.status === "succeeded") {
        save({...turn, pending:false, error: result.status === "failed" ? "生成失败，已释放预留积分。" : "回复已过期，无法恢复。"});
      } else setNotice("仍在生成，稍后可查询原消息。");
    } catch (err) {
      if (err.rejected && !recover) {
        save({...turn, pending:false, error:err.message});
      } else setNotice("暂未确认结果，请查询原消息以免重复扣费。");
    } finally {
      lock.current = false; setBusy(false); setPartial(""); Promise.resolve(onAccountRefresh?.()).catch(() => {});
    }
  }
  return <section className="ai-chat">
    <header><h1><MessageCircle/>AI 对话</h1>
      <button disabled={disabled} onClick={() => setHistory(!history)} aria-expanded={history}><History/>历史记录</button>
      <button disabled={disabled} onClick={() => open()}><Plus/>新对话</button>
    </header>
    {history && <aside>
      <div><b>最近 30 个对话</b><button aria-label="关闭记录" onClick={() => setHistory(false)}><X/></button></div>
      {!threads.length && <p>本机还没有对话记录</p>}
      {threads.map(t => <div key={t.id}>
        <button onClick={() => open(t.id)}><span>{t.turns[0]?.text}</span></button>
        <button aria-label="删除本机记录" onClick={() => {
          if (!window.confirm("删除本机的这段对话？")) return;
          setThreads(prev => prev.filter(item => item.id !== t.id));
          if (selected === t.id) open();
        }}><Trash2/></button>
      </div>)}
    </aside>}
    <div className={"chat-body" + (turns.length ? "" : " empty")}>
      {!turns.length ? <div className="chat-welcome">
        <div className="chat-symbol"><MessageCircle/><i/></div>
        <h2>今天想聊点什么？</h2>
        <p>从一个问题开始，或上传资料一起分析。</p>
      </div> : <div className="chat-log" ref={log}>
        {turns.map(t => <article key={t.rid}>
          <div className="chat-question">{t.files?.map(f => <small key={f.name}>{f.name} · </small>)}{t.text}</div>
          <small>{models.find(m => m.id === t.model)?.label || t.model}{t.effort && " · 思考强度 " + effortLabels[t.effort]}</small>
          {t.pending ? <div className="chat-prose">{partial || (busy ? "正在思考…" : "等待确认回复")}</div>
            : t.error ? <p>{t.error} <button disabled={disabled || pending} onClick={() => {
              setDraft(t.text); setFiles(t.files); setFormat(t.format); setModel(t.model); setEffort(t.effort || "high"); input.current?.focus();
            }}>恢复输入</button></p> : <Answer turn={t}/>}
        </article>)}
      </div>}
      <div className="chat-composer">
        {files.map((f,i) => <button key={i} title={f.text.slice(0,160)} disabled={disabled} onClick={() => setFiles(files.filter((_,n) => i !== n))}>
          <FileText/><span>{f.name} · {f.text.length} 字符</span><X/></button>)}
        <textarea aria-label="输入消息" ref={input} maxLength={12000} rows={3} value={draft}
          placeholder="输入消息，Shift + Enter 换行" onChange={e => setDraft(e.target.value)}
          onKeyDown={e => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && !pending) { e.preventDefault(); send(); }
          }}/>
        <div className="chat-actions">
          <input hidden type="file" ref={upload} onChange={attach} accept=".txt,.md,.csv,.pdf,.docx,.pptx,.xlsx"/>
          <button disabled={disabled || files.length >= 3 || pending} aria-label="上传附件" title="最多 3 份文档，每份 24 MB，提取前 12000 个字符" onClick={() => upload.current.click()}><Paperclip/></button>
          <select className="chat-model" aria-label="对话模型" disabled={disabled || pending} value={model} onChange={e => { setModel(e.target.value); setEffort("high"); }}>
            {models.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
          {selectedModel?.efforts?.length > 0 && <select className="chat-effort" aria-label="思考强度" title="思考强度越高，回复可能越慢，消耗的积分也可能越多。"
            disabled={disabled || pending} value={effort} onChange={e => setEffort(e.target.value)}>
            <option value="auto">模型默认</option>
            {selectedModel.efforts.map(id => <option key={id} value={id}>思考 · {effortLabels[id]}</option>)}
          </select>}
          <select aria-label="输出形式" disabled={disabled || pending} value={format} onChange={e => setFormat(e.target.value)}>
            {Object.entries(formats).map(([id,[label]]) => <option key={id} value={id}>{label}</option>)}
          </select>
          <button className="chat-submit" disabled={disabled || (signedIn && !pending && (!draft.trim() || !rates))} onClick={() => send(Boolean(pending))} aria-label={!signedIn ? "登录" : pending ? "查询原消息" : "发送消息"}>
            {reading ? "读取中" : busy ? "生成中" : pending ? "查询原消息" : !signedIn ? "登录" : <ArrowUp/>}
          </button>
        </div>
      </div>
      {unsaved && <p role="alert">本机存储空间不足，最新对话未保存。</p>}
      {notice && <p role="status">{notice}</p>}
      <details><summary>{rates ? "每百万 Token 输入 " + rates.input + " / 输出 " + rates.output + " 积分" : "对话说明"} · 按实际用量结算</summary>
        <p>思考强度默认为高。选择「模型默认」可沿用模型自身设置。提高强度可能延长等待时间，并增加输出 Token 消耗。</p>
        <p>缓存读取 {rates?.cache_read} 积分 / 百万 Token{rates?.cache_write ? "，缓存写入 " + rates.cache_write + " 积分 / 百万 Token" : ""}。先预留，完成后退回差额。</p>
        <p>附件支持 PDF、DOCX、PPTX、XLSX、TXT、MD、CSV。每次最多 3 份，每份 24 MB，最多提取前 12,000 个字符。随消息发送提取的文字及最近最多 15 轮上下文。</p>
        <p>对话和附件文字保存在当前浏览器。服务端暂存回复用于断线恢复，请勿上传敏感资料。</p>
      </details>
    </div>
  </section>;
}
