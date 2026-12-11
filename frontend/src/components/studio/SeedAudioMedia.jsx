import { useEffect, useRef, useState } from 'react';
import { Link as LinkIcon, Upload, X } from 'lucide-react';
import { SEED_AUDIO_FILES, seedAudioAccess, seedAudioConnectionScope, seedAudioUrl, uploadSeedAudioReference } from '../../lib/seedAudio.js';

const names={video:'视频',audio:'音频',image:'图片',subtitle:'译文 SRT'};
export default function SeedAudioMedia(props) {
  return <MediaEditor key={JSON.stringify([props.connection.identity,seedAudioConnectionScope(props.connection)])} {...props}/>;
}
function MediaEditor({kinds,references,onChange,connection,onBusyChange,disabled=false,preferredKind,onKindChange}) {
  const configure=connection.mode==='own_key' && !seedAudioAccess(connection,null).ready;
  const [selected,setSelected]=useState(kinds[0]);
  const kind=kinds.includes(preferredKind)?preferredKind:kinds.includes(selected)?selected:kinds[0];
  const [url,setUrl]=useState(''),[addingUrl,setAddingUrl]=useState(false),[message,setMessage]=useState(''),[uploading,setUploading]=useState('');
  const input=useRef(null), upload=useRef(null), latest=useRef(references);
  latest.current=references;
  useEffect(()=>()=>{upload.current?.abort();},[]);
  function validate(newItems) {
    const next=[...latest.current,...newItems];
    if (['video','image','subtitle'].some(type=>next.filter(item=>item.kind===type).length>1) || next.filter(item=>item.kind==='audio').length>6) throw new Error('此类素材已达数量上限，请先移除再添加。');
    if (next.some(item=>item.kind==='image') && next.some(item=>['audio','video'].includes(item.kind))) throw new Error('参考图片应单独使用。');
    return next;
  }
  function add(newItems) {
    const next=validate(newItems);
    latest.current=next;onChange(next);
  }
  async function selectFile(file) {
    if (!file || upload.current) return;
    const controller=new AbortController();upload.current=controller;onBusyChange?.(true);setMessage('');setUploading(file.name);
    try {
      validate([{kind}]);
      const ref=await uploadSeedAudioReference(file,{...connection,kind,signal:controller.signal});
      if (!controller.signal.aborted) add([ref]);
    } catch(error){if(!controller.signal.aborted)setMessage(error.message);}
    finally{if(upload.current===controller){upload.current=null;if(!controller.signal.aborted)setUploading('');onBusyChange?.(false);}}
  }
  function addUrl() {
    try {
      if(!seedAudioUrl(url.trim())) throw new Error('请输入可公开访问的 HTTPS 素材链接。');
      const address=new URL(url.trim());let name=address.pathname.split('/').filter(Boolean).pop()||address.hostname;
      try{name=decodeURIComponent(name);}catch{/* Use the original filename. */}
      add([{kind,url:address.href,name}]);setMessage('');setUrl('');setAddingUrl(false);
    } catch(error){setMessage(error.message);}
  }
  return <section className="seed-media"><div className="seed-section-heading"><strong>{kinds.length===1?names[kind]+'素材':'参考素材'}</strong>{kinds.length>1&&<select aria-label="素材类型" value={kind} onChange={e=>{setSelected(e.target.value);onKindChange?.(e.target.value);setMessage('');}}>{kinds.map(item=><option key={item} value={item}>{names[item]}</option>)}</select>}</div>
    {references.map((item,index)=><div className="seed-ref" key={item.url+index}><span>{names[item.kind]} · {item.name || item.url}{item.duration_ms>0?' · '+Number((item.duration_ms/1000).toFixed(3))+' 秒':''}</span><button type="button" aria-label={'移除'+(item.name||names[item.kind])} disabled={disabled||Boolean(uploading)} onClick={()=>onChange(references.filter((_,i)=>i!==index))}><X size={16}/></button></div>)}
    <div className="seed-upload"><button type="button" className="studio-secondary" disabled={disabled||Boolean(uploading)||connection.needsLogin||configure} onClick={()=>input.current?.click()}><Upload size={16}/>上传{names[kind]}</button>
    <button type="button" className="studio-secondary" disabled={disabled||Boolean(uploading)} aria-expanded={addingUrl} onClick={()=>setAddingUrl(!addingUrl)}><LinkIcon size={15}/>使用链接</button>
    <input ref={input} hidden type="file" accept={SEED_AUDIO_FILES[kind]} onChange={e=>{selectFile(e.target.files?.[0]);e.target.value='';}}/></div>
    {addingUrl&&<div className="seed-inline"><label>{names[kind]}链接<input type="url" value={url} placeholder="https://…" onChange={e=>setUrl(e.target.value)}/></label><button className="studio-secondary" type="button" onClick={addUrl}>添加</button></div>}
    {connection.needsLogin&&<p className="seed-note">登录后可上传文件。使用公网 HTTPS 素材链接即可提前查看预估积分。</p>}
    {configure&&<p className="seed-note">应用音频服务配置后即可上传文件。</p>}
    {connection.config?.upload_limits?.[kind]&&<p className="seed-note">{SEED_AUDIO_FILES[kind].split(',').map(ext=>ext.slice(1).toUpperCase()).join(' / ')}，单份最多 {connection.config.upload_limits[kind]/1024/1024} MB。</p>}
    {uploading&&<p role="status" className="seed-note">正在上传 {uploading}…</p>}{message&&<p role="alert" className="seed-error">{message}</p>}</section>;
}
