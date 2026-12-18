import { acceptPauseResponse, usePlatformStatus } from "../../lib/modelBadges";
import { userCredits } from "../../lib/credits";
import { patchProfile } from '../../lib/serviceProfiles';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AudioLines, Download, ExternalLink, Headphones, RefreshCw } from 'lucide-react';
import { saveBrowserFile } from '../../lib/browserSave.js';
import { DEFAULT_AUDIO_MODEL,getAudioModel } from '../../lib/audioModels.js';
import { recordModelUse } from "../../lib/modelChoices";
import { buildSeedAudioRequest, defaultSeedAudio, loadSeedAudioConnection, seedAudioAccess, seedAudioApi, seedAudioConnectionScope, seedAudioOutputs, seedAudioPendingIds } from '../../lib/seedAudio.js';
import { useSeedAudioQuote } from '../../lib/useSeedAudioQuote.js';
import { startVisibleTaskPolling } from '../../lib/taskPolling.js';
import SeedAudioConnection from './SeedAudioConnection.jsx';
import SeedAudioForm from './SeedAudioForm.jsx';
import { canvasOwnsTask } from '../../lib/localCenter.js';
import { audioTaskLabel as label } from '../../lib/mediaCenter.js';
import { useMediaTasks } from './useMediaTasks.js';

const states={submitting:'正在提交',submitted:'已受理',processing:'正在制作',pending:'排队中',completed:'已完成',failed:'失败',submission_unknown:'待确认',unknown:'待确认',not_submitted:'未受理'};
const terminal=job=>['completed','failed','not_submitted'].includes(job?.status);
const merge=(list,job)=>[job,...list.filter(item=>item.request_id!==job.request_id)].sort((a,b)=>String(b.created_at||'').localeCompare(String(a.created_at||''))).slice(0,50);

function quoteHelp(values,refs) {
  if (values.mode==='text') return '填写声音脚本后，按文稿和语速预估积分。';
  if (values.mode==='separate') return refs.length?'核对分轨设置后即可估算积分。':'添加待分离的音频后，按素材时长和预计轨数估算积分。';
  if (values.mode==='dubbing') return refs.length?'核对翻配设置后即可估算积分。':'添加原视频后，按视频时长估算翻配积分。';
  if (refs.length || values.voices?.length) return '填写配声说明并核对素材后即可估算积分。';
  return '添加参考视频、音频或图片后估算积分。使用音色时，请同时填写配声说明。';
}

function seedQuoteLabel(quote) {
  const seconds=Number((quote.estimated_duration_ms/1000).toFixed(3));
  if (quote.estimate_source==='stems') return '预计 '+quote.estimated_tracks+' 条音轨，合计 '+seconds+' 秒';
  return (quote.estimate_source==='text'?'按文稿预估 ':'预计计费时长 ')+seconds+' 秒';
}

export default function SeedAudioWorkspace(props) {
  return <OwnerWorkspace key={props.identity} {...props}/>;
}
function OwnerWorkspace(props) {
  const {identity,authHeaders,onConnectionChange}=props;
  const [connection,setConnection]=useState(()=>loadSeedAudioConnection(identity));
  const [connectionOpen,setConnectionOpen]=useState(false);
  const drafts=useRef(new Map()),initialId=useRef('');
  useEffect(()=>{
    const sync=event=>{if(event.detail?.identity===identity)setConnection(loadSeedAudioConnection(identity));};
    window.addEventListener('posterflow:seed-audio-connection',sync);
    return ()=>window.removeEventListener('posterflow:seed-audio-connection',sync);
  },[identity]);
  const options=useMemo(()=>({...connection,authHeaders,identity}),[connection,authHeaders,identity]);
  useEffect(()=>{onConnectionChange?.(options);},[options,onConnectionChange]);
  const scope=seedAudioConnectionScope(connection);
  return <AudioSession key={scope} {...props} options={options} onConnection={setConnection} connectionOpen={connectionOpen} setConnectionOpen={setConnectionOpen} drafts={drafts} scope={scope} initialId={initialId}/>;
}
function AudioSession({active=true,identity,options,onConnection,session,onLogin,onAccountRefresh,onTaskActivity,initialDraft,connectionOpen,setConnectionOpen,drafts,scope,initialId}) {
  const [config,setConfig]=useState(null),[readConfig,setReadConfig]=useState(0);
  const saved=drafts.current.get(scope);
  const [values,setValues]=useState(()=>saved?.values||defaultSeedAudio('reference',getAudioModel(options.model)?.available ? options.model : DEFAULT_AUDIO_MODEL)),[refs,setRefs]=useState(()=>saved?.refs||[]),[busy,setBusy]=useState(false),[mediaCount,setMediaCount]=useState(0);
  const mediaBusy=mediaCount>0;
  const setMediaBusy=useCallback(started=>setMediaCount(n=>Math.max(0,n+(started?1:-1))),[]);
  const [jobs,setJobs]=useState([]),[selected,setSelected]=useState(''),[results,setResults]=useState({}),[refreshing,setRefreshing]=useState(false);
  const [notice,setNotice]=useState(''),[listError,setListError]=useState(''),[configError,setConfigError]=useState('');
  const savedForms=useRef(saved?.forms||{}),alive=useRef(true), submitting=useRef(null),requests=useRef(new Map()),nonce=useRef(0);
  useEffect(()=>{drafts.current.set(scope,{values,refs,forms:savedForms.current});},[drafts,scope,values,refs]);
  const current=useRef(null);current.current={options,session,active,selected,jobs,results,onAccountRefresh};
  const access=seedAudioAccess(options,session),canRead=access.ready;
  useEffect(()=>{alive.current=true;const inflight=requests.current;return ()=>{alive.current=false;submitting.current?.abort();for(const entry of inflight.values())entry.abort();};},[]);
  useEffect(()=>{
    const controller=new AbortController();
    seedAudioApi('/config',{signal:controller.signal}).then(data=>{if(!controller.signal.aborted){setConfig(data);setConfigError('');}})
      .catch(err=>{if(!controller.signal.aborted)setConfigError(err.message);});
    return ()=>controller.abort();
  },[readConfig]);
  useEffect(()=>{
    if(!initialDraft?.id||initialId.current===initialDraft.id||(initialDraft.identity && initialDraft.identity!==identity))return;
    initialId.current=initialDraft.id;
    const id=initialDraft.model??DEFAULT_AUDIO_MODEL,model=getAudioModel(id);
    const mode=model?.modes.includes(initialDraft.mode)?initialDraft.mode:model?.defaultMode||'reference';
    setValues({...defaultSeedAudio(mode,id),prompt:String(initialDraft.prompt||'')});setRefs(initialDraft.references||[]);setNotice('');
  },[initialDraft,identity,initialId]);
  function selectMode(mode,model=values.model??DEFAULT_AUDIO_MODEL) {
    if (options.mode==='own_key' && options.key) patchProfile(identity,'audio',{model});
    const previous=JSON.stringify([values.model??DEFAULT_AUDIO_MODEL,values.mode]);
    const next=JSON.stringify([model,mode]);
    savedForms.current[previous]={values,refs};
    setValues(savedForms.current[next]?.values||defaultSeedAudio(mode,model));setRefs(savedForms.current[next]?.refs||[]);setNotice('');
  }
  const refreshList=useCallback(async signal=>{
    if(!seedAudioAccess(current.current.options,current.current.session).ready)return;
    const arrival=++nonce.current;
    try{
      const data=await seedAudioApi('/tasks',{...current.current.options,signal});
      if(!alive.current||signal?.aborted||arrival!==nonce.current)return;
      const records=(data.jobs||[]).filter(item=>!item.billing_mode||item.billing_mode===current.current.options.mode);
      setJobs(old=>records.reduce((all,item)=>{
        const existing=all.find(x=>x.request_id===item.request_id);
        return existing && terminal(existing) && !terminal(item)?all:merge(all,item);
      },old));
      setListError('');setSelected(old=>old||records[0]?.request_id||'');
    }catch(err){if(alive.current&&!signal?.aborted)setListError(err.message);}
  },[]);
  useEffect(()=>{
    if(!canRead||!active)return;
    const controller=new AbortController();refreshList(controller.signal);return ()=>controller.abort();
  },[active,canRead,refreshList]);
  const query=useCallback(async(id,manual=false)=>{
    if(!id||requests.current.has(id))return;
    const controller=new AbortController();requests.current.set(id,controller);
    if(manual)setRefreshing(true);
    try{
      const state=current.current;
      const data=await seedAudioApi('/tasks/'+encodeURIComponent(id),{...state.options,signal:controller.signal});
      if(!alive.current||controller.signal.aborted)return;
      if(data.job){
        const previous=state.jobs.find(x=>x.request_id===id);
        setJobs(old=>merge(old,{...data.job,progress:data.progress}));
        if(data.result)setResults(old=>({...old,[id]:data.result}));
        if(data.warning && (manual||state.selected===id))setNotice(data.warning);
        if(terminal(data.job)&&!terminal(previous))current.current.onAccountRefresh?.();
      }
      if(manual&&!data.warning)setNotice('');
    }catch(err){
      if(alive.current&&!controller.signal.aborted){
        setJobs(old=>old.map(item=>item.request_id===id&&!terminal(item)?{...item,query_failed:true}:item));
        if(manual)setNotice(err.message);
        return '音频任务查询未完成，请核对服务设置后重试。';
      }
    }
    finally{requests.current.delete(id);if(manual&&alive.current)setRefreshing(false);}
  },[]);
  const { rememberDraft, outputRef, editorRef } = useMediaTasks({
    type: "audio", active, scope, mode: options.mode, jobs, references: refs,
    ready: canRead, busy: busy || mediaBusy,
    select: id => { setSelected(id); setNotice(""); }, query: id => query(id, true),
    restore: draft => { setValues(draft); setNotice("已恢复音频参数，请核对后生成。"); },
  });
  const hasPending=seedAudioPendingIds(jobs).length>0;
  useEffect(()=>{
    // Keep the existing poller alive when switching workspaces. Hidden tabs still pause.
    if(!canRead||!hasPending)return;
    let cursor=0;
    return startVisibleTaskPolling(async()=>{
      const pending=seedAudioPendingIds(current.current.jobs).filter(id=>!requests.current.has(id)&&!canvasOwnsTask(identity,id));
      if(!pending.length)return false;
      await query(pending[cursor++%pending.length]);
      return true;
    });
  },[canRead,identity,hasPending,query]);
  const selectedCompleted=jobs.some(job=>job.request_id===selected&&job.status==='completed');
  useEffect(()=>{
    if(!canRead||!active||!selectedCompleted)return;
    let attempted=false;
    const load=()=>{
      if(attempted||document.visibilityState!=='visible'||current.current.results[selected]||requests.current.has(selected))return;
      attempted=true;void query(selected);
    };
    load();
    document.addEventListener('visibilitychange',load);
    return ()=>document.removeEventListener('visibilitychange',load);
  },[canRead,active,query,selected,selectedCompleted]);
  const activeJobs=jobs.filter(job=>!terminal(job)).length;
  useEffect(()=>{onTaskActivity?.(activeJobs);},[activeJobs,onTaskActivity]);
  const platform=options.mode==='platform';
  const paused = usePlatformStatus(values.model, options.mode) === "paused";
  const pricing=useSeedAudioQuote(values,refs,config,{enabled:active && platform});
  const {quote}=pricing;
  let request,validation='';
  try{request=buildSeedAudioRequest(values,pricing.references);}catch(err){validation=err.message;}
  async function submit() {
    if(paused||submitting.current||mediaBusy)return;
    if(access.needsLogin){onLogin?.();return;}
    if(validation){setNotice(validation);return;}
    if(access.needsKey||access.needsEndpoint){setNotice('请先应用音频自定义服务配置。');return;}
    if(options.mode==='platform'&&(!config?.platform_configured||quote?.reserved_credits==null)){setNotice('平台服务或报价尚未就绪，请刷新音频配置。');return;}
    const controller=new AbortController();submitting.current=controller;setBusy(true);setNotice('');
    const requestId=crypto.randomUUID();
    rememberDraft(requestId, values);
    const placeholder={request_id:requestId,model:request.parameters.model,task_type:request.parameters.task_type,billing_mode:options.mode,status:'submitting',created_at:new Date().toISOString()};
    setJobs(old=>merge(old,placeholder));setSelected(requestId);
    try{
      const body={request_id:requestId,...request,...(platform?{expected_reserved_credits:quote.reserved_credits}:{})};
      recordModelUse(identity, options.mode, request.parameters.model);
      const data=await seedAudioApi('/generations',{...options,signal:controller.signal,body});
      if(!alive.current||controller.signal.aborted)return;
      if(!data.job)throw new Error('尚未取得任务回执。');
      setJobs(old=>merge(old,data.job));if(data.result)setResults(old=>({...old,[requestId]:data.result}));
      if(options.mode==='platform')onAccountRefresh?.();
    }catch(err){
      if(!alive.current||controller.signal.aborted)return;
      acceptPauseResponse(values.model, options.mode, err);
      if (err.code==='SEED_AUDIO_QUOTE_CHANGED') pricing.refresh();
      const unknown=err.submission_unknown??(!err.status||err.status>=500);
      setJobs(old=>{const existing=old.find(x=>x.request_id===requestId);return existing?.status!=='submitting'?old:merge(old,{...placeholder,status:unknown?'submission_unknown':'not_submitted',failure_reason:err.message});});
      setNotice(unknown?'暂未确认提交结果，请使用原任务的“查询”按钮。':err.message);
    }finally{submitting.current=null;if(alive.current)setBusy(false);}
  }
  const job=jobs.find(x=>x.request_id===selected), result=results[selected], outputs=seedAudioOutputs(result);
  async function download(item,index){
    try{
      await saveBrowserFile('SeedAudio-'+(job?.request_id||'output')+'-'+(index+1)+'.'+(item.format==='ogg_opus'?'ogg':item.format||'bin'),async()=>{
        const response=await fetch(item.url,{credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(90000)});
        if(!response.ok)throw new Error('文件暂时无法下载。');
        return response.blob();
      });
    }catch(err){if(alive.current)setNotice(err.message+' 可点“打开文件”从来源地址保存。');}
  }
  const blocked=paused||busy||mediaBusy||Boolean(!access.needsLogin && (validation||!access.ready||options.mode==='platform'&&(!config?.platform_configured||quote?.reserved_credits==null)));
  return <main className="seed-audio studio-page" aria-label="音频创作工作台"><header className="seed-title"><div><h1>音频创作</h1><p>为镜头制作声音、翻译对白，或从混音里提取独立声轨。</p></div></header>
    <div className="seed-layout"><section ref={editorRef} tabIndex={-1} className="seed-console"><SeedAudioForm key={initialDraft?.id||'edit'} values={values} onChange={setValues} onModeChange={selectMode} references={pricing.references} onReferencesChange={setRefs} connection={{...options,config,needsLogin:access.needsLogin}} onBusyChange={setMediaBusy} disabled={busy}/>
      <SeedAudioConnection connection={{...options,model:values.model}} onChange={onConnection} identity={identity} config={config} expanded={connectionOpen} onExpandedChange={setConnectionOpen}/>
      <footer className="seed-submit">{configError&&<p className="seed-error" role="alert">{configError} <button type="button" onClick={()=>setReadConfig(n=>n+1)}>刷新配置</button></p>}
        {platform&&<div aria-live="polite" aria-atomic="true">{quote?<p>{seedQuoteLabel(quote)}，提交时预留 <strong>{quote.reserved_credits} 积分</strong>。{values.mode==='separate'?'完成后按各轨实际时长之和多退少补。':'完成后按实际时长多退少补。'}</p>:
          pricing.pending?<p>{pricing.measuring?'正在读取素材时长…':'正在估算积分…'}</p>:
          pricing.error?<p className="seed-error">{pricing.error} <button type="button" className="studio-secondary" onClick={pricing.refresh}>重新估算</button></p>:
          <p>{quoteHelp(values,refs)}</p>}</div>}
        <button type="button" className="studio-primary" disabled={blocked} onClick={submit}><AudioLines size={18}/>{busy?'正在提交…':access.needsLogin?'登录并创作':values.mode==='dubbing'?'开始视频翻配':values.mode==='separate'?'开始音轨分离':'生成音频'}</button>
        {(validation||mediaBusy)&&<small>{mediaBusy?'正在准备素材…':validation}</small>}</footer></section>
    <aside ref={outputRef} tabIndex={-1} className="seed-monitor"><header><h2><Headphones size={20}/>输出与试听</h2>{canRead&&<button type="button" className="studio-secondary" onClick={()=>refreshList()} aria-label="刷新音频任务"><RefreshCw size={16}/></button>}</header>
      {listError&&<p role="alert" className="seed-error">{listError}</p>}
      {!jobs.length?<div className="seed-empty"><span aria-hidden="true"><AudioLines size={30}/></span><strong>等待第一条音轨</strong><p>提交后在这里试听音频、查看字幕和下载成片。</p></div>:<>
      <label className="seed-job-select">音频任务<select value={selected} onChange={e=>{setSelected(e.target.value);setNotice('');}}>{jobs.map(item=><option key={item.request_id} value={item.request_id}>{label(item)} · {states[item.status]||item.status} · {item.created_at?new Date(item.created_at).toLocaleString():item.request_id.slice(0,8)}</option>)}</select></label>
      {job&&<section className="seed-job"><div className="seed-section-heading"><strong>{label(job)} · {states[job.status]||job.status}</strong><button className="studio-secondary" type="button" disabled={refreshing||!canRead||job.status==='submitting'||job.status==='not_submitted'} onClick={()=>query(selected,true)}>查询</button></div>
        <small className="seed-job-id">任务 {selected}</small>{(job.failure_reason||job.error_code)&&<p className="seed-error">{job.failure_reason||job.error_code}</p>}
        {!terminal(job)&&Number.isFinite(job.progress)&&<progress aria-label="音频生成进度" max={100} value={job.progress}/>}
        {job.billing_status==='awaiting_balance'&&<p className="seed-note">成品已生成，请补足积分后查询原任务。</p>}
        {job.billing_status==='settled'&&job.charged_credits!=null&&<p className="seed-note">实际使用 {userCredits(job.charged_credits)} 积分{result?.duration_ms>0?' · 计费时长 '+Number((result.duration_ms/1000).toFixed(3))+' 秒':''}</p>}
        {outputs.map((item,index)=><article className="seed-track" key={item.url+index}><strong>{item.label}</strong>
          {item.kind==='audio'&&item.format!=='pcm'&&<audio controls preload="none" src={item.url}/>}
          {item.kind==='video'&&<video controls playsInline preload="metadata" src={item.url}/>}
          {item.kind==='audio'&&item.format==='pcm'&&<small>原始 PCM 音频</small>}
          <div><button type="button" className="studio-secondary" onClick={()=>download(item,index)}><Download size={14}/>下载</button><a target="_blank" rel="noreferrer" href={item.url}><ExternalLink size={14}/>打开文件</a></div></article>)}
        {outputs.length>0&&<p className="seed-note">供应商结果链接有效期为 3 天，请及时保存。</p>}
      </section>}</>}
    </aside></div>{notice&&<div role="status" className="seed-feedback"><span>{notice}</span><button type="button" onClick={()=>setNotice('')}>关闭</button></div>}</main>;
}
