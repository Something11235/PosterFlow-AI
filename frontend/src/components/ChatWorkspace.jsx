import SectionTopbar from "./studio/SectionTopbar.jsx";
import {useProductionActivity} from "./agent/useProductionActivity.js";
import {guideRequest} from "../lib/agent/productionGuide.js";
import ChatService from "./ChatService";
import {effortLabels} from '../lib/reasoningEffort';
import ChatModelMenu,{ChatEffort} from './ChatModelMenu';
import AccountEntry from "./AccountEntry";
import WebReference from "./WebReference";
import {WebSources} from "./WebSearch";
import {assistedSearchHint, needsResearch, researchContext, searchIntent} from "../lib/webSearch";
import {ASTRA, CLAUDE_OPUS, premiumTextModels} from "../lib/textModels";
import { continuationId, MAX_AUTO_CONTINUATIONS } from "../lib/autoContinuation";
import { chatBody, chatCharge, confirmChatSegment, decodeChatSegment } from "../lib/chatContinuation";
import { finishChatTurn, parseChatReview, reviewReference } from "../lib/chatReview";
import { canSuggest, nextSuggestion, splitSuggestion, suggestionKey, visibleReply } from "../lib/chatSuggestion";
import { createPersistentRun, repeatedOutput } from "../lib/persistent";
import PersistentMode from "./PersistentMode";
import { moveToFront, shouldSendMessage, stopChatRequest, waitingDraft } from "../lib/chatControls";
import ChatTimeline from "./ChatTimeline";
import { useChatScroll } from "./useChatScroll";
import ChatQueue from "./ChatQueue";
import "./chat-controls.css";
import { userCredits } from "../lib/credits";
import { textBalanceMessage, textChargeNote, tokenBillingHint } from "../lib/textBilling";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUp, Check, Copy, CornerUpRight, Download, FileText, FileSpreadsheet, Presentation, History, MessageCircle, Paperclip, Plus, Square, Trash2, X } from "lucide-react";
import { ContextCounterUnavailable, isPlatformClaude, REQUEST_BODY_LIMIT, TEXT_BODY_LIMIT } from "../lib/contextTokens";
import { attachmentMB, chatAcceptsImages, imagePrompt, buildChatFile, chatArchive, chatFiles, chatConnection, chatRequest, historyArchive, fitAttachments, formats, htmlFile, prepareContext, replyParts, requestedFiles } from "../lib/aiChat";
import { chatImageTypes, encodeChatImage, isChatImage, maxChatImages, pastedChatImages } from "../lib/chatImages";
import {useProfile} from "./useServiceProfile";
import { ServiceButton } from "./ServiceSettings";
import "./chat-workspace.css";
import ModelPicker from "./ModelPicker";
import { recordModelUse } from "../lib/modelChoices";
import { useAccountFavorites, syncableId } from "../lib/accountFavorites";
import { MODEL_WARNINGS, publishModelStatus, usePlatformStatus } from "../lib/modelBadges";


const bookmarkId = turn => turn.bookmarkId || turn.rid;

function loadThreads(key) {
  try {
    const rows = JSON.parse(localStorage.getItem(key));
    return Array.isArray(rows) ? rows.filter(row => row?.id && Array.isArray(row.turns)).map(row=>({...row,turns:row.turns.map(turn=>
      turn.pending && turn.custom ? (turn.reply
        ? finishChatTurn(turn,turn.reply,"自定义服务复核已中断，已保留上一版。请核对中转站记录。")
        : {...turn,pending:false,error:"自定义服务的回复已中断，请核对中转站记录。"}) : turn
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

function FilePreview({item}) {
  const data = item.preview;
  if (item.ext === "pptx") return <div className="chat-file-preview">
    {data.title && <section><b>{data.title}</b>{data.subtitle && <p>{data.subtitle}</p>}</section>}
    {data.slides.map((slide,i)=><section key={i}>
      <b>{slide.title}</b>
      <ul>{slide.bullets.map((text,n)=><li key={n}>{text}</li>)}</ul>
    </section>)}
  </div>;
  if (data) return <div className="chat-file-preview">
    {data.map(({name,rows},i)=><section key={i}>
      <b>{name && name+" · "}{rows.length} 行{rows.length>50 && "（预览前 50 行）"}</b>
      <div className="chat-table-scroll">
        <table><tbody>{rows.slice(0,50).map((row,n)=><tr key={n}>{row.map((cell,k)=>
          <td key={k}>{cell?.formula ? "="+cell.formula : String(cell ?? "")}</td>)}</tr>)}</tbody></table>
      </div>
    </section>)}
  </div>;
  return <div className="chat-code">
    <div className="chat-code-head"><span>{item.ext}</span><CopyButton text={item.source} code={["py","html","json","sql","yaml"].includes(item.ext)}/></div>
    <pre><code>{item.source}</code></pre>
  </div>;
}

function FileAnswer({items, turn, admin, showUsage}) {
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
      setError("文件打包失败，请重试下载，或让助手精简内容后重新生成。");
    } finally { setBusy(false); }
  }
  const missing = requestedFiles(turn).filter(ext=>!items.some(item=>item.ext===ext));
  return <div className="chat-files">
    {items.map((item,i)=><div key={item.name}>
      <div className="chat-file">
        <span className={"chat-file-icon type-"+item.ext}>{item.ext==="pptx" ? <Presentation/> : item.preview ? <FileSpreadsheet/> : <FileText/>}</span>
        <button type="button" aria-expanded={expanded===i} onClick={()=>setExpanded(expanded===i?-1:i)}>
          <span title={item.name}>{item.name}</span>
          <small>{formats[item.ext][0]} · {expanded===i?"收起":"查看内容"}</small>
        </button>
        <button type="button" disabled={busy} onClick={()=>save([item])} aria-label={"下载 "+item.name}><Download/>下载</button>
      </div>
      {expanded===i && <FilePreview item={item}/>}
    </div>)}
    <div className="chat-actions">
      {items.length>1 && <button disabled={busy} onClick={()=>save(items)}><Download/>全部下载 ZIP</button>}
      {busy && <small role="status">正在打包…</small>}
      {showUsage && turn.charge != null && <small>{userCredits(turn.charge, admin)} 积分</small>}
    </div>
    {missing.length>0 && <p role="status">{missing.join("、").toUpperCase()} 文件内容不完整，请让助手补充。</p>}
    {error && <p role="alert">{error}</p>}
  </div>;
}

const Answer = React.memo(function Answer({turn, admin, showUsage}) {
  const items = useMemo(()=>chatFiles(turn),[turn]);
  return items.length ? <FileAnswer admin={admin} items={items} turn={turn} showUsage={showUsage}/> : <TextAnswer admin={admin} turn={turn} showUsage={showUsage}/>;
});

function TextAnswer({turn, admin, showUsage}) {
  const parts = replyParts(turn.reply);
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
    <div className="chat-actions chat-text-actions">
      <CopyButton text={turn.reply}/>
      {showUsage && turn.charge != null && <small>{userCredits(turn.charge, admin)} 积分</small>}
    </div>
  </>;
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
    {exporting && <small>可选本机最近 30 段对话。ZIP 包含 Markdown、JSON 和附件摘录，不含图片、音频和视频原件。</small>}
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

const TransferDialog=React.lazy(()=>import("./agent/TransferDialog.jsx"));

export default function ChatWorkspace({admin, owner, signedIn, authHeaders, onLogin, onAccountRefresh, assistant, agent}) {
  const inline = Boolean(agent);
  const key = agent?.historyKey ?? assistant?.historyKey ?? "posterflow.chat.v1:" + owner;
  const context = agent?.context ?? assistant?.context;
  const profile = useProfile(owner,"chat");
  const custom = profile.mode === "own_key";
  const [settings,setSettings] = useState(false);
  const [threads, setThreads] = useState(() => signedIn ? loadThreads(key) : []);
  const bookmarks = useAccountFavorites(owner, 'chat', () => threads.flatMap(row =>
    row.turns.filter(turn => turn.bookmarked).map(bookmarkId)), signedIn && !assistant);
  const [chosen, choose] = useState(threads[0]?.id);
  const selected = inline ? agent.threadId : chosen;
  const select = inline ? agent.selectThread : choose;
  const [models, setModels] = useState([]);
  const [model, setModel] = useState(ASTRA);
  const [effort, setEffort] = useState("high");
  const [plan, setPlan] = useState(null);
  const [messageDraft, changeMessage] = useState(assistant?.initial?.text || "");
  const draft = inline ? agent.draft : messageDraft;
  const setDraft = inline ? agent.onDraft : changeMessage;
  const [dismissed, setDismissed] = useState(null);
  const canSearch = !custom && premiumTextModels.includes(model);
  const assisted = useMemo(()=>!custom && needsResearch(model,draft), [custom,model,draft]);
  const search = useMemo(()=>canSearch ? searchIntent(draft) : undefined, [canSearch,draft]);
  const [files, setFiles] = useState([]);
  const [images, setImages] = useState([]);
  const [missingImages, setMissingImages] = useState(0);
  // Retain the last image in this tab for explicit retry or selection only. A historical
  // turn has a count, never a data URL or a provider endpoint.
  const [transfer,selectForAgent]=useState(null);
  const lastImages = useRef(null);
  const [history, setHistory] = useState(false);
  const [runState, setRunState] = useState("");
  const [queue,setQueue] = useState([]);
  const [hold,setHold] = useState(false);
  // Never silently send a queued message through a changed service.
  const generation = useMemo(() => Symbol(key + profile.mode), [profile,key]);
  useEffect(() => { setPlan(null); }, [generation]);
  const busy = Boolean(runState);
  const [reading, setReading] = useState(false);
  const [partial, setPartial] = useState("");
  const [notice, setNotice] = useState("");
  const [unsaved, setUnsaved] = useState(false);
  const defaultInput = useRef(), upload = useRef(), log = useRef(), lock = useRef(null);
  const input = inline ? agent.input : defaultInput;
  useEffect(() => () => {
    lock.current?.controller.abort();
    lock.current = null;
  }, [key]);
  const thread = threads.find(t => t.id === selected);
  const turns = useMemo(()=>thread?.turns || [],[thread]);
  const timeline = useMemo(() => turns.map(turn => signedIn && syncableId('chat', bookmarkId(turn))
    ? {...turn, bookmarked:bookmarks.ids.has(bookmarkId(turn))} : turn), [turns, signedIn, bookmarks.ids]);
  const latest = turns.at(-1);
  const pending = latest?.pending;
  const production=useProductionActivity(agent,owner,turns);
  const running=busy||production.active;
  const needsAnswer=inline&&!running&&Boolean(latest?.agentCard&&!latest.agentCard.taskId&&!latest.agentCard.section);
  const lastQueued=useRef(null),resumed=useRef(null);
  const selectedModel = models.find(m => m.id === model);
  const ready = custom || Boolean(selectedModel?.credits_per_million);
  const paused = usePlatformStatus(model, custom ? "own_key" : "platform") === "paused";
  const disabled = busy || reading || Boolean(agent?.locked);
  const composing = busy && runState !== "counting" && runState !== "query";
  const editorLocked = Boolean(agent?.locked) || reading || runState === "counting" || (pending && !composing);
  const waiting = queue.length > 0;
  const queryNeeded = pending && !busy;
  const enqueue = composing || production.active || (waiting&&!needsAnswer);
  const changed = waiting && (queue[0].generation !== generation ||
    inline&&queue[0].scope!=null&&queue[0].scope!==agent.queueScope);
  const text = draft.trim() || (images.length ? imagePrompt : "");
  const supportsImages = !images.length || chatAcceptsImages(model, custom);
  const requestModel = custom ? profile.model : model;
  const suggestion = !assistant && !disabled && !waiting && !draft && !files.length && !images.length &&
    !missingImages && latest && !latest.agentCard && !latest.agentLocal && latest.rid !== dismissed ? nextSuggestion(latest) : "";
  function acceptSuggestion() {
    if (!suggestion || input.current.value) return;
    setDraft(suggestion);
    setDismissed(latest.rid);
    input.current.focus();
  }
  const inputTokenLimit = selectedModel?.input_token_limit;
  const textBodyLimit = isPlatformClaude({model:requestModel, custom}) ? REQUEST_BODY_LIMIT : TEXT_BODY_LIMIT;
  const embedded = Boolean(assistant);
  const request = useMemo(()=>({text,files,context,images,model:requestModel,custom,inputTokenLimit,search,assisted,plan,
    ...(inline && {discussion:true}),
    suggest:!embedded && !images.length && !files.length && !assisted && search !== "answer" && canSuggest(text)}),
    [text,files,context,images,requestModel,custom,inputTokenLimit,search,assisted,plan,embedded,inline]);
  const [preview,setPreview] = useState(null);
  const previewJob = useRef(null);
  useEffect(() => {
    setPreview(null);
    if (disabled || pending || (inline && !signedIn) || (!request.text && !request.files.length)) return;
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
  }, [turns,request,disabled,pending,inline,signedIn]);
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
      if (controller.signal.aborted) return;
      let preferred;
      if (inline) {
        try { preferred = localStorage.getItem(key + ":model"); } catch { /* Optional preference. */ }
      }
      setModels(data.models);
      const available=id=>data.models.some(item=>item.id===id);
      const initial=inline&&available(ASTRA)?ASTRA:data.default_model;
      setModel(inline&&preferred&&available(preferred)?preferred:initial);
      if(inline&&preferred&&!available(preferred))setNotice("上次选择的模型已不可用，发送前请核对当前模型。");
    }).catch(() => { if (!controller.signal.aborted) setNotice("读取模型列表失败，请刷新页面重试。"); });
    return () => controller.abort();
  }, [needModels, models.length, inline, key]);
  function chooseModel(id) {
    setModel(id); setEffort("high");
    if (inline) {
      try { localStorage.setItem(key + ":model", id); } catch { /* Current page only. */ }
    }
  }
  useEffect(() => {
    if (!signedIn) return;
    try {
      if (threads.length) localStorage.setItem(key, JSON.stringify(threads));
      else localStorage.removeItem(key);
      setUnsaved(false);
    } catch { setUnsaved(true); }
  }, [threads, key, signedIn]);
  useChatScroll(log,selected,turns.length > 0,inline?latest?.agentCard?.taskId:undefined);

  function bookmark(index) {
    const saved = !timeline[index].bookmarked;
    bookmarks.change(bookmarkId(timeline[index]), saved);
    setThreads(prev => prev.map(row => row.id !== selected ? row : {...row, turns:row.turns.map((turn,i) =>
      i === index ? {...turn, bookmarked:saved} : turn)}));
  }

  function stop(steering = false) {
    const run = lock.current;
    if (!run) return;
    if (!run.stop && !steering) setNotice("已停止准备，消息未发送。");
    run.stop?.(steering);
    lock.current = null;
    run.controller.abort();
    setRunState(""); setPartial(""); setHold(!steering);
    input.current?.focus();
  }

  const localAction=inline&&agent.localAction&&!editorLocked&&!running&&!waiting&&!pending&&!reading;
  const hasChatFiles=!!(files.length||images.length||missingImages);
  const chooseAttachments=localAction&&hasChatFiles&&!agent.hasProductionFiles;
  function stopCurrent(){
    if(busy)stop();
    else if(production.active){
      setHold(true);
      production.stop();
      input.current?.focus();
    }
  }
  const showStop=inline&&running&&(!text&&!files.length||editorLocked);
  function routeAgent(entry,answer=""){
    const queued=entry?.request;
    const body=queued||request;
    const chatText=answer||body.text;
    const queuedFiles=!!(body.files.length||body.images.length);
    const guided=entry?.guideFrom?guideRequest(chatText,entry.guideFrom):null;
    const review=!!entry?.guideFrom?.agentCard?.taskId;
    function clear(){
      if(entry)setQueue(prev=>prev.filter(job=>job!==entry));
      else setDraft("");
    }
    function blocked(reason){
      if(entry)setHold(true);
      setNotice(reason);
    }
    if(guided?.cancel){clear();setHold(true);setNotice("已停止后续操作。已提交的部分仍可能扣费。");return;}
    let order;
    try{
      if(!guided?.discuss&&(!queued?.steer||guided)&&!(entry&&queuedFiles)){
        order=agent.route({text:guided?.text||chatText,model:body.model,plan:body.plan,effort:entry?.effort??effort,
          custom,ready,hasChatFiles:entry?queuedFiles:hasChatFiles,paused,threadId:selected,latest,turns,review,fromQueue:!!entry});
      }
    }catch(e){blocked(e.message);return;}
    if(order?.pickReferences){
      if(files.length||!images.length||missingImages){
        blocked("生图只接受图片参考。请先移除对话文档或补齐图片，也可以直接添加制作附件。");return;
      }
      selectForAgent({turn:{text:draft,files:[],imageCount:images.length},pictures:images,forPicture:true});
      return;
    }
    if(order?.handled){if(order.clear||entry)clear();return;}
    if(order?.blocked){blocked(order.blocked);return;}
    if(order?.local){
      setNotice("");setHistory(false);
      const id=selected||crypto.randomUUID();
      const turn={rid:crypto.randomUUID(),model:body.model,text:chatText,discussion:true,agentLocal:true,reply:order.local};
      setThreads(prev=>[{id,turns:[...turns,turn]},...prev.filter(t=>t.id!==id)].slice(0,30));
      select(id,true);clear();
      resolveOrder(order,id,turn);
      return;
    }
    if(order){void send("send",entry,{...order,answer:answer||guided?.text});return;}
    if(!answer)void send("send",entry);
  }
  function submit(steering = false,answer = "") {
    // A choice in a live Agent question can answer in one click. Never
    // discard a draft or implicitly send attachments with that answer.
    if(answer&&(!inline||draft||hasChatFiles||waiting&&!needsAnswer||disabled||pending||!signedIn||!ready||paused)){
      if(draft||hasChatFiles)setNotice("输入框里还有内容。请先发出或清空，再选择。");
      return;
    }
    if (agent?.locked) return;
    if(localAction&&!steering){
      if(chooseAttachments)selectForAgent({turn:{text:draft,files,imageCount:images.length},pictures:images});
      else agent.localAction();
      return;
    }
    if (!signedIn) { if (!inline || text || files.length) send(); return; }
    if (editorLocked || paused || (!canSend&&!answer)) return;
    if (!enqueue) {
      if(agent?.route)routeAgent(null,answer);
      else void send();
      return;
    }
    const entry = waitingDraft(request,effort,custom,generation);
    if(inline)entry.scope=agent.queueScope;
    if (steering) return guide(entry);
    setQueue(prev => [...prev,entry]);
    setDraft(""); setFiles([]); setImages([]); setMissingImages(0);
    input.current?.focus();
  }

  function guide(entry) {
    if (entry.generation!==generation||entry.scope!=null&&entry.scope!==agent?.queueScope)return;
    if(production.active){
      const next={...entry,request:{...entry.request,steer:true},guideFrom:production.current};
      if(!queue.includes(entry)){setDraft("");setFiles([]);setImages([]);setMissingImages(0);}
      setQueue(prev=>[next,...prev.filter(item=>item.id!==entry.id)]);
      setHold(false);production.stop();
      return;
    }
    if (!composing || !lock.current) return;
    const original = lastImages.current;
    const previous = original?.rid === latest?.rid && original.service === service ? original.images : [];
    const pictures = [...previous, ...entry.request.images];
    if (pictures.length > maxChatImages) {
      setNotice("引导会沿用当前提问的图片。合计最多 "+maxChatImages+" 张，可改为排队发送。"); return;
    }
    const next = {...entry, request:{...entry.request, steer:true, images:pictures},
      ...(lock.current.agentOrder&&{guideFrom:latest})};
    if (!queue.includes(entry)) { setDraft(""); setFiles([]); setImages([]); setMissingImages(0); }
    setQueue(prev => [next,...prev.filter(item => item.id !== entry.id)]);
    stop(true);
  }

  // Wait for the previous turn to commit before building the next context.
  // Taking the lock synchronously prevents duplicate sends in Strict Mode.
  const pump = React.useEffectEvent(() => {
    if (waiting && !hold && !pending && !disabled && !settings && !history && signedIn && !changed && !paused && !lock.current) {
      if(production.active||needsAnswer)return;
      const first=queue[0];
      if(production.stopped&&!first.guideFrom&&resumed.current!==latest?.rid){setHold(true);return;}
      if(!agent?.route){void send("send",first);return;}
      if(lastQueued.current===first)return;
      lastQueued.current=first;
      routeAgent(first);
    }
  });
  useEffect(() => {
    if(hold||!waiting||busy)lastQueued.current=null;
    pump();
  }, [queue,hold,pending,disabled,settings,history,signedIn,changed,paused,production.active,production.stopped,needsAnswer,waiting,busy,latest?.rid]);

  function editWaiting(entry) {
    if (draft || images.length || files.length) { setNotice("输入框里已有内容，请先发送或清空。"); return; }
    setQueue(prev => prev.filter(item=>item!==entry));
    setDraft(entry.request.text); setFiles(entry.request.files); setImages(entry.request.images);
    setEffort(entry.effort); setMissingImages(0);
    setPlan(entry.generation === generation ? entry.request.plan : null);
    setNotice(""); input.current?.focus();
  }

  const stopOnEscape = React.useEffectEvent(() => stopCurrent());
  useEffect(() => {
    if (!running) return;
    function escape(e) {
      if (e.key !== "Escape" || e.isComposing || e.defaultPrevented || document.querySelector("dialog[open]") ||
          !input.current?.getClientRects().length) return;
      e.preventDefault(); stopOnEscape();
    }
    window.addEventListener("keydown",escape);
    return () => window.removeEventListener("keydown",escape);
  }, [running,input]);

  function open(id) {
    if (!id) setEffort("high");
    select(id); setHistory(false); setNotice("");
    if (inline) lastImages.current=null;
    else setDraft("");
    setFiles([]); setImages([]); setMissingImages(0);
    input.current?.focus();
  }
  function paste(event) {
    const pasted = pastedChatImages(event.clipboardData);
    if (!pasted.length) return;
    if (inline) event.stopPropagation();
    if (!event.clipboardData.getData("text/plain")) event.preventDefault();
    attach(pasted);
  }
  async function attach(selectedFiles, fromWeb = false) {
    if (!selectedFiles.length || editorLocked) return;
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
          const {source} = await importPptFile(file,"chat",{limit:textBodyLimit,maxMB:attachmentMB,pages:Infinity});
          if (size + source.text.length > textBodyLimit * 2) {
            // Bound retained attachment text even if many large documents were selected.
            const reduced = await fitAttachments({model:requestModel,custom,inputTokenLimit,files:[...loaded,source]});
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
  function updateOrder(id,rid,fields){
    setThreads(prev=>prev.map(row=>row.id!==id?row:{...row,turns:row.turns.map(t=>
      t.rid===rid?{...t,...fields}:t)}));
  }
  function resolveOrder(order,id,turn){
    if(order?.finish)void order.finish({id,turn,update:fields=>updateOrder(id,turn.rid,fields)});
  }
  async function send(action = "send", queued = null, order = null) {
    if (!signedIn) {
      if (assistant || inline) onLogin({text:draft});
      else onLogin();
      return;
    }
    const recover = action === "query", resume = action === "resume", fresh = !recover && !resume;
    if (lock.current || disabled || (recover ? !pending : pending || (fresh && !queued && !canSend && !order?.answer))) return;
    const preparedRequest = queued?.request ?? request;
    const message = order?{...preparedRequest,text:order.answer||preparedRequest.text,context:order.context,search:undefined,assisted:false,suggest:false}:preparedRequest;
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
      try { chatConnection(profile); } catch { setHold(true); setSettings(true); return; }
    }
    const pictures = resume ? (cached ? lastImages.current.images : latest.imageCount ? images : []) : message.images;
    const prior = fresh ? turns : turns.slice(0,-1);
    const run = {controller:new AbortController(),agentOrder:!!order};
    lock.current = run;
    const active = () => lock.current === run;
    setNotice(""); setHistory(false); setHold(false);
    let prepared;
    if (!recover) {
      setRunState("counting");
      try {
        let history=prior;
        if(inline&&!custom&&prior.some(t=>t.agentCard?.taskId)){
          const {withTaskFacts}=await import("../lib/agent/orderMemory.js");
          history=await withTaskFacts(owner,prior);
          if(!active())return;
        }
        prepared = resume ? await prepareContext(history,{...latest,images:pictures}) :
          (history===prior && !order && !queued && preparedPreview) || await prepareContext(history,message);
        if (!active()) return;
        if (!prepared) { setNotice("超出本轮上下文容量，请缩短消息或减少附件。"); return; }
      } catch (error) {
        if (active()) setNotice(error instanceof ContextCounterUnavailable
          ? "分词组件暂时不可用，消息未发送。请先复制草稿，刷新页面后重试。"
          : "暂时无法准备消息，尚未发送，请重试。");
        return;
      } finally {
        if (active() && !prepared) { lock.current = null; setRunState(""); setHold(true); }
      }
    }
    setRunState(recover ? "query" : "writing");
    const id = selected || crypto.randomUUID();
    // A queued draft owns its own limits. A manual query or continuation never
    // starts a new review cycle or spends the next draft's budget.
    const persistent = fresh && !assistant ? createPersistentRun(message.plan,{custom}) : null;
    const seen = persistent ? repeatedOutput() : null;
    let turn = fresh ? {rid:crypto.randomUUID(), text:message.text, context:message.context, search:message.search,
      ...(message.discussion && {discussion:true}),
      persistentRound:persistent?.round,
      imageCount:pictures.length || undefined, files:prepared.files, format:message.format, suggest:message.suggest, custom, model:message.model,
      steer:message.steer, effort:custom ? undefined : queued?.effort ?? effort, pending:true, compressed:prepared.compressed, summary:prepared.summary} : latest;
    // prefixLength is the already settled part. Replace the active stream with
    // its canonical result on GET, never append the same generation twice.
    if (recover && turn.reviewPrefix) turn = {...turn,incomplete:turn.reviewPrefix};
    let incomplete = turn.incomplete || "";
    let checkpoint = 0;
    function receive(text) {
      if (!active()) return;
      incomplete = (turn.incomplete || "").slice(0, turn.prefixLength || 0) + text;
      if (turn.reply) return; // Never stream internal review markers over a usable answer.
      setPartial(turn.suggest ? visibleReply(incomplete) : incomplete);
      if (Date.now() - checkpoint >= 5000) {
        checkpoint = Date.now();
        save({...turn, incomplete});
      }
    }
    function save(last) {
      if (!active()) return;
      if (last.suggest && last.incomplete && !last.reply) last = {...last,incomplete:visibleReply(last.incomplete)};
      if (last.pending && last.reply) {
        last = {...last, reviewPrefix:last.incomplete?.slice(0,last.prefixLength || 0), incomplete:undefined};
      }
      setThreads(prev => {
        const old = prev.find(t=>t.id===id)?.turns || prior;
        const previous = old[prior.length];
        const updated = {id, turns:[...old.slice(0,prior.length), {...last,
          bookmarkId:previous ? bookmarkId(previous) : bookmarkId(last), bookmarked:previous?.bookmarked}]};
        return [updated, ...prev.filter(t => t.id !== id)].slice(0,30);
      });
    }
    function pause(error, resumable = false) {
      if (!active()) return;
      setHold(true);
      if (turn.reply) {
        save(finishChatTurn(turn,turn.reply,error+" 已保留上一版。"));
        return;
      }
      save({...turn, pending:false, incomplete, error, resumable});
    }
    function requestSegment(headers, rid, payload, receiveText) {
      run.controller.signal.throwIfAborted();
      run.rid = rid;
      const args = [headers,rid,payload,receiveText,turn.custom ? profile : undefined,undefined,undefined,run.controller.signal];
      return persistent ? persistent.request(chatRequest,...args) : chatRequest(...args);
    }
    run.stop = steering => {
      persistent?.stop();
      const error = steering ? "已转向新要求" : "已停止生成";
      save(turn.reply ? {...finishChatTurn(turn,turn.reply,error+"，已保留上一版"),cancelled:true}
        : {...turn, pending:false, cancelled:true, incomplete, error, resumable:Boolean(incomplete.trim())});
      if (run.rid && !turn.custom) {
        const rid = turn.rid;
        stopChatRequest(authHeaders,run.rid).then(ack => {
          if (!ack) setThreads(prev => prev.map(row => row.id !== id ? row : {...row, turns:row.turns.map(t =>
            t.rid === rid && t.cancelled ? {...t,[t.reply ? "persistentNote" : "error"]:error+"，服务端停止状态未确认，请核对积分记录。"} : t)}));
          Promise.resolve(onAccountRefresh?.()).catch(()=>{});
        });
      }
    };
    if (fresh) {
      if (!custom) recordModelUse(owner, "platform", message.model);
      lastImages.current = {rid:turn.rid,service,images:pictures};
      save(turn); select(id,true);
      if (queued) setQueue(prev => prev.filter(item => item !== queued));
      else { setDraft(""); setFiles([]); setImages([]); setMissingImages(0); }
    }
    try {
      if (message.assisted && fresh) {
        let reference;
        try {
          reference=await researchContext(authHeaders,message.text,requestSegment);
          if (!active()) return;
          run.rid = null;
        } catch (error) {
          pause(error.rejected?error.message:"联网结果未确认，本轮未提交给 DeepSeek，请先核对积分记录。");
          return;
        }
        turn={...turn,reference:reference.context,sources:reference.sources,lookupCharge:reference.charge};
        save(turn);
      }
      let attempt = 0;
      while (active()) {
        const continuing = resume || attempt > 0;
        let body;
        try {
          body = recover ? null : await chatBody(
            turn.reply ? {...turn,reference:reviewReference(turn)} : turn,
            prepared, pictures, assistant?.kind, continuing ? incomplete : ""
          );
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
          turn = {...turn, rid, pending:true, cancelled:false, error:undefined, resumable:false, attempt,
            incomplete, prefixLength:incomplete.length, segments:(turn.segments || 1) + 1};
          lastImages.current = {rid,service,images:pictures};
          if (resume && !attempt && !cached && turn.imageCount) setImages([]);
          checkpoint = 0;
          save(turn);
          if (!turn.reply) setPartial(incomplete);
        }
        const result = await confirmChatSegment(
          payload => requestSegment(authHeaders, turn.rid, payload, receive),
          body, {custom:turn.custom, active, checking:value => {
            if (active()) setRunState(value ? "checking" : "writing");
          }}
        );
        if (!active()) return;
        run.rid = null;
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
          if (result.stop_requested) {
            turn = {...turn, cancelled:true};
            pause("已停止生成", Boolean(incomplete.trim()));
            return;
          }
          if (segment.stopped) { pause(persistent?.reason || textBalanceMessage("AI_CHAT_BALANCE_EXHAUSTED"), true); return; }
          if (!segment.advanced) { pause("未收到新的内容，已停止自动续写。", true); return; }
          if (!segment.interrupted) {
            if (turn.suggest && !turn.reply) {
              const clean = splitSuggestion(incomplete);
              incomplete = clean.reply;
              turn = {...turn,suggestion:clean.suggestion};
            }
            const review = turn.reply ? parseChatReview(turn,incomplete,seen) : null;
            if (review && review.reply !== turn.reply) turn = {...turn,suggestion:undefined};
            if (!review) seen?.(incomplete);
            const reply = review?.reply ?? incomplete;
            if (!review?.done && persistent?.next()) {
              // Advance in the same visible turn, preserving the last complete
              // version even if the next request is stopped, lost or rejected.
              turn = {...turn,reply,rid:crypto.randomUUID(),search:undefined,incomplete:undefined,
                prefixLength:0,attempt:0,persistentRound:persistent.round};
              lastImages.current = {rid:turn.rid,service,images:pictures};
              attempt = 0;
              incomplete = "";
              setPartial("");
              save(turn);
              continue;
            }
            // Agent can explicitly copy the latest chat image to production. Never persist
            // its data URL in history or add it to a later message automatically.
            if (!inline || !turn.imageCount) lastImages.current = null;
            const note = review?.done ? review.note : persistent?.reason || review?.note ||
              (turn.persistentRound && recover ? "已恢复原回复" : undefined);
            const finished=finishChatTurn(turn,reply,note);
            save(finished);
            if(fresh&&order&&active()&&!run.controller.signal.aborted&&
              (!persistent||review?.done&&!/不完整|缺少|重复/.test(review.note||""))){
              resolveOrder(order,id,finished);
            }
            return;
          }
          if (persistent?.reason) { pause(persistent.reason, true); return; }
          if (recover || attempt >= MAX_AUTO_CONTINUATIONS) {
            pause(recover ? "原消息已确认，回复尚未完成。" :
              "本次已自动续写 "+MAX_AUTO_CONTINUATIONS+" 次，回复尚未完成。", true);
            return;
          }
          attempt++;
          continue;
        }
        if (result.status === "failed" || result.status === "succeeded") {
          if (result.error_code === "AI_CHAT_STOPPED") turn = {...turn,cancelled:true};
          const reason = (result.error_code === "AI_CHAT_BALANCE_EXHAUSTED" && persistent?.reason) || textBalanceMessage(result.error_code) || {
            AI_CHAT_STOPPED: "已停止生成。",
            AI_CHAT_OUTPUT_LIMIT: "达到单次输出上限，请缩短本次任务后再试。",
            AI_CHAT_TIMEOUT: "模型响应超时，可降低思考强度或切换模型。",
            ...(turn.search==="answer" ? {AI_CHAT_RESULT_INVALID:"未获得可核对的联网结果，请调整问题后重试。"} : {}),
            AI_CHAT_CONTEXT_EXCEEDED: "对话超过模型的上下文上限，请减少附件或新建对话。",
            AI_CHAT_EVENT_TOO_LARGE: "服务返回的单个数据包过大，回复已中止。",
            AI_CHAT_RESPONSE_INTERRUPTED: "连接中断或服务未返回完整回复。",
          }[result.error_code] || "生成失败。";
          const message = result.status === "failed" ? reason : "回复已过期，无法恢复。";
          turn = {...turn,charge:chatCharge(turn.charge,result.billing)};
          const resumable = Boolean(turn.cancelled && incomplete.trim()) || Boolean(turn.prefixLength &&
            ["AI_CHAT_BALANCE_EXHAUSTED","AI_CHAT_BUDGET_UNAVAILABLE","AI_CHAT_TIMEOUT","AI_CHAT_RESPONSE_INTERRUPTED"].includes(result.error_code));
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
        setHold(true);
        publishModelStatus(turn.model, "paused");
        if (turn.prefixLength || turn.reply) { pause(MODEL_WARNINGS.paused.detail, true); return; }
        setThreads(prev => prev.flatMap(t => t.id !== id ? [t] : prior.length ? [{...t, turns:prior}] : []));
        if (!prior.length) select(null);
        setQueue(prev => [queued || waitingDraft(message,effort,custom,generation),...prev]);
        setNotice(MODEL_WARNINGS.paused.detail);
      } else if (err.rejected && !recover) {
        pause(err.message,err.code === "PERSISTENT_STOPPED" && Boolean(turn.prefixLength));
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
  const serviceButton = <ServiceButton kind="对话" compact={Boolean(assistant)} custom={custom} disabled={disabled || waiting}
        configured={custom ? Boolean(profile.apiKey && profile.endpoint && profile.model) : ready}
        onClick={()=>{setHistory(false);setSettings(true);}}/>;
  const modelName=custom?(profile.model||"自带 API"):selectedModel?.label||"选择模型";
  const efforts=!custom&&selectedModel?.efforts;
  const effortName=efforts?.length?effortLabels[effort]:null;
  const modelPicker = <>
    {custom ? <button className="chat-model chat-own-model" disabled={disabled || pending || waiting} onClick={()=>setSettings(true)}>
            <span>自定义 API · {profile.model || "请配置"}</span>
          </button> : <ModelPicker className="chat-model" aria-label="对话模型" disabled={disabled || Boolean(pending) || waiting} value={model}
            options={models.map(m => ({value:m.id, label:m.label}))}
            onChange={chooseModel}/>}
    {!!efforts?.length && <ChatEffort efforts={efforts} value={effort} onChange={setEffort} disabled={editorLocked}/>}
  </>;
  const settingsDialog = settings && <ChatService owner={owner} profile={profile} signedIn={signedIn}
      onLogin={assistant || inline ? () => onLogin({text:draft}) : onLogin} models={models} model={model} pending={Boolean(pending)}
      onModelChange={chooseModel}
      onClose={()=>{setSettings(false);setNotice("");}}/>;
  const historyPanel = history && <ChatHistory threads={threads} onClose={()=>setHistory(false)} onOpen={open} onDelete={id=>{
      if (!window.confirm("删除本机的这段对话？")) return;
      setThreads(prev => prev.filter(item => item.id !== id));
      if (selected === id) open();
    }}/>;
  const transferDialog = transfer && <React.Suspense fallback={<small>读取本次选择…</small>}>
    <TransferDialog owner={owner} {...transfer} onCopy={agent?.copyFiles} close={copied=>{
      if(copied&&transfer.forPicture){
        setImages([]);
        setNotice("参考图已添到制作附件。核对描述和图片后再发送。");
      }
      selectForAgent(null);
    }}/>
  </React.Suspense>;
  const renderTranscript = action => <div className="chat-transcript">
        {!assistant && <ChatTimeline key={selected} turns={timeline} log={log} onBookmark={bookmark}/>}
        <div className="chat-log" ref={log} role={inline?"log":undefined} aria-label={inline?"消息":undefined} tabIndex={inline?0:undefined}>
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
          {!inline && <small>{t.custom ? "自定义 API · "+t.model : models.find(m => m.id === t.model)?.label || t.model}{t.effort && " · 思考强度 " + effortLabels[t.effort]}
            {t.segments > 1 && " · "+t.segments+" 段回复"}
          </small>}
          {!assistant && !t.pending && (inline ? t.files?.length>0 || (t.imageCount>0 && lastImages.current?.rid===t.rid) : t.text) &&
            <button type="button" className="pa-chat-request" disabled={disabled||waiting}
              onClick={()=>selectForAgent({turn:{text:t.text,files:t.files,imageCount:t.imageCount},pictures:lastImages.current?.rid===t.rid?lastImages.current.images:[]})}>
              {inline?"选用对话附件":"带入 Agent"}
            </button>}
          {t.persistentRound && <small className="chat-persistent-note">
            持续模式 · 第 {t.persistentRound} 轮
            {t.pending ? (busy ? (t.reply ? " · 正在复核上一版" : " · 正在生成") : " · 等待确认")
              : t.persistentNote && " · "+t.persistentNote}
          </small>}
          {t.incomplete && !(t.pending && busy && partial) && <>
            <div className="chat-prose">{t.incomplete}</div>
            <div className="chat-actions"><span>{t.cancelled ? "已保留生成内容" : "未完成的回复"}</span><CopyButton text={t.incomplete}/></div>
          </>}
          {t.reply ? inline&&t.agentLocal?(t.agentCard?.taskId?null:<><div className="chat-prose">{t.reply}</div>
            {t.agentRecall&&t.reply.includes("实际提交的提示词\n")&&<div className="chat-actions"><CopyButton text={t.reply.slice(t.reply.indexOf("实际提交的提示词\n")+"实际提交的提示词\n".length)}/></div>}</>):
            inline&&t.agentCard&&t.reply.includes("【生图描述】")?
              <details className="pa-picture-brief" open={!!t.agentCard.offer&&t===latest}>
                <summary>生图描述</summary><p>{t.reply.split("【生图描述】").at(-1).replace(/^\*\*/,"").trim()}</p>
              </details>:<Answer admin={admin} turn={t} showUsage={!inline}/> :
            t.pending ? <div className="chat-prose">{busy && requestedFiles(t).length ? "正在生成文件…" : partial || (busy ? (t.search==="answer" ? "正在联网检索并整理资料…" : "正在思考…") : "等待确认回复")}</div>
            : t.error ? <div className="chat-actions">{t.error}
            {t === latest && t.resumable && t.incomplete && <button type="button" className="chat-resume" disabled={disabled || waiting}
              title={t.custom ? "后续由中转站计费" : "后续每段按实际 Token 计费"}
              onClick={() => send("resume")}>继续写</button>}
            <button disabled={disabled || pending || waiting} onClick={() => {
              const last = lastImages.current;
              const restored = last?.rid === t.rid && last.service === service ? last.images : [];
              setImages(restored); setMissingImages(restored.length ? 0 : t.imageCount || 0);
              setDraft(t.text); setFiles(t.files || []);
              if (!t.custom) {setModel(t.model); setEffort(t.effort || "high");}
              if (Boolean(t.custom)!==custom) setSettings(true);
              input.current?.focus();
            }}>恢复输入</button></div> : null}
          {!inline && t.error && !t.reply && t.charge!=null && <small>实扣 {userCredits(t.charge,admin)} 积分</small>}
          {!inline && t.lookupCharge!=null && <small>独立联网搜索 · {userCredits(t.lookupCharge,admin)} 积分</small>}
          <WebSources sources={t.sources}/>
          {inline&&t.agentCard&&!t.pending&&agent.renderOrder?.({turn:t,latest:t.rid===latest?.rid,
            disabled:disabled||production.active||!!waiting&&!needsAnswer||!!pending,update:fields=>updateOrder(selected,t.rid,fields),
            answer:value=>submit(false,value),
            choose:value=>{if(!draft){setDraft(value);input.current?.focus();}else setNotice("请先发出或清空输入框里的内容。");}})}
          {t.reply && !t.pending && !t.agentLocal && !t.agentCard && action?.(t.reply,t.text)}
        </article>)}
        </div>
      </div>;
  const webReference = !agent?.automatic&&
    <WebReference value={draft} onChange={setDraft} authHeaders={authHeaders} maxLength={textBodyLimit}
      disabled={editorLocked} compact={!!assistant}
      onImage={!assistant && chatAcceptsImages(model,custom) ? file=>attach([file],true) : undefined}
      imageDisabled={images.length>=maxChatImages}/>;
  const composer = <>
      {waiting && <ChatQueue queue={queue} paused={hold || paused || queryNeeded || needsAnswer} changed={changed} blocked={paused || queryNeeded || needsAnswer}
        busy={reading || runState==="counting"} steering={(composing||production.active) && !changed && !reading && !paused}
        resume={()=>{resumed.current=latest?.rid;setHold(false);}} onGuide={guide} onEdit={editWaiting}
        onFirst={entry=>setQueue(prev=>moveToFront(prev,entry.id))}
        onRemove={entry=>setQueue(prev=>prev.filter(item=>item!==entry))}/>}
      {(busy||production.active&&text) && <div className="chat-run">
        <small role="status">{production.active?"制作中 · 已提交的部分仍可能扣费":runState==="checking" ? "正在核对原消息" : runState==="counting" ? "正在准备消息" :
          runState==="query" ? "正在查询" : latest?.persistentRound && latest.pending ?
            (latest.reply ? "复核中" : "生成中")+" · 第 "+latest.persistentRound+" 轮"
            : latest?.attempt ? "正在续写…" : "正在回复…"}</small>
        {(composing||production.active) && text && <button type="button" disabled={editorLocked || !canSend || paused}
          title="停止本次回复，带上当前进度按新要求回答（Ctrl / ⌘ + Enter）" onClick={()=>submit(true)}>
          <CornerUpRight/>立即引导</button>}
        {!inline&&<button type="button" title="停止生成（Esc）" className="chat-stop" onClick={()=>stop()}>
          <Square fill="currentColor"/>停止生成</button>}
      </div>}
      <div className="chat-composer" data-standalone={!inline&&!assistant||undefined}>
        {assisted && <small role="status">{assistedSearchHint}</small>}
        {search==="answer" && <small role="status">将联网查找公开资料，{tokenBillingHint}</small>}
        {(images.length > 0 || files.length > 0) && <div className="chat-attachments" aria-label={inline?"对话附件":undefined}>
          <div className="chat-actions"><small>{images.length + files.length} {inline?"个对话附件，随消息发送":"个附件"}</small>
            <button disabled={editorLocked} onClick={()=>{setFiles([]); setImages([]);}}>全部移除</button></div>
          {images.length > 0 && <div className="chat-image-list">
            {images.map((src,i) => <div key={i}>
              <img src={src} alt={"附图 "+(i+1)}/>
              <button type="button" aria-label={"移除第 "+(i+1)+" 张图片"} disabled={editorLocked}
                onClick={() => setImages(images.filter((_,n) => i !== n))}><X/></button>
            </div>)}
          </div>}
          {!supportsImages && <p role="alert">当前模型不支持看图，请切换到 GPT-6.3 Astra、GPT-6.2 Sol 或 Claude Opus 5.6。图片已保留。</p>}
          {images.length > 0 && custom && <p role="status">图片将发送到你设置的中转站，请确认所选模型支持看图。</p>}
          <div className="chat-attachment-list">{(attached||files).map((f,i) => <button key={i} title={f.text.slice(0,160)} disabled={editorLocked} onClick={() => setFiles(files.filter((_,n) => i !== n))}>
          <FileText/><span>{f.name} · {f.text.length} 字符{f.partial?" · 部分":""}</span><X/></button>)}</div>
          {attached?.some(f=>f.partial) && <p role="status">标有「部分」的附件仅发送开头摘录。移除其他附件可增加可读篇幅。</p>}
        </div>}
        {missingImages > images.length && <div className="chat-missing-images" role="alert">
          <span>原消息含 {missingImages} 张图片，无法完整恢复。请补充 {missingImages - images.length} 张图片。</span>
          <button type="button" disabled={editorLocked} onClick={() => upload.current.click()}>重新添加</button>
          <button type="button" disabled={editorLocked} onClick={() => setMissingImages(0)}>
            {images.length ? "仅使用现有图片" : "不带图片继续"}
          </button>
        </div>}
        {!custom && model===CLAUDE_OPUS && <small>Claude 的上下文长度为估算值，积分按实际 Token 结算。</small>}
        {!attached && <p role="alert">超出本轮上下文容量，请缩短消息或减少附件。</p>}
        {!assistant&&((!inline&&draft.trim())||files.length>0||images.length>0)&&!editorLocked&&<button type="button" className="pa-chat-request"
          disabled={reading||disabled||waiting} onClick={()=>selectForAgent({turn:{text:draft,files,imageCount:images.length},pictures:images})}>{inline ? "选用对话附件" : "将本条要求带入 Agent"}</button>}
        <div className="chat-input-wrap">
        <textarea id={agent?.inputId} aria-label={inline?"任务要求":"输入消息"} aria-describedby={agent?.describedBy}
          disabled={Boolean(agent?.locked)} aria-description={suggestion ? "按 Tab 填入建议，按 Esc 忽略。"+suggestion : undefined}
          readOnly={runState==="counting"} onPaste={assistant ? undefined : paste} ref={input} rows={inline&&turns.length?2:3} value={draft}
          placeholder={suggestion ? "" : composing||production.active ? (inline&&window.matchMedia("(pointer: coarse), (max-width:720px)").matches?"输入后点 ↑ 排队，也可以点「立即引导」":"Enter 排队，Ctrl / ⌘ + Enter 立即引导") : agent?.placeholder || assistant?.placeholder || "输入消息，Shift + Enter 换行"} onChange={e => setDraft(e.target.value)}
          onKeyDown={e => {
            const key = suggestion && suggestionKey(e.nativeEvent);
            if (key) {
              e.preventDefault();
              if (key === "fill") acceptSuggestion();
              else setDismissed(latest.rid);
              return;
            }
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode!==229) {
              e.preventDefault();
              if (shouldSendMessage(e.nativeEvent)) submit((composing||production.active) && (e.ctrlKey || e.metaKey));
            }
          }}/>
        {suggestion && <div className="chat-suggestion">
          <span aria-hidden="true">{suggestion}</span><kbd aria-hidden="true">Tab</kbd>
          <button type="button" onClick={acceptSuggestion} aria-label={"填入建议 "+suggestion}>填入</button>
        </div>}
        </div>
        <div className="chat-actions" data-automatic={agent?.automatic?"true":undefined} data-agent={inline?"chat":undefined}>
          <input hidden type="file" multiple ref={upload} onChange={event => {
            const selectedFiles = Array.from(event.target.files || []);
            event.target.value = "";
            attach(selectedFiles);
          }} accept={".txt,.md,.csv,.tsv,.json,.yaml,.yml,.sql,.srt,.pdf,.docx,.pptx,.xlsx,.html,.htm,.py"+(assistant ? "" : ","+chatImageTypes)}/>
          {inline ? agent.renderToolbar({
            upload:()=>upload.current.click(), webReference, editorLocked, modelPicker,
            blocked:disabled||production.active||!!pending||!!waiting&&!needsAnswer,
            modelName, effortName,
            persistent:<PersistentMode value={plan} onChange={setPlan} custom={custom} disabled={editorLocked}/>,
            continuing:!!plan,
          }) : <>
            <button className="chat-upload" disabled={editorLocked} aria-label="上传附件"
              title={(assistant ? "" : "可粘贴截图或选择最多 "+maxChatImages+" 张图片。")+"文档支持混合多选，每份最多 "+attachmentMB+" MB。"}
              onClick={() => upload.current.click()}>{assistant?<Paperclip/>:<Plus/>}</button>
            <span className="chat-web-reference">{webReference}</span>
            {assistant?modelPicker:<>
              <span className="chat-spacer"/>
              <ChatModelMenu continuing={!!plan} modelName={modelName} effortName={effortName}
                modelPicker={modelPicker} persistent={<PersistentMode value={plan} onChange={setPlan} custom={custom} disabled={editorLocked}/>}/>
            </>}
          </>}
          {showStop?<button type="button" aria-label="停止生成" className="chat-submit chat-stop"
            title={production.active?"停止后续制作（Esc），已受理的部分仍可能扣费":"停止生成（Esc）"}
            onClick={stopCurrent}><Square size={14} fill="currentColor" strokeWidth={0} aria-hidden="true"/></button>:
          <button type="button" className="chat-submit" data-action={inline&&!enqueue&&(localAction||chooseAttachments||!signedIn)?"task":undefined}
            disabled={reading || agent?.locked || (inline && !signedIn && !text && !files.length) ||
              (!localAction&&!queryNeeded&&(editorLocked||(signedIn&&(paused||!canSend))))}
            title={enqueue?"Enter 排队 · Ctrl / ⌘ + Enter 立即引导":undefined}
            onClick={() => {
              if (signedIn && window.matchMedia("(pointer: fine)").matches) input.current?.focus();
              if (queryNeeded) send("query"); else submit();
            }}
            aria-label={queryNeeded?"查询原消息":enqueue?"加入队列":agent?.automatic ? (signedIn?"发送给 Agent":"登录后发送") : chooseAttachments ? "选择用于画布的对话附件" : localAction ? "按要求搭建画布" : !signedIn && !inline ? "登录" : "发送消息"}>
            {reading ? "读取中" : runState === "counting" ? "计算中" : runState === "query" ? "查询中" : queryNeeded ? "查询原消息" : !signedIn && !inline ? "登录" : enqueue&&!inline ? "排队" : <>{inline&&!enqueue&&(localAction||chooseAttachments||!signedIn&&agent.automatic)&&<span>{agent.automatic?"登录后发送":chooseAttachments?"选附件":"搭画布"}</span>}<ArrowUp/></>}
          </button>}
        </div>
      </div>
      {unsaved && <p role="alert">本机存储空间不足，最新对话未保存。</p>}
      {!assistant && bookmarks.error && <p role="alert">{bookmarks.error}</p>}
      {notice && (paused || notice !== MODEL_WARNINGS.paused.detail) && <p role="status">{notice}</p>}
  </>;
  if (inline) return <>
    {settingsDialog}{transferDialog}
    {agent.renderComposer({
      composer, serviceButton, renderTranscript, turns, historyPanel, hasChatFiles, hasHistory:threads.length>0,
      model, draftLength:Array.from(draft).length, automatic:!!agent.automatic, buildingCanvas:!!localAction, chooseAttachments:!!chooseAttachments,
      busy:running, reading, pending, waiting, custom, ready, paused, history,stopReply:running?stopCurrent:null,
      onHistory:()=>setHistory(!history), onNew:()=>open(),
    })}
  </>;
  return <section className="ai-chat">
    {transferDialog}
    <SectionTopbar area={!assistant && 'chat'}>{assistant?.headerStart}{!assistant && <h1><MessageCircle/>AI 对话</h1>}
      {serviceButton}
      <button className="chat-header-action" aria-label="历史记录" disabled={disabled || waiting} onClick={() => setHistory(!history)} aria-expanded={history}><History/><span>历史记录</span></button>
      <button className="chat-header-action" aria-label="新对话" disabled={disabled || waiting} onClick={() => open()}><Plus/><span>新对话</span></button>
      {!assistant && <AccountEntry compact/>}
    </SectionTopbar>
    {settingsDialog}{historyPanel}
    <div className={"chat-body" + (turns.length ? "" : " empty")}>
      {turns.length ? renderTranscript() : (assistant ? assistant.welcome(text => {
        setDraft(text); input.current?.focus();
      }) : <div className="chat-welcome">
        <div className="chat-symbol"><MessageCircle/><i/></div>
        <h2>今天想聊点什么？</h2>
        <p>粘贴截图或上传资料，直接说「整理成 Excel 表格和 PPT，给我下载」。</p>
      </div>)}
      {assistant?.controls({custom, format:requestedFiles(request).includes("py") ? "py" : "chat", disabled:disabled || !!pending || waiting})}
      {composer}
    </div>
  </section>;
}
