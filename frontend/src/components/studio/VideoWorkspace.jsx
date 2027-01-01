import { acceptPauseResponse, usePlatformStatus } from "../../lib/modelBadges";
import MediaServiceSettings from './MediaServiceSettings';
import { useProfile } from '../useServiceProfile';
import { patchProfile, writeProfile } from '../../lib/serviceProfiles';
import {FLUX3,defaultFlux3,moveFluxFrame} from '../../lib/flux3';
import Flux3Controls,{Flux3Workflow} from './Flux3Controls';
import {MUSE_VIDEO, MUSE_MODES, MUSE_IMAGE_BYTES} from '../../lib/museVideo';
import {KLING45, klingFrames} from '../../lib/kling45';
import {WAN30} from '../../lib/wan30';
import {HAPPYWAN_PRIME, isHappyWan} from '../../lib/happywan';
import { MINIMAX_H3_MAX, isMinimaxH3 } from '../../lib/minimaxH3';
import CommunityPublishButton from "../community/CommunityPublishButton";
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AudioLines, ArrowUpRight, CodeXml, Film, LoaderCircle, Paperclip, Plus, RefreshCw, Settings2, ShieldCheck, Trash2 } from 'lucide-react';
import { setVideoFrameRole, buildVideoParameters, uploadVideoReference, videoApi, videoFile, videoQuote, videoReferenceInput, videoShouldPoll, videoStatus } from '../../lib/video';
import { VIDEO_MODELS } from '../../lib/studioCatalog';
import ModelPicker from '../ModelPicker';
import { recordModelUse } from '../../lib/modelChoices.js';
import { mergeVideoJobs as merge, videoJobTitle, videoSubmissionFailure } from '../../lib/videoJobs';
import { defaultVideoForModel, videoPromptLimit } from '../../lib/video';
import { promptExcerpt, promptMeasure } from '../../lib/promptDelivery.js';
import { reviewPromptCopies } from '../reviewPromptCopies.js';
import { captureDeliveredMedia, isHistoricalMediaQuery, workParameters } from '../../lib/localWorkMedia';
import { SEEDANCE26, SEEDANCE25, isSeedance26, isSeedanceFlash, isSeedanceOmni, defaultSeedance25, seedance25DraftAvailable, seedance25AutoVideo, seedance25EffectiveValues } from '../../lib/seedance25';
import { userCredits } from '../../lib/credits';
import { remapVideoMentions,videoMentionError,videoMentions } from '../../lib/videoMentions';
import VideoPromptEditor from './VideoPromptEditor';
import VideoGenerationControls from './VideoGenerationControls';
import VideoProgress from './VideoProgress';
import { needsVideoResult } from '../../lib/videoProgress.js';
import {startVisibleTaskPolling} from '../../lib/taskPolling.js';
import { OMNI_FLASH, defaultOmniFlash } from '../../lib/omniFlash';
import OmniFlashControls, { OmniTaskControls } from './OmniFlashControls';
import { canvasOwnsTask } from '../../lib/localCenter.js';
import { freshMediaJobs } from '../../lib/mediaCenter.js';
import { useMediaTasks } from './useMediaTasks.js';
import './video.css';

const CodeVideo = React.lazy(() => import('../codeVideo/CodeVideo.jsx'));
const wantsCodeVideo = () => new URLSearchParams(window.location.search).get('videoMode') === 'code';

function Field({label,children,hint}) { return <label className="studio-field"><span>{label}</span>{React.cloneElement(children,{'aria-label':label})}{hint && <small>{hint}</small>}</label>; }
function Check({label,value,onChange}) { return <label className="music-check"><input type="checkbox" checked={value} onChange={e=>onChange(e.target.checked)} />{label}</label>; }

export default function VideoWorkspace({active,videoPricing,identity,authHeaders,session,account,onLogin,onAccountRefresh,values,onChange,onTaskActivity,onConnectionChange,onScoreVideo,remixId,onMediaDraft}) {
  const [codeMode, setCodeMode] = useState(wantsCodeVideo);
  const [visited, setVisited] = useState(wantsCodeVideo);
  const [codeBusy, setCodeBusy] = useState(false);
  const [codeDraft, setCodeDraft] = useState(false);
  const switchMode = useCallback(code => {
    setCodeMode(code);
    if (code) setVisited(true);
    const url = new URL(window.location.href);
    if (code) url.searchParams.set('videoMode', 'code');
    else url.searchParams.delete('videoMode');
    window.history.replaceState(window.history.state, '', url);
  }, []);
  useEffect(() => {
    const restore = () => {
      const code = wantsCodeVideo();
      setCodeMode(code);
      if (code) setVisited(true);
    };
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, []);
  const profile = useProfile(identity, 'video');
  const {mode, key = '', endpoint = '', queryTemplate = ''} = profile;
  const { config } = videoPricing;
  useEffect(() => {
    if (key && mode === 'own_key') patchProfile(identity, 'video', {model:values.model});
  }, [identity, key, mode, values.model]);
  const [rawItems,setItems]=useState([]),[assets,setAssets]=useState([]);
  const paused = usePlatformStatus(values.model, mode) === "paused";
  const muse=values.model===MUSE_VIDEO, kling=values.model===KLING45;
  const items=useMemo(()=>kling?klingFrames(rawItems):rawItems,[rawItems,kling]);
  const previousItems=useRef({scope:'',items:[]});
  const [jobs,setJobs]=useState([]),[selected,setSelected]=useState(''),[results,setResults]=useState({});
  const [message,setMessage]=useState(''),[busy,setBusy]=useState(false),[querying,setQuerying]=useState(false);
  const [url,setUrl]=useState(''),[filename,setFilename]=useState(''),[revision,setRevision]=useState(0);
  const filesRef=useRef(null),pending=useRef(new Map()),uploads=useRef(new Map()),queryRef=useRef(null),lastQueried=useRef(new Map());
  const submissionDetails=useRef(new Map());
  const hasDraft = Boolean(rawItems.length || url || filename || values.prompt || values.link_url || values.continue_request_id || values.draft_request_id);
  useEffect(() => { onMediaDraft?.("video", hasDraft || codeDraft || codeBusy); }, [onMediaDraft, hasDraft, codeDraft, codeBusy]);
  const lastRemix = useRef(null);
  useEffect(() => {
    if (!remixId || remixId === lastRemix.current) return;
    lastRemix.current = remixId;
    switchMode(false);
    for (const upload of uploads.current.values()) {
      upload.controller.abort();
      clearTimeout(upload.timer);
      if (upload.url) URL.revokeObjectURL(upload.url);
    }
    uploads.current.clear();
    previousItems.current = {scope:'',items:[]};
    setItems([]); setFilename(''); setUrl('');
  }, [remixId, switchMode]);
  const scope=`${identity}:${mode}:${key}:${endpoint}:${queryTemplate}`,scopeRef=useRef(scope),jobsRef=useRef(jobs);jobsRef.current=jobs;
  const connection=useMemo(()=>({mode,key,endpoint,queryTemplate,authHeaders}),[mode,key,endpoint,queryTemplate,authHeaders]);
  useEffect(() => {
    onConnectionChange?.({ mode, key, endpoint, queryTemplate, model: values.model });
  }, [mode, key, endpoint, queryTemplate, values.model, onConnectionChange]);
  const options={...connection,model:values.model};
  const newer=isSeedanceOmni(values.model),seedance26=isSeedance26(values.model),flash=isSeedanceFlash(values.model),flux=values.model===FLUX3;
  const final=(values.model===SEEDANCE25 || flux) && values.workflow==='final';
  const omni=values.model===OMNI_FLASH,h3=isMinimaxH3(values.model),h3Max=values.model===MINIMAX_H3_MAX,wan=values.model===WAN30;
  const happy=isHappyWan(values.model), supportsMentions=newer || wan || happy;
  const seedanceAssets=!muse && !kling && !happy && !omni && !h3 && !wan && !flux;
  const customService=mode==='own_key' && (endpoint!=='https://api.apimart.ai/v1/videos/generations' || Boolean(queryTemplate));
  const forms=useRef({});
  const referenceLimit=muse?(values.generation_type==='frame'?1:10):kling?2:happy?70:flux?10:wan?21:omni?11:flash?20:newer?50:15;
  const omniSources=jobs.filter(j=>j.model===OMNI_FLASH && j.status==='completed' && ['settled','not_applicable'].includes(j.billing_status));
  const source=jobs.find(j=>j.request_id===values.draft_request_id);
  const fluxDrafts=jobs.filter(j=>j.model===FLUX3&&j.is_draft&&j.status==='completed'&&['settled','not_applicable'].includes(j.billing_status));
  const drafts=jobs.filter(j=>seedance25DraftAvailable(j));
  const liveScope=scopeRef.current===scope;
  const current=liveScope?jobs.find(j=>j.request_id===selected):null,result=results[selected];
  const canPublishResult = current?.billing_mode === 'platform' && current.status === 'completed' && current.billing_status === 'settled' && current.operation === 'generate';
  const hasPending=jobs.some(videoShouldPoll);
  const activeCount=jobs.filter(j=>j.operation==='generate' && !['completed','failed','not_submitted'].includes(j.status)).length;
  const uploading=items.some(i=>i.state==='uploading');
  const canUse=Boolean(session && account?.email_verified && account.profile?.status==='active');
  const update=patch=>onChange(previous=>({...previous,...patch}));
  const mixedMedia=items.some(i=>['video','audio'].includes(i.kind));
  const hasVideo=items.some(i=>i.kind==='video');
  const autoVideo=seedance25AutoVideo(values,hasVideo),effectiveValues=seedance25EffectiveValues(values,hasVideo);
  const mentionLabels=new Map(videoMentions(items).map(i=>[i.id,supportsMentions?i.token:i.token.slice(1)]));
  const hasFrames=items.some(i=>i.kind==='image' && ['first_frame','last_frame'].includes(i.role));
  const ratioReason=kling && hasFrames?'画幅跟随首帧图片。':final?'正式片画幅继承样片。':autoVideo?'带视频的自动判断使用自适应画幅，兼容参考创作、编辑与延长。':(newer || happy) && ['edit','extend'].includes(values.omni_reference_task_type)?'视频编辑与延长需要自适应画幅。':wan && hasFrames?'Wan 首尾帧画幅跟随上传图片，使用自适应。':h3 && hasFrames?'H3 首尾帧画幅跟随上传图片，使用自适应。':newer && hasFrames && !mixedMedia?'首尾帧画幅跟随上传图片，使用自适应。':'';
  useEffect(()=>{if(ratioReason && !kling && !final && !autoVideo && values.size!=='adaptive')onChange(v=>({...v,size:'adaptive'}));},[ratioReason,kling,final,autoVideo,values.size,onChange]);
  useEffect(()=>{
    const before=previousItems.current;previousItems.current={scope,items};
    if(supportsMentions && before.scope===scope && before.items!==items){const prompt=remapVideoMentions(values.prompt,before.items,items);if(prompt!==values.prompt)onChange(v=>({...v,prompt:remapVideoMentions(v.prompt,before.items,items)}));}
  },[items,scope,supportsMentions,values.prompt,onChange]);
  let quote,validation='';
  const promptLimit = videoPromptLimit(values.model);
  const over = !final && promptMeasure(values.prompt, promptLimit).extra > 0;
  // Estimate only. Submission below always requires a fresh choice on overflow.
  const previewValues = over ? {...effectiveValues, prompt:promptExcerpt(values.prompt, promptLimit)} : effectiveValues;
  const estimate = rates => videoQuote(previewValues, final ? [] : items.filter(i=>i.reference).map(i =>
    happy ? {...i.reference, role:i.kind==='image' ? i.role : undefined} : i.reference), source, {rates});
  try {quote=estimate(config?.video_rates);if(h3 || kling || muse)buildVideoParameters(previewValues);if(!final){videoReferenceInput(items,'unified',values.model,previewValues);if(supportsMentions && !over)validation=videoMentionError(values.prompt,items);}} catch(error) {validation=error.message;}
  useEffect(()=>{onTaskActivity?.(activeCount);},[activeCount,onTaskActivity]);
  useEffect(()=>()=>onTaskActivity?.(0),[onTaskActivity]);

  useEffect(()=>{
    scopeRef.current=scope;setItems([]);setAssets([]);setJobs([]);setSelected('');setResults({});setMessage('');setBusy(false);setQuerying(false);setUrl('');setFilename('');
    lastQueried.current.clear();
    submissionDetails.current.clear();
    const pendingJobs=pending.current,pendingUploads=uploads.current;
    return ()=>{
      for (const c of pendingJobs.values()) c.abort();pendingJobs.clear();queryRef.current?.abort();queryRef.current=null;
      for (const r of pendingUploads.values()) {r.controller.abort();clearTimeout(r.timer);if(r.url)URL.revokeObjectURL(r.url);}pendingUploads.clear();
    };
  },[scope]);
  const canList=Boolean(active && canUse && config?.database_configured && (mode==='platform'?config.platform_configured:key));
  useEffect(()=>{
    if(!canList)return;
    const c=new AbortController();
    Promise.allSettled([videoApi('/tasks',{...connection,signal:c.signal}),videoApi('/assets',{...connection,signal:c.signal})]).then(([j,a])=>{
      if(c.signal.aborted)return;
      if(j.status==='fulfilled'){
        const records=(j.value.jobs||[]).filter(job=>!job.billing_mode||job.billing_mode===mode);
        setJobs(p=>merge(p,freshMediaJobs(p,records)));
        setSelected(p=>p || records[0]?.request_id || '');
      }else setMessage(j.reason.message);
      if(a.status==='fulfilled')setAssets(a.value.assets);else setMessage(a.reason.message);
    });return()=>c.abort();
  },[canList,connection,mode,revision]);

  const refresh=useCallback(async (rid,model)=>{
    if(!rid || queryRef.current)return '已有任务正在查询，请稍后刷新状态。';
    const c=new AbortController();queryRef.current=c;setQuerying(true);lastQueried.current.set(rid,Date.now());
    const job=jobsRef.current.find(item=>item.request_id===rid);
    const checkedDelivery=job?.status==='completed' && ['settled','not_applicable'].includes(job.billing_status);
    try {
      const d=await videoApi('/tasks/'+encodeURIComponent(rid),{...connection,model:job?.model || model,signal:c.signal});
      if(c.signal.aborted)return;
      captureDeliveredMedia(identity,'video',d,submissionDetails.current.get(rid),isHistoricalMediaQuery(job));
      setJobs(p=>merge(p,[d.job]));setResults(p=>({...p,[rid]:{...d,checkedDelivery}}));
      if(d.warning)setMessage(d.warning);
      if(d.job.operation==='asset_review' && d.job.status==='completed')setAssets(p=>[...new Map([...p,...(d.job.asset_results || [])].map(a=>[a.asset_url,a])).values()]);
      if(d.credit_balance!=null)onAccountRefresh();
    }catch(e){
      if(!c.signal.aborted){
        setResults(p=>({...p,[rid]:{...p[rid],checkedDelivery,queryError:e.message}}));
        return '视频任务查询未完成，请核对服务设置后重试。';
      }
    }
    finally{if(queryRef.current===c){queryRef.current=null;setQuerying(false);}}
  },[identity,connection,onAccountRefresh]);
  const { rememberDraft, outputRef, editorRef } = useMediaTasks({
    remixId, type: "video", active, scope, mode, jobs: liveScope ? jobs : [], errors: results, references: rawItems,
    ready: liveScope && canUse && (mode === "platform" || Boolean(key)), busy: busy || uploading,
    select: id => { switchMode(false); setSelected(id); }, query: refresh,
    restore: draft => { onChange(draft); setMessage("已恢复视频参数，请核对后生成。"); },
  });
  useEffect(()=>{
    if(!hasPending)return;
    return startVisibleTaskPolling(async()=>{
      if(queryRef.current)return false;
      const target=jobsRef.current.filter(job=>videoShouldPoll(job) && !canvasOwnsTask(identity,job.request_id) && ((!isHappyWan(job.model) && job.model!==KLING45 && job.model!==MUSE_VIDEO) || Date.now()-(lastQueried.current.get(job.request_id)||0)>=15000)).sort((a,b)=>(lastQueried.current.get(a.request_id)||0)-(lastQueried.current.get(b.request_id)||0))[0];
      if(!target)return false;
      await refresh(target.request_id);
      return true;
    });
  },[identity,hasPending,refresh]);
  useEffect(()=>{
    if(active && !querying && needsVideoResult(current, result))refresh(selected);
  },[active,current,result,querying,selected,refresh]);

  function readyToAdd(){
    if(!canUse){setMessage('请先登录并完成邮箱验证后添加素材。');if(!session)onLogin();return false;}
    if(!config?.references_configured || (mode==='platform'?!config.platform_configured:!key)){setMessage('请先配置视频服务。');return false;}return true;
  }
  async function add(files) {
    if(!readyToAdd())return;
    const started=scope;
    let added=false;
    let imageBytes=muse?items.reduce((sum,i)=>sum+(i.reference?.size || i.size || 0),0):0;
    for(const file of Array.from(files || [])){
      let kind;try{kind=videoFile(file,values.model);}catch(e){setMessage(e.message);continue;}
      if(muse && imageBytes+file.size>MUSE_IMAGE_BYTES){setMessage('Muse Video 图片合计不能超过 11 MB。');continue;}
      imageBytes+=file.size;
      if(uploads.current.size>=referenceLimit){setMessage(muse?'最多添加 '+referenceLimit+' 张图片。':kling?'最多添加首帧和尾帧各一张。':happy?'HappyWan 最多 50 张图片、10 段视频、10 段音频。':flash?'当前型号最多 10 张图片、5 段视频、5 段音频。':flux?'FLUX 最多 10 张关键帧或 1 段 MP4。':wan?'Wan 最多保留 21 份素材。':omni?'Omni 最多 10 张图片和 1 段视频。':newer?'本次最多保留 50 份素材。':'本次最多保留 15 份素材。');break;}
      const id=crypto.randomUUID(),controller=new AbortController(),localUrl=URL.createObjectURL(file);
      added=true;
      const timer=setTimeout(()=>controller.abort(),180000);uploads.current.set(id,{controller,url:localUrl,timer});
      setItems(p=>[...p,{id,name:file.name,size:file.size,kind,url:localUrl,state:'uploading'}]);
      uploadVideoReference(file,options,controller.signal).then(reference=>{
        if(started===scopeRef.current && !controller.signal.aborted && uploads.current.has(id))setItems(p=>p.map(i=>i.id===id?{...i,state:'ready',reference}:i));
      }).catch(e=>{if(started===scopeRef.current && uploads.current.has(id))setItems(p=>p.map(i=>i.id===id?{...i,state:'failed',error:controller.signal.aborted?'素材上传超时，请移除后重试。':e.message}:i));}).finally(()=>clearTimeout(timer));
    }
    return added;
  }
  async function importUrl(source=url,name=filename,imageRole='') {
    if(!readyToAdd())return;
    if(muse && uploads.current.size>=referenceLimit){setMessage('最多添加 '+referenceLimit+' 张图片。');return;}
    if(muse && !/\.(jpe?g|png|webp)$/i.test(name)){setMessage('请输入带 JPG、PNG 或 WebP 扩展名的图片文件名。');return;}
    if(kling && uploads.current.size>=2){setMessage('最多添加首帧和尾帧各一张。');return;}
    const id=crypto.randomUUID(),controller=new AbortController(),started=scope;
    const timer=setTimeout(()=>controller.abort(),180000);uploads.current.set(id,{controller,timer});
    setItems(p=>[...p,{id,name:name || '链接素材',state:'uploading'}]);
    try {
      const data=await videoApi('/references/import-url',{...options,signal:controller.signal,body:{url:source,filename:name}});
      if(started===scopeRef.current && !controller.signal.aborted && uploads.current.has(id)){
        setItems(p=>{const next=p.map(i=>i.id===id?{...i,kind:data.reference.kind,state:'ready',reference:data.reference}:i);return imageRole&&data.reference.kind==='image'?setVideoFrameRole(next,id,imageRole):next;});setUrl('');setFilename('');
      }
    }catch(e){if(started===scopeRef.current && uploads.current.has(id))setItems(p=>p.map(i=>i.id===id?{...i,state:'failed',error:e.message}:i));}
    finally{clearTimeout(timer);}
  }
  function remove(id){const r=uploads.current.get(id);if(r){r.controller.abort();clearTimeout(r.timer);if(r.url)URL.revokeObjectURL(r.url);uploads.current.delete(id);}setItems(p=>p.filter(i=>i.id!==id));}
  function addApprovedAsset(a){setItems(p=>p.some(i=>i.reference?.asset_url===a.asset_url)?p:[...p,{id:crypto.randomUUID(),name:`已审核${{image:'图片',video:'视频',audio:'音频'}[a.kind]}`,kind:a.kind,state:'ready',reference:a}]);}

  async function submit(reference) {
    if (busy || (paused && !reference)) return;
    let submitValues = effectiveValues;
    if (!reference && over) {
      const copies = await reviewPromptCopies([{
        key:"prompt", label:"视频提示词", value:values.prompt, limit:promptLimit,
      }]);
      if (!copies || scopeRef.current !== scope) return;
      submitValues = {...effectiveValues, prompt:copies.prompt};
    }
    if(!canUse){setMessage('请先登录并完成邮箱验证。');if(!session)onLogin();return;}
    let parameters,refs;
    try {
      parameters=reference?{}:buildVideoParameters(submitValues);refs=reference?[{receipt:reference.receipt}]:final?[]:videoReferenceInput(items,'unified',values.model,submitValues);
      if(!reference && !final && supportsMentions){const issue=videoMentionError(parameters.prompt,items);if(issue)throw new Error(issue);}
      if(!reference && !final && !parameters.prompt && !refs.length && !parameters.continue_request_id && !parameters.link_url)throw new Error('文生视频需要提示词，也可以先添加参考素材。');
      if(!reference && activeCount>=3)throw new Error('最多同时处理 3 个视频生成任务。');
    }catch(e){setMessage(e.message);return;}
    if (!reference && mode === 'platform') {
      const rates = videoPricing.currentRates();
      if (rates !== config?.video_rates) {
        setBusy(true);
        try {
          const latest = estimate(await rates);
          if (scopeRef.current !== scope) return;
          if (latest.units !== quote?.units || latest.reservedUnits !== quote?.reservedUnits) {
            setMessage('视频报价已更新，请核对预计积分和预留积分后重新提交。');
            return;
          }
        } catch {
          // The shared configuration hook displays the retry action.
          return;
        } finally {
          if (scopeRef.current === scope) setBusy(false);
        }
      }
    }
    const rid=crypto.randomUUID(),controller=new AbortController(),started=scope;
    if(!reference){
      recordModelUse(identity, mode, values.model);
      rememberDraft(rid,values);
      if(submissionDetails.current.size>=50)submissionDetails.current.delete(submissionDetails.current.keys().next().value);
      submissionDetails.current.set(rid,{model:parameters.model,prompt:parameters.prompt,parameters:workParameters({...parameters,reference_count:refs.length})});
    }
    const placeholder={request_id:rid,billing_mode:mode,operation:reference?'asset_review':'generate',status:'submitting',local_attempt:true,
      model:values.model,resolution:parameters.resolution,is_draft:parameters.draft===true,requested_duration:parameters.duration,
      created_at:new Date().toISOString(),estimated_credits:reference || mode==='own_key' ? '0' : quote?.text || '0'};
    pending.current.set(rid,controller);setJobs(p=>merge(p,[placeholder]));setSelected(rid);setBusy(true);setMessage('');
    try {
      const data=await videoApi(reference?'/assets/reviews':'/generations',{...options,signal:controller.signal,body:{request_id:rid,parameters,references:refs}});
      if(controller.signal.aborted || started!==scopeRef.current)return;
      captureDeliveredMedia(identity,'video',data,submissionDetails.current.get(rid));
      setJobs(p=>merge(p,[data.job]));onAccountRefresh();
    }catch(e){
      if(controller.signal.aborted || started!==scopeRef.current)return;
      if (!reference) acceptPauseResponse(values.model, mode, e);
      const failed=videoSubmissionFailure(placeholder,e),unknown=failed.status==='submission_unknown';
      setJobs(p=>merge(p,[failed]));
      setMessage(`${e.message} 请求编号：${rid}${unknown?'。请保留编号，勿重复提交。':''}`);onAccountRefresh();setRevision(p=>p+1);
    }finally{pending.current.delete(rid);if(started===scopeRef.current)setBusy(false);}
  }

  function applyService(settings) {
    if (settings.mode === "platform") patchProfile(identity, "video", settings);
    else writeProfile(identity, "video", { ...settings, model: values.model });
  }
  const rateNote = <>先预留积分，成功后按实际费用结算，向上取到 0.5 积分，多退少补。{muse?'按输出时长预估，固定 720P，自动生成声音。':kling?'按清晰度与输出秒数计费，原生声音无需另选。':happy?(values.model===HAPPYWAN_PRIME?'Prime 按输出和参考视频各自的秒价计费，图片与参考音频不收费。':'Standard 按输出与参考视频的总时长计费，图片与参考音频不收费。'):flux?'普通生成与视频续写使用不同秒价，只按请求生成秒数预估；草稿转正式片再次按正式价格收费，草稿费用不抵扣。':wan?'只按参考视频时长加生成时长计费；图片、参考音频、文档和网页不增加计费时长，关闭声音也不改变单价。':h3Max?'参考视频按独立秒价计费；前 2 张参考图免费，超过部分按张计费；参考音频免费。':h3?'参考视频时长计费；前 5 张参考图免费，超过部分按张计费；参考音频不另计时长。':omni?'图片、视频和提示词的输入用量均可能影响最终费用。':'参考音频与图片不额外计算时长。'}</>;

  return <div className="studio-page music-workspace video-workspace" hidden={!active}>
    <div className="video-mode-bar">
      <div role="group" aria-label="视频创作方式" className="video-mode-switch">
        <button type="button" onClick={()=>switchMode(false)} aria-pressed={!codeMode}><Film size={17}/>模型视频</button>
        <button type="button" onClick={()=>switchMode(true)} aria-pressed={codeMode}><CodeXml size={18}/>代码视频{codeBusy && <LoaderCircle className="music-spin" size={14}/>}</button>
      </div>
    </div>
    {visited && <div hidden={!codeMode}>
      <React.Suspense fallback={<p role="status">正在打开代码视频…</p>}>
        <CodeVideo key={identity} active={active && codeMode} identity={identity} session={session} authHeaders={authHeaders}
          onLogin={onLogin} onAccountRefresh={onAccountRefresh} onBusy={setCodeBusy} onDraft={setCodeDraft} />
      </React.Suspense>
    </div>}
    <div hidden={codeMode}>
    <div className="studio-page-title"><div><p className="studio-eyebrow">{muse?'VIDEO / MUSE':kling?'VIDEO / KLING':happy?'VIDEO / HAPPYWAN':flux?'VIDEO / FLUX 3':wan?'VIDEO / WAN 3.0':h3Max?'VIDEO / MINIMAX H3 MAX':h3?'VIDEO / MINIMAX H3':omni?'VIDEO / GEMINI OMNI':'VIDEO / SEEDANCE'}</p><h1>用分镜，讲属于自己的故事。</h1><p>{muse?'用文字或最多 10 张图片，创作 4–30 秒有声短片。':kling?'用文字或首尾帧创作 3–45 秒短片，自动生成同步声音。':happy?'用文字、首尾帧或多模态素材生成最长 45 秒的视频，也可编辑或延长已有视频。':flux?'文字、有序关键帧或视频续写，创作 5–20 秒 HD / FHD 短片，也可先做草稿再转正式片。':wan?'从文字、首尾帧、音视频、文档或网页开始，创作 2–30 秒有声或静音视频。':h3Max?'文字、首尾帧或多模态参考，快速创作 5–15 秒、最高 1080P 的有声短片。':h3?'文字、首尾帧或多模态参考，创作 4–15 秒、最高 2K 的有声短片。':omni?'从文字、图片或视频开始，创作约 3–10 秒有声短片，也可编辑或续写已有视频。':newer?'文字、多模态参考、视频编辑与延长，最长 30 秒。':'从文字、首尾帧或多种参考素材开始，创作 4–15 秒短片。'}</p></div>
      <div className="flex flex-wrap items-center justify-end gap-3">
        <CommunityPublishButton draft={{kind:"video"}}>发布已有视频</CommunityPublishButton>
        {active && <MediaServiceSettings key={identity} area="video" identity={identity} session={session}
          profile={profile} config={config} disabled={busy || uploading} onApply={applyService}
          model={VIDEO_MODELS.find(model => model.id === values.model)?.name || values.model}>
          <p className="pf-service-note">{rateNote}</p>
        </MediaServiceSettings>}
      </div>
    </div>
    <div className="music-layout">
      <section ref={editorRef} tabIndex={-1} className="music-editor" aria-label="视频创作设置"><header className="studio-panel-heading"><span><Film size={18} />创作设置</span><small>01 / CREATE</small></header><div className="studio-form-body">
        {mode === "own_key" ? <p className="music-config-note">{key ? "由所选视频服务商计费，不扣网站积分。" : "请先在顶部的视频服务配置中保存 API Key。"}</p> : <div className="music-service-note"><span>网站积分<strong>{account?.credits?.balance!=null?userCredits(account.credits.balance, account?.is_admin):'—'}</strong></span><p>{rateNote}</p>{config && !config.platform_configured && <p>平台视频服务尚未配置。</p>}</div>}
        <section className="video-composer" aria-label="视频创作编辑器">
        <section className="video-model-settings video-composer-card" aria-label="模型与创作方式"><h2 className="video-section-title"><Settings2 size={18} aria-hidden="true" />模型与创作方式</h2><div className="video-model-fields"><Field label="视频模型"><ModelPicker billingMode={mode} value={values.model} onChange={model=>{forms.current[values.model]={...values};const next=forms.current[model] || defaultVideoForModel(model);onChange({...next,prompt:next.prompt || values.prompt || ""});}} options={VIDEO_MODELS.filter(m=>m.available).map(m=>({value:m.id,label:m.name}))}/></Field>
        {(newer || happy) && <>{values.model===SEEDANCE25 && <Field label="制作流程"><select value={values.workflow || 'generate'} onChange={e=>update({workflow:e.target.value,resolution:e.target.value==='final'?'1080p':e.target.value==='draft'?'480p':values.resolution,draft_request_id:''})}><option value="generate">直接生成</option><option value="draft">先生成 480P 样片</option><option value="final">用样片生成 1080P 正式片</option></select></Field>}{final?<Field label="选择已完成样片" hint="样片自创建起 3 天内有效；正式片单独计费，并沿用原参考视频输入时长，样片成片本身不计入输入。"><select value={values.draft_request_id || ''} onChange={e=>update({draft_request_id:e.target.value})}><option value="">请选择本人已完成并结算的样片</option>{drafts.map(d=><option key={d.request_id} value={d.request_id}>{new Date(d.created_at).toLocaleString('zh-CN',{hour12:false})} · {d.requested_duration===-1?'自动时长':d.requested_duration+' 秒'}</option>)}</select></Field>:<Field label="视频创作方式" hint="自动判断由模型根据素材与描述决定。参考创作借用动作、运镜或风格生成新片；视频编辑修改原片的人物、字幕或物体，时长跟随原片。"><select value={values.omni_reference_task_type || 'auto'} onChange={e=>update({omni_reference_task_type:e.target.value,...['edit','extend'].includes(e.target.value)?{size:'adaptive'}:{},...e.target.value==='edit'?{duration:-1}:{}})}><option value="auto">自动判断 · 根据素材与描述</option><option value="reference">参考素材创作 · 借用动作、运镜或风格生成新片</option><option value="edit">视频编辑 · 修改原片的人物、字幕或物体</option><option value="extend">视频延长 · 向前或向后续写</option></select></Field>}</>}
        {muse && <Field label="图片用途"><select value={values.generation_type || 'auto'} onChange={e=>update({generation_type:e.target.value})}>
          {Object.entries(MUSE_MODES).map(([key,label])=><option key={key} value={key}>{label}</option>)}
        </select></Field>}
        {flux && <Flux3Workflow values={values} onChange={update} drafts={fluxDrafts} />}
        {omni && <OmniTaskControls values={values} onChange={update} jobs={omniSources} />}
        </div></section>
        {!final && <>
          <VideoPromptEditor value={values.prompt} onChange={prompt=>update({prompt})} items={items} mentionsEnabled={supportsMentions} maximum={promptLimit}
            onImage={async file=>{if(!await add([file]))throw new Error('请检查当前模型支持的图片格式和素材上限。');}}
            imageDisabled={items.length>=referenceLimit || !canUse || !config?.references_configured || (mode==='platform'?!config.platform_configured:!key)} />
          <section className="video-references video-composer-card" aria-label="视频参考素材">
            <div className="music-reference-heading"><h2 className="video-section-title"><Paperclip size={18} aria-hidden="true" />参考素材 <small>{items.length} / {referenceLimit}</small></h2><button type="button" className="studio-secondary" onClick={()=>readyToAdd() && filesRef.current?.click()}><Plus size={15} />添加素材</button><input ref={filesRef} hidden type="file" multiple={referenceLimit>1} accept={muse||kling?'.jpg,.jpeg,.png,.webp':seedance26||flash||happy?'.png,.jpg,.jpeg,.webp,.bmp,.tif,.tiff,.gif,.heic,.heif,.mp4,.mov,.mp3,.wav':flux?'.png,.jpg,.jpeg,.webp,.mp4':wan?".png,.jpg,.jpeg,.bmp,.webp,.mp4,.mov,.mp3,.wav,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.md,.key,.pages,.numbers":h3?".png,.jpg,.jpeg,.webp,.heic,.heif,.mp4,.mov,.mp3,.wav":omni?".png,.jpg,.jpeg,.webp,.mp4,.mov":".png,.jpg,.jpeg,.webp,.mp4,.mov,.mp3,.wav"} onChange={e=>{add(e.target.files);e.target.value='';}} /></div>
            {!items.length && <button type="button" className="music-reference-empty" onClick={()=>readyToAdd() && filesRef.current?.click()}><Plus size={24} /><span>{muse?(values.generation_type==='frame'?'添加一张首帧图片':'添加参考图片'):kling?'添加首帧图片，可再添加一张尾帧。':flux?'添加关键帧图片，或一段 MP4 视频用于续写。':omni?'添加图片或视频；图片可指定首帧、尾帧或普通参考。':'添加图片、视频或音频；图片上传后可直接指定首帧、尾帧。'}</span></button>}
            <p className="music-reference-note">{muse?<>{values.generation_type==='frame'?'请上传一张图片作为视频首帧。':values.generation_type==='reference'?'所有图片仅作参考，不指定首帧。':'不加图片时按文字生成。有图时首张作为首帧，其余作为参考。'}自动画幅默认 16:9，有图时跟随首张图片。</>:kling?'不加图片即为文生视频。上传图片后，画幅跟随首帧。':happy?'可单独指定首帧、尾帧或同时使用两帧，请选择自动判断。普通参考图可配合视频、音频；编辑和延长需提供视频，延长时请移除参考音频。':flux?'图片按列表顺序播放：1 张为首帧，2 张为首尾帧，3–10 张的中间帧均匀分布。使用前移、后移调整顺序；续写视频不能混用关键帧。':wan?'Wan 图片宽高 240–8000 像素；视频 240–4096 像素；长短边比例最多 8:1。首帧必选、尾帧可选，首尾帧不能与其他参考素材混用。':h3?'H3 图片与视频宽高 256–5760 像素、比例 0.4–2.5；首尾帧各最多一张，不能混用普通参考图、视频或音频。':omni?'最多 10 张图片和 1 段不超过 10 秒的视频，不支持参考音频。尾帧须搭配首帧；首尾帧建议使用相同比例并与所选画幅一致。':<>参考图片宽高均须为 300–6000 像素，宽高比 0.4–2.5。{newer?'每段视频或音频须为 2–30 秒。':'2.0 系列每段视频或音频须为 2–15 秒。'}不符合要求的素材会在提交生成前拦截。</>}</p>
            {seedanceAssets && <p className="music-reference-note">含真人脸的素材请先点击“审核为可复用素材”，通过后从已审核素材中添加使用；直接上传生成可能被审核拒绝。</p>}
            <div className="music-reference-list">{items.map(i=><article key={i.id} className="music-reference-card"><div><strong>{mentionLabels.get(i.id) || (i.kind==='document'?'参考文档':'读取中')} · {i.name}</strong><button type="button" aria-label={`移除素材 ${i.name}`} onClick={()=>remove(i.id)}><Trash2 size={16} /></button></div>
              {i.url && (i.kind==='document'?<p className="music-reference-note">参考文档{i.reference?.pages?` · ${i.reference.pages} 页`:''}</p>:i.kind==='image'?/\.(hei[cf]|tiff?)$/i.test(i.name)?<p className="music-reference-note">此格式的本地预览取决于浏览器支持。</p>:<img alt={i.name} src={i.url} className="video-reference-image" />:i.kind==='video'?<video src={i.url} controls preload="metadata" />:<audio src={i.url} controls preload="metadata" />)}
              {i.state==='ready'?<><p>{i.reference.asset_url?'审核通过 · 可复用':'已校验 · 临时保留 12 小时'}{i.reference.duration_ms?` · ${i.reference.duration_ms/1000} 秒`:''}</p>
                {(flux||muse)&&i.kind==='image'&&<div className="music-inline-actions"><strong>{muse?(values.generation_type!=='reference' && items.indexOf(i)===0?'首帧':'参考图'):items.indexOf(i)===0?'首帧':items.indexOf(i)===items.length-1?'尾帧':`中间帧 ${items.indexOf(i)}`}</strong><button type="button" className="studio-secondary" aria-label={`前移 ${i.name}`} disabled={items.indexOf(i)===0} onClick={()=>setItems(p=>moveFluxFrame(p,i.id,-1))}>前移</button><button type="button" className="studio-secondary" aria-label={`后移 ${i.name}`} disabled={items.indexOf(i)===items.length-1} onClick={()=>setItems(p=>moveFluxFrame(p,i.id,1))}>后移</button>{flux&&i.role&&<button type="button" className="studio-secondary" onClick={()=>setItems(p=>p.map(r=>r.id===i.id?{...r,role:''}:r))}>清除旧模型角色</button>}</div>}
                {!flux && !muse && i.kind==='image' && <Field label={`素材 ${i.name} 的图片角色`}><select value={i.role || ''} onChange={e=>setItems(p=>setVideoFrameRole(kling?klingFrames(p):p,i.id,e.target.value))}>{!kling && <option value="">普通参考 · 主体、风格或场景</option>}<option value="first_frame">首帧 · 视频开始画面</option><option value="last_frame">尾帧 · 视频结束画面</option>{seedanceAssets && !newer && i.reference.asset_url && <option value="reference_image">人像参考 · 已审核素材</option>}</select></Field>}
                {seedanceAssets && !i.reference.asset_url && !customService && <button type="button" className="studio-text-button video-review-button" disabled={busy} onClick={()=>submit(i.reference)}><ShieldCheck size={14} />审核为可复用素材 · 不扣网站积分</button>}
              </>:<p className={i.state==='failed'?'music-reference-error':''}>{i.state==='uploading'?'正在上传并校验素材…':i.error}</p>}
            </article>)}</div>
            {newer && !seedance26 && hasFrames && mixedMedia && <p className="music-config-note">同时参考视频或音频时，首尾帧图片会作为普通参考，不固定开头或结尾。</p>}
            <details className="music-advanced"><summary>{!seedanceAssets?'链接导入':<>链接导入与已审核素材（{assets.length}）</>}</summary><div className="music-advanced-body"><Field label="素材链接"><input type="url" value={url} onChange={e=>setUrl(e.target.value)} placeholder="填写 HTTPS 素材链接" /></Field><Field label="素材文件名" hint={muse||kling?"请带扩展名，例如 scene.jpg。":"请带扩展名，例如 scene.mp4。"}><input value={filename} onChange={e=>setFilename(e.target.value)} /></Field><button type="button" className="studio-secondary" disabled={!url || !filename || uploading} onClick={()=>importUrl()}>读取并校验素材</button>{seedanceAssets && (assets.length?assets.map(a=><button key={a.asset_url} type="button" className="studio-secondary" onClick={()=>addApprovedAsset(a)}>添加已审核{({image:'图片',video:'视频',audio:'音频'})[a.kind]}<Plus size={14} /></button>):<p className="music-reference-note">素材审核通过后，可在这里添加复用。</p>)}</div></details>
            <p className="music-reference-note">{muse?'支持 JPG、PNG、WebP，图片合计最多 11 MB。':kling?'本站支持 JPG、PNG、WebP，每张最多 16 MB，宽高 300–6000 像素，宽高比 0.4–2.5。':happy?'每次最多 50 张图、10 段视频、10 段音频。图片支持 JPG/PNG/BMP/WebP/HEIC/HEIF/TIFF/GIF，单张 30 MB、宽高 240–8000 px。MP4/MOV 视频单段 200 MB、宽高 240–4096 px、H.264/H.265、24–60 FPS。图片与视频长短边比不超过 8:1。MP3/WAV 音频单段 15 MB。音视频每段 2–45 秒，每类合计最多 45 秒。':flux?'最多 10 张 JPG/PNG/WebP 有序关键帧，或 1 段 MP4；本站暂限图片 16 MB、视频 50 MB / 30 秒和 3200 万像素。不支持独立音频或手动指定关键帧时间。':wan?'最多 10 图 / 5 视频 / 5 音频 / 1 文档。图片 JPG/PNG（无透明通道）/BMP/WebP，20 MB；视频 MP4/MOV，100 MB；音频 MP3/WAV，15 MB。音视频每段 1–15 秒，两类各自合计最多 15 秒；参考视频加生成时长不超过 30 秒。文档最多 100 MB、50 页；复杂格式的最终页数以服务解析为准。':h3?'最多 9 图 / 3 视频 / 3 音频。JPG/PNG/WebP/HEIC/HEIF 图片 30 MB、MP4/MOV 视频 50 MB、MP3/WAV 音频 15 MB。视频为 H.264/H.265、23.976–60 FPS；视频、音频每段 2–15 秒，两类各自合计最多 15 秒。音频须搭配普通参考图片或视频。':omni?'图片 16 MB、视频 50 MB 以内（本站限制），图片最多 3200 万像素；只发送本型号支持的素材参数，不使用 Seedance 审核素材。':seedance26?<>{flash?'最多 10 张图、5 段视频和 5 段音频':'最多 30 张图、10 段视频和 10 段音频'}，可单独参考音频。图片须小于 30 MB，MP4/MOV 视频最多 200 MB，MP3/WAV 音频最多 15 MB。视频与音频各自合计最多 30 秒。尾帧须搭配首帧，首尾帧不可与{flash?'普通参考图、':''}视频或音频混用。</>:flash?'最多 10 张图片、5 段视频和 5 段音频，支持纯音频参考。图片小于 30 MB，视频最多 200 MB，音频最多 15 MB。视频和音频每段 2–30 秒，各自合计最多 30 秒。视频编辑需要 4–30 秒的源视频。':newer?'最多 30 图 / 10 视频 / 10 音频，总计 50 份；支持纯音频参考。视频和音频每段 2–30 秒，各自合计最多 30 秒。视频 480P–1080P、24–60 FPS；图片 16 MB、视频 50 MB、音频 15 MB。':'最多 9 图 / 3 视频 / 3 音频；音频须搭配图片或视频。视频合计大于 1.8 秒、小于 15.2 秒，480P–720P；音频合计最多 15 秒。图片 16 MB、视频 50 MB、音频 20 MB。'}</p>
            {validation && <p role="status" className="music-reference-error">{validation}</p>}
          </section>
        </>}
        {wan && <section className="video-composer-card"><Field label="参考网页（可选）" hint="填写无需登录的公开 HTTPS 网页；不能与文档或首尾帧混用。网页地址不保存到提示词历史。"><input type="url" value={values.link_url || ''} onChange={e=>update({link_url:e.target.value})} /></Field></section>}
        {flux?<Flux3Controls values={values} onChange={update} final={final} source={source}/>:omni?<OmniFlashControls values={values} onChange={update} />:<VideoGenerationControls values={effectiveValues} onChange={update} newer={newer} final={final} source={source} ratioReason={ratioReason} autoVideo={autoVideo} />}
        </section>
        {wan && <details className="music-advanced"><summary>更多创作选项</summary><div className="music-advanced-body"><Field label="随机种子" hint="留空随机；同种子不保证结果完全一致。"><input type="number" min={0} max={2147483647} step="1" value={values.seed} onChange={e=>update({seed:e.target.value})} /></Field><Check label="生成声音" value={values.audio} onChange={v=>update({audio:v})} /><Check label="添加 AI 生成水印" value={values.watermark} onChange={v=>update({watermark:v})} /><Check label="内容预检查" value={values.nsfw_check} onChange={v=>update({nsfw_check:v})} /><p className="music-reference-note">关闭声音不改变价格；开启内容预检查可能增加费用，计入最终用量。</p></div></details>}
        {kling && <details className="music-advanced"><summary>更多创作选项</summary><div className="music-advanced-body"><Check label="内容预检查" value={values.nsfw_check} onChange={v=>update({nsfw_check:v})} /></div></details>}
        {happy && <details className="music-advanced"><summary>更多创作选项</summary><div className="music-advanced-body">
          <Check label="生成声音" value={values.audio} onChange={audio=>update({audio})}/>
          <Check label="返回尾帧 · 用于衔接下一段视频" value={values.return_last_frame} onChange={return_last_frame=>update({return_last_frame})}/>
          <Check label="添加水印" value={values.watermark} onChange={watermark=>update({watermark})}/>
          <Check label="内容预检查 · 提示词与图片" value={values.nsfw_check} onChange={nsfw_check=>update({nsfw_check})}/>
        </div></details>}
        {h3 && <details className="music-advanced"><summary>更多创作选项</summary><div className="music-advanced-body">{h3Max && values.resolution==='1080p'?<p className="music-reference-note">1080P 不提供水印选项。</p>:<Check label="添加 AI 生成水印" value={Boolean(values.watermark)} onChange={v=>update({watermark:v})} />}{!h3Max && <Check label="内容预检查" value={Boolean(values.nsfw_check)} onChange={v=>update({nsfw_check:v})} />}<p className="music-reference-note">H3 原生生成声音，可在提示词中描述对白、音效与配乐。{!h3Max && '开启内容预检查可能增加费用，计入最终实际用量。'}</p></div></details>}
        {seedanceAssets && <details className="music-advanced"><summary>更多创作选项</summary><div className="music-advanced-body">
          {!final && <Field label="随机种子" hint="留空随机；相同种子可生成相似结果，不保证完全一致。"><input type="number" min={-1} max={2147483647} step="1" value={values.seed} onChange={e=>update({seed:e.target.value})} /></Field>}
          {!final && <Check label="生成声音" value={values.generate_audio} onChange={v=>update({generate_audio:v})} />}
          <Check label="返回尾帧 · 用于衔接下一段视频" value={values.return_last_frame} onChange={v=>update({return_last_frame:v})} />
          {!final && <Check label="联网搜索 · 辅助理解时效信息" value={values.web_search} onChange={v=>update({web_search:v})} />}
          {!final && <Check label="内容预检查 · 提示词与图片" value={values.nsfw_check} onChange={v=>update({nsfw_check:v})} />}
          {newer && <><Field label="视频输出格式"><select value={values.output_format || 'mp4'} onChange={e=>update({output_format:e.target.value})}><option value="mp4">MP4</option><option value="mov">MOV · 适合编辑与延长</option></select></Field><Check label="添加 AI 生成水印" value={Boolean(values.watermark)} onChange={v=>update({watermark:v})} /></>}
          <p className="music-reference-note">预检查不覆盖视频与音频，预检查服务不可用时仍可能继续提交；最终以生成服务审核为准。</p>
        </div></details>}
        <div className="music-service-note"><span>本次预估<strong>{mode==='own_key'?'0':quote?.text || '—'} 积分</strong></span><p>{mode==='own_key'?'本次使用自带 API Key，费用由所配置的视频服务结算。':<>提交先预留 {quote?.reservedText || '—'} 积分，完成后按实际费用多退少补。{muse?'按输出时长估算。':happy?(Number(effectiveValues.duration)===-1?'按最多 45 秒输出及实际输入预留；参考输入按所选模型折算。':'按所选输出时长与参考视频估算；自动判断带视频时，实际输出可能随源视频变化。'):flux?'续写按独立秒价预估；正式片费用不抵扣草稿费用。':wan?(Number(values.duration)===-1?'自动时长按最多 30 秒总计费时长预估，完成按实际费用结算。':'预估按参考视频时长与生成时长之和计算。'):h3Max?'预估分别计算生成时长、参考视频时长及超过 2 张的参考图费用；最终按实际费用结算。':h3?'预估包含参考视频时长及超过 5 张的参考图费用；最终按实际费用结算。':omni?'预估基于最多 10 秒输出，参考素材和提示词的输入用量也会计入实际费用。':newer?(final?`正式片预估包含原参考视频 ${quote?.referenceSeconds ?? 0} 秒与${source?.requested_duration===-1?'最多 30 秒':`${source?.requested_duration || 0} 秒`}输出，不计入样片成片时长。`:Number(effectiveValues.duration)===-1?'自动时长按最多 30 秒输出加参考视频输入预留。':'预估包含参考视频输入与生成时长。'):`参考视频 ${quote?.referenceSeconds || 0} 秒 ＋ 生成 ${values.duration} 秒。`}明确失败退回预留积分。提交结果未知时保留原任务核对。{!seedanceAssets?'自带 Key 由对应服务计费。':'素材审核不扣网站积分，自带 Key 由对应服务计费。'}</>}</p></div>
        {autoVideo && <p role="status" className="music-reference-note">自动模式：由模型判断参考创作、视频编辑或延长。当前使用自动时长和自适应画幅，按最多 30 秒输出加参考视频输入预留积分；若判为编辑，成片时长跟随原视频。需要固定时长时，可切换参考素材创作或视频延长。</p>}
        {mode==='platform' && videoPricing.error && <p role="status" className="music-query-error">{videoPricing.error} <button type="button" className="studio-text-button" onClick={()=>Promise.resolve(videoPricing.currentRates()).catch(()=>{})}>重试</button></p>}
        {message && <p role="status" className="music-query-error">{message}</p>}
      </div><footer className="music-submit studio-form-footer"><button type="button" className="studio-primary" disabled={paused || busy || uploading || Boolean(validation) || (mode==='platform'?!config?.platform_configured:!key)} onClick={()=>submit()}>{busy?<LoaderCircle size={17} className="music-spin" />:<Film size={17} />}生成视频 · {mode==='own_key'?'0':quote?.text || '—'} 积分</button></footer></section>
      <section ref={outputRef} tabIndex={-1} className="music-output" aria-label="我的视频任务"><header className="studio-panel-heading"><span><Film size={18} />我的视频任务</span><button type="button" onClick={()=>setRevision(p=>p+1)}><RefreshCw size={15} />刷新列表</button></header><p className="music-retention-note">{happy||newer||h3||wan||flux?'视频链接有效期以返回结果为准，请及时下载备份。':'生成视频临时保留约 72 小时，请及时下载。'}提示词保留 7 天；上传参考素材临时保留 12 小时。可同时提交最多 3 个视频任务。</p>
        {jobs.length?<><div className="music-task-tabs">{jobs.map(j=><button key={j.request_id} type="button" aria-pressed={selected===j.request_id} onClick={()=>setSelected(j.request_id)}><strong>{videoJobTitle(j,VIDEO_MODELS)}</strong><span>{videoStatus[j.status] || '状态待确认'}</span><small>{new Date(j.created_at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})}</small></button>)}</div>{current && <div className="music-task-detail"><div className="music-task-status"><strong>{videoStatus[current.status] || '状态待确认'}</strong><button type="button" disabled={querying || current.status==='submitting'} className="studio-secondary" onClick={()=>refresh(selected)}><RefreshCw size={15} />刷新状态</button></div><p className="music-task-id">请求编号：{selected}</p>{current.provider_task_id && <p className="music-task-id">服务任务：{current.provider_task_id}</p>}
          {current.operation === 'asset_review'
            ? videoShouldPoll(current) && <progress max="100" value={result?.progress || 0} aria-label="素材审核进度" />
            : active && !codeMode && <VideoProgress job={current} result={result} timings={config?.video_timings} />}
          {result?.queryError && <p role="alert" className="music-query-error">{result.queryError}</p>}
          {current.status==='submission_unknown' && <p className="music-query-error">{current.failure_reason && <>{current.failure_reason} </>}提交结果待确认，请刷新原请求核对；没有查到记录也不要重复生成，请保留原请求编号联系站主。</p>}
          {current.status==='not_submitted' && <p className="music-query-error">{current.failure_reason} {current.submission_phase==='validation'?'本次在提交校验时被拦截，尚未创建生成任务，也未预留网站积分。':'本次未进入上游生成，请按提示处理。'}</p>}
          {current.local_attempt && current.error_code && <p className="music-task-id">错误代码：{current.error_code}</p>}
          {current.status==='failed' && <p className="music-query-error">{result?.failure_reason || current.failure_reason || '任务未完成，请保留任务编号核对。'}{current.billing_status==='refunded'?' 预留的网站积分已退回。':''}</p>}
          {current.status==='completed' && current.billing_status!=='awaiting_balance' && <p className="music-settled">{current.operation==='asset_review'?'素材审核通过，可在已审核素材中选用。':`已完成 · 本次使用 ${userCredits(current.charged_credits || 0)} 积分`}</p>}
          {result?.warning && <p className="music-query-error">{result.warning}</p>}
          {current.model===OMNI_FLASH && current.status==='completed' && ['settled','not_applicable'].includes(current.billing_status) && <button type="button" className="studio-primary" onClick={()=>{forms.current[values.model]={...values};onChange({...defaultOmniFlash(),task:'extend',continue_request_id:current.request_id});}}>继续编辑或续写此视频 · 单独计费</button>}
          {current.is_draft && current.status==='completed' && ['settled','not_applicable'].includes(current.billing_status) && <button type="button" className="studio-primary" onClick={()=>onChange({...current.model===FLUX3?defaultFlux3():defaultSeedance25(),workflow:'final',resolution:current.model===FLUX3?'fhd':'1080p',draft_request_id:current.request_id})}>用此样片生成正式片 · 单独计费</button>}
          {current.model===SEEDANCE26 && /^(1080p|4k)$/i.test(current.resolution) && result?.videos?.length>0 && <p className="music-reference-note">1080P 和 4K 成片采用 10 位 H.265 编码。若浏览器预览黑屏，请下载后用支持此格式的播放器观看。</p>}
          {(result?.videos || []).map((v,i)=><article key={v.url} className="video-result"><video src={v.url} controls playsInline preload="none" aria-label={`生成视频 ${i+1}`} /><div className="music-inline-actions"><button type="button" className="studio-secondary" onClick={()=>onScoreVideo(v, videoJobTitle(current) || `生成视频 ${i+1}`)}><AudioLines size={15} aria-hidden="true"/>为视频配声</button>{canPublishResult && <CommunityPublishButton draft={{kind:"video", source_id:selected, asset_index:i}} />}<a href={v.url} download target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">下载视频<ArrowUpRight size={14} /></a><a href={v.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">备用下载</a></div><p className="music-reference-note">若网络不佳或下载失败，请点击“备用下载”后保存视频。</p>{v.last_frame_url && <div className="video-tail"><img src={v.last_frame_url} alt="生成视频尾帧" loading="lazy" /><div className="music-inline-actions"><a href={v.last_frame_url} download target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">下载尾帧</a><button type="button" className="studio-secondary" onClick={()=>importUrl(v.last_frame_url,'last-frame.png','first_frame')}>用作下一段首帧</button></div></div>}</article>)}
        </div>}</>:<div className="music-empty"><span className="music-empty-icon"><Film size={42} /></span><p className="studio-eyebrow">YOUR NEXT SCENE</p><h2>一段故事，从这里开始。</h2><p>设置镜头与素材，生成后在这里预览与下载。</p></div>}
      </section>
    </div>
    </div>
  </div>;
}
