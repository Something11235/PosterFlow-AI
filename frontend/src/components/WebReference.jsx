import { useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Globe2, ImagePlus, LoaderCircle, X } from "lucide-react";
import { PromptAssistSession } from "../lib/promptAssistSession";
import { excerpt, prepareInsertion, publicLink, readWebReference, referenceFile, referenceLinks } from "../lib/webReference";
import "./webReference.css";
import {SearchPanel} from "./WebSearch";

function Reader({close, links, value, onChange, maxLength, disabled, plain, onImage, imageDisabled, imageOnly, headers, session}) {
  const dialog = useRef(null);
  const editor = useRef(null);
  const fieldId = useId();
  const request = useRef(null);
  const [initial] = useState(links[0] || '');
  const [search,setSearch] = useState(!initial);
  const [working,setWorking] = useState(false);
  const [address, setAddress] = useState(initial);
  const [page, setPage] = useState(null);
  const [body, setBody] = useState('');
  const [raw, setRaw] = useState(!!plain);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [pictures, setPictures] = useState({});
  const [chosen, setChosen] = useState([]);
  const [current, setCurrent] = useState(null);
  const [selection,setSelection] = useState('');
  const signedIn = !!(session.owner || headers?.Authorization);
  const selected = selection.trim() || body.trim();
  const insert = page && !imageOnly && prepareInsertion({value,link:address.trim(),page,plain:raw,text:selected,maxLength});
  const over = insert && selected.length > insert.room;

  useEffect(()=>{
    const node = editor.current;
    if(!node)return;
    // Touch selection handles and programmatic range changes also fire native select.
    const sync = ()=>setSelection(node.value.slice(node.selectionStart,node.selectionEnd));
    node.addEventListener('select',sync);
    return ()=>node.removeEventListener('select',sync);
  },[page]);

  function reset(next) {
    request.current?.abort();
    request.current = null;
    setAddress(next); setPage(null); setBusy(''); setError(''); setBody(''); setSelection('');
    setPictures({}); setCurrent(null); setChosen([]);
  }

  async function load(next, index = null) {
    if (!signedIn) return;
    if (index === null) reset(next);
    else {setCurrent(index);setError('');if (pictures[index]) return;}
    const controller = new AbortController();
    request.current = controller;
    setBusy(index === null ? '正在读取网页…' : '正在读取图片…');
    const timeout = setTimeout(()=>controller.abort(), 20000);
    try {
      const result = await readWebReference(next, headers, controller.signal, index !== null);
      if (controller !== request.current) return;
      if (index === null) { setPage(result); setBody(result.text); }
      else setPictures(prev=>({...prev,[index]:result}));
    } catch(e) {
      if (controller === request.current) setError(controller.signal.aborted ? '读取超时，请稍后重试。' :
        e instanceof TypeError ? '网络连接失败，请稍后重试。' : e.message);
    } finally {
      clearTimeout(timeout);
      if (controller === request.current) {request.current=null;setBusy('');}
    }
  }

  useEffect(()=>{
    const node = dialog.current;
    node.showModal();
    // A single known address is read only after the user opens the tool.
    const timer = signedIn && initial && links.length===1 ? setTimeout(()=>load(initial),0) : null;
    return ()=>{
      clearTimeout(timer);
      request.current?.abort(); request.current=null;
      node.close();
    };
    // Run once per dialog, never re-fetch because the surrounding draft changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[]);

  async function addImage() {
    if (!onImage || busy || disabled || imageDisabled || !pictures[current]) return;
    setBusy('正在添加图片…');setError('');
    try {
      await onImage(referenceFile(pictures[current],current));
      if (imageOnly) close();
      else setChosen(prev=>[...prev,current]);
    } catch(e) {setError(e.message || '添加图片失败，请稍后重试。');}
    finally {setBusy('');}
  }

  const canUse = insert && !over && selected && !busy && !disabled;
  const stop = e=>e.stopPropagation();
  return createPortal(<dialog className="pf-web" ref={dialog} aria-label="联网参考"
    onClick={stop} onPointerDown={stop} onMouseDown={stop} onPaste={stop} onKeyDown={stop}
    onCancel={e=>{e.preventDefault();stop(e);close();}}>
    <header><span><Globe2 size={19}/>联网参考</span>
      <button type="button" aria-label="关闭联网参考" onClick={close}><X size={19}/></button>
    </header>
    <div className="pf-web-switch">
      <button type="button" aria-pressed={search} onClick={()=>setSearch(true)}>联网搜索</button>
      <button type="button" aria-pressed={!search} onClick={()=>setSearch(false)}>指定网页</button>
    </div>
    <div className="pf-web-pane" hidden={!search}>
      <SearchPanel {...{value,headers,session,signedIn,onChange,maxLength,plain,disabled,imageOnly,close,working,setWorking}}
        openPage={url=>{setSearch(false);void load(url);}}/>
    </div>
    <div className="pf-web-pane" hidden={search}>
    <section>
      <label htmlFor={fieldId}>公开网页地址</label>
      <div className="pf-web-row">
        <input type="url" autoComplete="off" id={fieldId} value={address} placeholder="https://…"
          onChange={e=>reset(e.target.value)} onKeyDown={e=>{
            if(e.key==='Enter' && !e.nativeEvent.isComposing){e.preventDefault();if(!busy)void load(address);}
          }} onPaste={e=>{
            const pasted = e.clipboardData.getData('text/plain').trim();
            if(!pasted || !signedIn)return;
            try {publicLink(pasted);} catch {return;}
            e.preventDefault();void load(pasted);
          }}/>
        <button type="button" className="pf-web-primary" disabled={!signedIn || !!busy || !address.trim()} onClick={()=>load(address)}>
          {page?'重新读取':'读取网页'}
        </button>
      </div>
      {links.length>1 && <div className="pf-web-links">{links.map((url,i)=>
        <button key={url} type="button" title={url} aria-pressed={address===url} onClick={()=>{reset(url);void load(url);}}>
          {i+1} · {new URL(url).hostname}
        </button>)}</div>}
      {!signedIn ? <p>请先登录再读取网页。{session.login && !document.querySelector('dialog[open]:not(.pf-web)') &&
        <button type="button" onClick={()=>{close();session.login();}}>登录账户</button>}</p>:
        !page && !busy && <p>粘贴公开 HTTPS 链接即可读取。请勿填写私密或带密钥的链接。需要登录或动态加载的页面，请改用截图或复制正文。</p>}
      {page && <>
        <div className="pf-web-title"><strong>{page.title}</strong><span>{new URL(page.url).hostname}</span></div>
        {!imageOnly && (page.text ? <>
          <div className="pf-web-meta"><label htmlFor={fieldId+'-text'}>网页正文</label>
            <span>{selection.trim()?'已选 '+selected.length+' 字符':body.length+' 字符'}{page.truncated?' · 已截取前段':''}</span></div>
          <textarea ref={editor} id={fieldId+'-text'} rows={8} spellCheck={false} value={body}
            onChange={e=>{setBody(e.target.value);setSelection('');}}
            onSelect={e=>setSelection(e.target.value.slice(e.target.selectionStart,e.target.selectionEnd))}/>
          <div className="pf-web-meta"><span>可直接编辑，或选中片段插入</span>
            <label><input type="checkbox" checked={!raw} onChange={e=>setRaw(!e.target.checked)}/>标注来源</label></div>
          {over && <p className="pf-web-alert">{insert.room>0 ? <>还可放入 {insert.room} 字符，请选择片段。
            <button type="button" onClick={()=>{setBody(excerpt(selected,insert.room));setSelection('');}}>截取前 {insert.room} 字符</button></>:
            '输入框剩余空间不足，请缩短原文或取消标注来源。'}</p>}
        </> : <p>此页没有可用正文。</p>)}
        {!!onImage && (page.images.length ? <>
          <label>网页图片 · {page.images.length}</label>
          <div className="pf-web-pictures">{page.images.map((img,i)=>
            <button type="button" key={img.url} disabled={!!busy} aria-pressed={current===i} title={img.alt || '预览图片 '+(i+1)}
              onClick={()=>load(img.url,i)}>
              {pictures[i]?<img src={pictures[i]} alt=""/>:<ImagePlus size={16}/>}
              <span>{img.alt || '图片 '+(i+1)}</span>{chosen.includes(i)&&<Check size={14}/>}
            </button>)}</div>
          {pictures[current] && <div className="pf-web-photo">
            <img src={pictures[current]} alt={page.images[current].alt || '所选网页图片'}/>
            <button type="button" disabled={!!busy || disabled || imageDisabled || chosen.includes(current)} onClick={addImage}>
              {chosen.includes(current)?'已添加':imageDisabled?'暂不可添加':'添加为参考图'}</button>
          </div>}
        </> : <p>未找到可用的网页图片。</p>)}
      </>}
    </section>
    {(busy || error) && <div className="pf-web-status" role={error?'alert':'status'}>
      {busy && <LoaderCircle className="animate-spin" size={16}/>}{error || busy}
    </div>}
    <footer>
      <span>{page ? '只添加你选用的内容，请核对后再发送。':'仅读取指定网页，不执行网页脚本。'}</span>
      <button type="button" onClick={close}>{chosen.length?'完成':'关闭'}</button>
      {!imageOnly && <button type="button" className="pf-web-primary" disabled={!canUse}
        onClick={()=>{if(canUse){onChange(insert.next);close();}}}>{selection.trim()?'插入选段':'插入正文'}</button>}
    </footer>
    </div>
  </dialog>, document.body);
}

export default function WebReference({value='',compact,authHeaders, ...props}) {
  const session = useContext(PromptAssistSession);
  const [open,setOpen] = useState(false);
  const links = useMemo(()=>referenceLinks(value),[value]);
  const label=links.length?'读取网页':'联网搜索';
  return <>
    <button type="button" className={'pf-web-trigger'+(links.length?' pf-web-link':'')} disabled={props.disabled}
      aria-label={label} title="联网搜索或读取指定网页" aria-haspopup="dialog"
      onClick={e=>{e.preventDefault();e.stopPropagation();setOpen(true);}}>
      <Globe2 size={15}/>{!compact && <span>{label}</span>}
    </button>
    {open && <Reader {...props} links={links} value={value} session={session} headers={authHeaders||session.authHeaders}
      close={()=>setOpen(false)}/>}
  </>;
}
