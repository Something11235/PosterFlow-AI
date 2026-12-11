import { useCallback, useEffect, useRef, useState } from 'react';
import { AudioLines, Plus, RefreshCw, X } from 'lucide-react';
import { seedAudioAccess, seedAudioApi, seedAudioConnectionScope, seedAudioUrl, uploadSeedAudioReference } from '../../lib/seedAudio.js';
import { videoMediaDuration } from '../../lib/video.js';

const statuses={processing:'处理中',active:'可使用',failed:'处理失败',expired:'已过期'};
export default function SeedAudioVoices(props) {
  const scope=JSON.stringify([props.connection.identity,seedAudioConnectionScope(props.connection)]);
  return <VoiceLibrary key={scope} {...props}/>;
}
function VoiceLibrary({values,onChange,connection,referenceCount=0,hasImage,onBusyChange}) {
  const [open,setOpen]=useState(false),[tab,setTab]=useState('preset'),[preset,setPreset]=useState('');
  const [voices,setVoices]=useState([]),[page,setPage]=useState(1),[more,setMore]=useState(false);
  const [sample,setSample]=useState(null),[sampleUrl,setSampleUrl]=useState(''),[description,setDescription]=useState('');
  const [busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[deleting,setDeleting]=useState('');
  const conn=useRef(connection),operation=useRef(null),read=useRef(null);
  conn.current=connection;
  useEffect(()=>()=>{read.current?.abort();operation.current?.abort();},[]);
  const list=useCallback(async ()=>{
    read.current?.abort();const controller=new AbortController();read.current=controller;
    try{
      const result=await seedAudioApi('/voices?page='+page+'&page_size=10',{...conn.current,signal:controller.signal});
      if(!controller.signal.aborted){setVoices(result.voices||[]);setMore(result.total!=null?page*10<result.total:result.voices?.length===10);}
    }catch(err){if(!controller.signal.aborted)setNotice(err.message);}
  },[page]);
  const canManage=connection.mode==='own_key'?seedAudioAccess(connection,null).ready:!connection.needsLogin;
  useEffect(()=>{
    if(open&&tab==='own'&&canManage)list();
    return ()=>read.current?.abort();
  },[open,tab,list,canManage]);
  const selected=values.voices||[];
  function addVoice(url,name) {
    if(hasImage){setNotice('参考图片须单独使用，请先移除参考图片。');return;}
    if(!seedAudioUrl(url,true)||!(/^(speaker:\/\/|file:\/\/voice-)/.test(url))){setNotice('请输入有效的预置音色 ID。');return;}
    if(selected.some(x=>x.url===url)){setNotice('此音色已加入。');return;}
    if(referenceCount+selected.length>=6){setNotice('音色和参考音频合计最多 6 项。');return;}
    onChange({...values,voices:[...selected,{url,name:name||url}]});setNotice('已加入参考音色。');
  }
  async function manage(action) {
    if(operation.current)return;
    const controller=new AbortController();operation.current=controller;
    setBusy(true);setNotice('');onBusyChange?.(true);
    try{await action({...conn.current,signal:controller.signal});}
    catch(err){if(!controller.signal.aborted)setNotice(err.message);}
    finally{if(operation.current===controller){operation.current=null;if(!controller.signal.aborted)setBusy(false);onBusyChange?.(false);}}
  }
  const register=()=>manage(async options=>{
    let url=sampleUrl.trim();
    if(sample){
      if(!/\.(wav|mp3)$/i.test(sample.name)||sample.size>15*1024*1024)throw new Error('请选择 15 MB 以内的 WAV 或 MP3 样本。');
      const duration=await videoMediaDuration(sample,'audio',options.signal);
      if(duration<2||duration>30)throw new Error('音色样本时长须在 2–30 秒之间。');
      url=(await uploadSeedAudioReference(sample,{...options,kind:'audio'})).url;
    }
    if(!seedAudioUrl(url))throw new Error('请上传样本或填写有效的样本链接。');
    const data=await seedAudioApi('/voices',{...options,body:{url,...description.trim()&&{description:description.trim()}}});
    if(options.signal.aborted)return;
    setSample(null);setSampleUrl('');setDescription('');setNotice('音色已提交，可刷新查看处理状态。');
    if(data.voice)setVoices(previous=>[data.voice,...previous.filter(item=>item.id!==data.voice.id)]);
    await list();
  });
  const refresh=voice=>manage(async options=>{
    const data=await seedAudioApi('/voices/'+encodeURIComponent(voice.id),options);
    if(!options.signal.aborted&&data.voice)setVoices(previous=>previous.map(item=>item.id===voice.id?data.voice:item));
  });
  const remove=voice=>manage(async options=>{
    await seedAudioApi('/voices/'+encodeURIComponent(voice.id),{...options,method:'DELETE'});
    if(options.signal.aborted)return;
    onChange({...values,voices:selected.filter(item=>item.url!==voice.reference)});
    setDeleting('');setNotice('音色已删除。');await list();
  });
  return <section className="seed-voices"><button className="studio-secondary" type="button" aria-expanded={open} onClick={()=>{setOpen(!open);setNotice('');}}><AudioLines size={16}/>音色库{selected.length?' · '+selected.length:''}</button>
    {selected.map((item,i)=><div className="seed-ref" key={item.url}><span>@音频{referenceCount+i+1} · {item.name||item.url}</span><button type="button" aria-label={'移除音色 '+(item.name||item.url)} onClick={()=>onChange({...values,voices:selected.filter((_,index)=>index!==i)})}><X size={15}/></button></div>)}
    {open&&<div className="seed-voice-body"><div className="seed-tabs" role="group" aria-label="选择音色库"><button type="button" aria-pressed={tab==='preset'} onClick={()=>setTab('preset')}>预置音色</button><button type="button" aria-pressed={tab==='own'} onClick={()=>setTab('own')}>自有音色</button></div>
      {tab==='preset'?<div className="seed-fields"><div className="seed-inline"><label>预置音色 ID<input value={preset} placeholder={connection.mode==='own_key'?'speaker://…':'speaker://zh_female_vv_uranus_bigtts'} onChange={e=>setPreset(e.target.value)}/></label>
        <button className="studio-secondary" type="button" disabled={!preset.trim()} onClick={()=>{const id=preset.trim();addVoice(id.startsWith('speaker://')?id:'speaker://'+id,id.replace(/^speaker:\/\//,''));}}><Plus size={15}/>使用</button></div>
        {connection.mode==='own_key'?<small>使用当前服务支持的预置音色 ID。</small>:
          <a className="seed-tone-directory" target="_blank" rel="noreferrer" href="https://docs.volcengine.com/docs/DoubaoVoice/Tonelist-1?lang=zh">查询模型预置音色 ↗</a>}</div>:!canManage?<p className="seed-note">{connection.mode==='own_key'?'请先应用音频服务配置，再管理该服务的音色。':'登录后可管理自有音色。'}</p>:<>
        <div className="seed-section-heading"><strong>我的音色</strong><button type="button" className="studio-secondary" disabled={busy} onClick={list}><RefreshCw size={14}/>刷新</button></div>
        {!voices.length&&<p className="seed-note">处理完成的音色会出现在这里，可用于参考生成。</p>}
        {voices.map(voice=><div className="seed-voice-row" key={voice.id}><span><strong>{voice.description||voice.id}</strong><small>{statuses[voice.status]||voice.status}</small></span>
          <button type="button" className="studio-secondary" disabled={busy||voice.status!=='active'} onClick={()=>addVoice(voice.reference,voice.description||voice.id)}>使用</button>
          {voice.status==='processing'&&<button type="button" disabled={busy} className="studio-secondary" onClick={()=>refresh(voice)}>查看状态</button>}
          {deleting===voice.id?<><button type="button" disabled={busy} onClick={()=>remove(voice)}>确认删除</button><button type="button" onClick={()=>setDeleting('')}>保留</button></>:<button type="button" disabled={busy} onClick={()=>setDeleting(voice.id)}>删除</button>}</div>)}
        {(page>1||more)&&<div className="seed-inline"><button type="button" disabled={page===1} onClick={()=>setPage(page-1)}>上一页</button><span>第 {page} 页</span><button type="button" disabled={!more} onClick={()=>setPage(page+1)}>下一页</button></div>}
        <details className="seed-disclosure"><summary>注册新音色</summary><div className="seed-fields"><p className="seed-note">上传已获授权的声音。样本须为 2–30 秒、15 MB 以内的 WAV 或 MP3，音色自注册起有效 3 天。</p>
        <label>声音样本<input type="file" accept=".wav,.mp3" disabled={busy} onChange={e=>{setSample(e.target.files?.[0]||null);if(e.target.files?.length)setSampleUrl('');e.target.value='';}}/></label>
        {sample?<div className="seed-ref"><span>{sample.name}</span><button type="button" disabled={busy} onClick={()=>setSample(null)}>移除</button></div>:<label>或使用样本链接<input type="url" value={sampleUrl} placeholder="https://…" onChange={e=>setSampleUrl(e.target.value)}/></label>}
        <label>音色说明<input value={description} onChange={e=>setDescription(e.target.value)} placeholder="例如，短片旁白"/></label>
        <button type="button" className="studio-secondary" disabled={busy||(!sample&&!sampleUrl.trim())} onClick={register}>{busy?'正在处理…':'提交音色注册'}</button></div></details>
      </>}
    </div>}{notice&&<p className="seed-note" role="status">{notice}</p>}</section>;
}
