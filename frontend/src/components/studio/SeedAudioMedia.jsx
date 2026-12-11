import { useEffect, useRef, useState } from 'react';
import { Clapperboard, FileText, Image, Link as LinkIcon, Music2, Plus, X } from 'lucide-react';
import { SEED_AUDIO_FILES, seedAudioAccess, seedAudioConnectionScope, seedAudioUrl, uploadSeedAudioReference } from '../../lib/seedAudio.js';

const names={video:'视频',audio:'音频',image:'图片',subtitle:'译文 SRT'};
const icons={video:Clapperboard,audio:Music2,image:Image,subtitle:FileText};
export default function SeedAudioMedia(props) {
  return <MediaEditor key={JSON.stringify([props.connection.identity,seedAudioConnectionScope(props.connection)])} {...props}/>;
}
function MediaEditor({kinds,references,onChange,connection,onBusyChange,disabled=false,connected=[],voiceCount=0}) {
  const configure=connection.mode==='own_key' && !seedAudioAccess(connection,null).ready;
  const [linkKind,setLinkKind]=useState(kinds[0]);
  const [url,setUrl]=useState(''),[addingUrl,setAddingUrl]=useState(false),[message,setMessage]=useState(''),[uploading,setUploading]=useState('');
  const inputs=useRef({}), upload=useRef(null), latest=useRef(references), external=useRef({connected,voiceCount});
  latest.current=references;
  external.current={connected,voiceCount};
  useEffect(()=>()=>{upload.current?.abort();},[]);
  const mixed=kinds.length>1;
  const limits={audio:mixed?6:1,video:1,image:1,subtitle:1};
  function count(kind,items=latest.current) {
    return [...external.current.connected,...items].filter(item=>item.kind===kind).length+
      (kind==='audio'?external.current.voiceCount:0);
  }
  function blockedReason(kind,amount=1) {
    if (kind==='image' && (count('audio')||count('video')) ||
        ['audio','video'].includes(kind) && count('image')) return '参考图片须单独使用，请先移除其他类型素材。';
    if (count(kind)+amount>limits[kind]) return '最多可添加 '+limits[kind]+' '+(kind==='image'?'张':'份')+names[kind]+'。';
    return '';
  }
  function validate(kind,amount=1) {
    const reason=blockedReason(kind,amount);
    if (reason) throw new Error(reason);
  }
  function add(item) {
    validate(item.kind);
    const next=[...latest.current,item];
    latest.current=next;onChange(next);
  }
  async function selectFiles(kind,files) {
    if (!files.length || upload.current) return;
    const controller=new AbortController();upload.current=controller;onBusyChange?.(true);setMessage('');
    try {
      validate(kind,files.length);
      for (const file of files) {
        if (controller.signal.aborted) break;
        setUploading(file.name);
        const ref=await uploadSeedAudioReference(file,{...connection,kind,signal:controller.signal});
        if (!controller.signal.aborted) add(ref);
      }
    } catch(error){if(!controller.signal.aborted)setMessage(error.message);}
    finally{if(upload.current===controller){upload.current=null;if(!controller.signal.aborted)setUploading('');onBusyChange?.(false);}}
  }
  function addUrl() {
    try {
      if(!seedAudioUrl(url.trim())) throw new Error('请输入可公开访问的 HTTPS 素材链接。');
      const address=new URL(url.trim());let name=address.pathname.split('/').filter(Boolean).pop()||address.hostname;
      try{name=decodeURIComponent(name);}catch{/* Use the original filename. */}
      add({kind:linkKind,url:address.href,name});setMessage('');setUrl('');setAddingUrl(false);
    } catch(error){setMessage(error.message);}
  }
  const hasRoom=kinds.some(kind=>!blockedReason(kind));
  return <section className="seed-media">
    <div className="seed-section-heading"><strong>{mixed?'参考素材':names[kinds[0]]+'素材'}</strong>
      <button type="button" className="studio-secondary" disabled={disabled||Boolean(uploading)||!hasRoom}
        aria-expanded={addingUrl} onClick={()=>{if(blockedReason(linkKind))setLinkKind(kinds.find(kind=>!blockedReason(kind)));setAddingUrl(!addingUrl);}}><LinkIcon size={15}/>使用链接</button></div>
    {mixed&&<p className="seed-note">可组合最多 6 条参考音频和 1 段参考视频，也可单独使用 1 张参考图片。音色占用音频名额。</p>}
    <div className={'seed-asset-actions'+(mixed?' seed-asset-actions-mixed':'')}>
      {kinds.map(kind=>{
        const Icon=icons[kind], reason=blockedReason(kind);
        const byteLimit=connection.config?.upload_limits?.[kind];
        return <div key={kind}>
          <button type="button" className="seed-asset-action" aria-label={'上传'+names[kind]}
            disabled={disabled||Boolean(uploading)||connection.needsLogin||configure||Boolean(reason)}
            title={reason||(SEED_AUDIO_FILES[kind]+(byteLimit?' · 单份最多 '+byteLimit/1024/1024+' MB':''))} onClick={()=>inputs.current[kind]?.click()}>
            <Icon size={19} aria-hidden="true"/><span>{names[kind]} <small>{count(kind)}/{limits[kind]}</small></span><Plus size={13} aria-hidden="true"/>
          </button>
          <input hidden type="file" ref={element=>{inputs.current[kind]=element;}} accept={SEED_AUDIO_FILES[kind]}
            multiple={kind==='audio'&&mixed} onChange={event=>{const selected=Array.from(event.target.files||[]);event.target.value='';void selectFiles(kind,selected);}}/>
        </div>;
      })}
    </div>
    {references.map((item,index)=>{
      const Icon=icons[item.kind];
      const audioNumber=mixed&&item.kind==='audio'?1+[...connected,...references.slice(0,index)].filter(ref=>ref.kind==='audio').length:0;
      return <div className="seed-ref" key={item.url+index}>
        <span>{Icon&&<Icon size={15} aria-hidden="true"/>}{audioNumber?'@音频'+audioNumber+' · ':''}{item.name || item.url}{item.duration_ms>0?' · '+Number((item.duration_ms/1000).toFixed(3))+' 秒':''}</span>
        <button type="button" aria-label={'移除'+(item.name||names[item.kind])} disabled={disabled||Boolean(uploading)}
          onClick={()=>{setMessage('');onChange(references.filter((_,i)=>i!==index));}}><X size={16}/></button>
      </div>;
    })}
    {addingUrl&&<div className="seed-inline seed-asset-link">
      {mixed&&<label>链接类型<select value={linkKind} onChange={event=>setLinkKind(event.target.value)}>
        {kinds.map(kind=><option key={kind} value={kind} disabled={Boolean(blockedReason(kind))}>{names[kind]}</option>)}
      </select></label>}
      <label>{names[linkKind]}链接<input type="url" value={url} placeholder="https://…" onChange={event=>setUrl(event.target.value)}/></label>
      <button className="studio-secondary" type="button" disabled={!hasRoom||!url.trim()||Boolean(uploading)} onClick={addUrl}>添加</button></div>}
    {connection.needsLogin&&<p className="seed-note">登录后可上传文件。使用公网 HTTPS 素材链接即可提前查看预估积分。</p>}
    {configure&&<p className="seed-note">应用音频服务配置后即可上传文件。</p>}
    {mixed&&connection.config?.upload_limits?.video&&<p className="seed-note">视频单份最多上传 {connection.config.upload_limits.video/1024/1024} MB。较大的素材可使用公网链接。</p>}
    {!mixed&&connection.config?.upload_limits?.[kinds[0]]&&<p className="seed-note">{SEED_AUDIO_FILES[kinds[0]].toUpperCase()} · 单份最多 {connection.config.upload_limits[kinds[0]]/1024/1024} MB</p>}
    {uploading&&<p role="status" className="seed-note">正在上传 {uploading}…</p>}{message&&<p role="alert" className="seed-error">{message}</p>}</section>;
}
