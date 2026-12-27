import { chargeNotice, settledGeneration, totalCharge } from '../../lib/spatial/records';
import { checkpointOf, clearCheckpoint, isSceneDraft, prepareStudioRequest, studioEffort, studioEfforts, studioModel, studioModels, targetFile } from '../../lib/spatial/generation';
import { TEXT_MODEL_NAMES } from '../../lib/textModels';
import { MODEL_WARNINGS, publishModelStatus, usePlatformStatus } from '../../lib/modelBadges';
import { recordModelUse } from '../../lib/modelChoices';
import ModelPicker from '../ModelPicker';
import {effortHint,effortLabels,effortOptions} from '../../lib/reasoningEffort';
import { TEXT_BODY_LIMIT } from '../../lib/contextTokens';
import { maxSegments } from '../../lib/spatial/continuation';
import { generateStudio } from '../../lib/spatial/persistent';
import { createPersistentRun } from '../../lib/persistent';
import { stopChatRequest } from '../../lib/chatControls';
import PersistentMode from '../PersistentMode';
import React, {useEffect, useMemo, useRef, useState} from 'react';
import { ExternalLink, Maximize2, ChevronDown, FileText, Paperclip, LoaderCircle, RefreshCw, Sparkles, X } from 'lucide-react';
import { userCredits } from '../../lib/credits';
import { MODEL_GALLERY } from '../../lib/promptResources';
import { PromptEditor, PromptExamples } from './PromptExamples';
import WebReference from '../WebReference';
import {WebSources} from '../WebSearch';
import {searchIntent} from '../../lib/webSearch';
import {isFree,sourceOf} from '../../lib/spatial/free';
import {gameSources} from '../../lib/spatial/gameFiles';
import { exampleProject, examples, inFreeWorkspace } from '../../lib/spatial/demos';
import { studioAccept, studioAttachment, studioContent } from '../../lib/spatial/projects';

const staleMessage='项目已在其他页面更新，自动续写已停止。请刷新后查看进度。';
const utf8=text=>new TextEncoder().encode(text).length;
const modelInfo=(config,model)=>config?.models?.find(m=>m.id===model);
const ratesFor=(config,mode,model)=>{
  const row=modelInfo(config,model);
  const modeLimits=config?.studio?.[mode];
  return row?.credits_per_million && modeLimits && {...modeLimits,...row.credits_per_million,
    input_limit:row.input_token_limit ?? modeLimits.input_limits?.[model] ?? config.studio.input_limits?.[model] ?? modeLimits.input_limit,
    output_bound:row.output_limit ?? modeLimits.output_bound};
};

function useStudioPricing(kind,draft,content,images,search,demo) {
  const [config,setConfig]=useState(null);
  const [reading,setReading]=useState(null);
  const loading=useRef(null);
  useEffect(()=>{
    const controller=new AbortController();
    loading.current=fetch('/api/chat/config',{signal:controller.signal}).then(r=>r.json()).then(data=>{
      if(!data.studio || controller.signal.aborted)return;
      setConfig(data);
      return data;
    }).catch(()=>{});
    return ()=>controller.abort();
  },[]);
  const mode=isFree(draft.project)?draft.project.mode:kind;
  const model=studioModel(draft);
  const options=studioModels.map(value=>({value,label:TEXT_MODEL_NAMES[value],disabled:!!config&&!modelInfo(config,value)?.credits_per_million}));
  const rates=useMemo(()=>ratesFor(config,mode,model),[config,mode,model]);
  const readyRates=async()=>rates || ratesFor(await loading.current,mode,model);
  const request=useMemo(()=>({kind,model,content,images,search,demo,rates,draft,id:Symbol()}),[kind,model,content,images,search,demo,rates,draft]);
  useEffect(()=>{
    if(!request.rates || !request.content || request.draft.pending)return;
    let live=true;
    const timer=setTimeout(async()=>{
      const {size,pause,reading:scope}=await prepareStudioRequest(request,request.draft);
      if(live)setReading({id:request.id,size,pause,scope});
    },180);
    return ()=>{live=false;clearTimeout(timer);};
  },[request]);
  // Never disable a changed project or price it using a stale worker result.
  const {size,pause,scope}=reading?.id===request.id?reading:{};
  const estimate=size!=null && rates && Math.ceil((size*Math.max(rates.input,rates.cache_read,rates.cache_write||0,rates.cache_write_1h||0)+
    rates.output_bound*rates.output)/100)/10000;
  return {model,options,unavailable:!!config&&!rates,rates,readyRates,estimate,pause,scope,efforts:modelInfo(config,model)?.efforts,tooLarge:pause==='capacity' || pause==='transport'};
}

function SourceScope({scope}) {
  const {files,total,tail}=scope;
  if(scope.fullScene)return <details className="pfsp-read-scope">
    <summary>完整草稿 · 可修复前文</summary>
    <p>模型可以检查已写的全部场景代码，修正前面的错误并补全结尾。续写按实际 Token 计费。</p>
  </details>;
  return <details className="pfsp-read-scope">
    <summary>按需读取 · {files.length?total===1?'相关源码片段':files.length+' / '+total+' 个文件':'续写草稿末尾'}</summary>
    {files.length>0 && <>
      <p>本站用完整工程校验并合并修改。模型只会看到文件名和下列源码，可在描述中指定文件名、函数或行号。</p>
      <ul>{files.map(f=><li key={f.name}>{f.name}<span>{f.bytes===f.total?'完整':'部分'} · {Math.ceil(f.bytes/1024)} KiB</span></li>)}</ul>
    </>}
    {tail>0 && <p>本次续写读取最后 {Math.ceil(tail/1024)} KiB，已生成的部分会完整保留。</p>}
  </details>;
}

function Attachments({items,limit,disabled,attaching,attach,remove,characters,tokenizerError,scope,children}) {
  const [preview,setPreview]=useState(null);
  const images=items.filter(a=>a.image);
  return <>
    {items.length>0 && <div className="pfsp-attachments">
      {items.map((item,i)=>{
        const label=item.image?'图'+(images.indexOf(item)+1):item.name;
        return <span key={i} title={item.name}>
          {item.image?<button type="button" aria-label={'预览'+label} aria-expanded={preview===item}
            onClick={()=>setPreview(preview===item?null:item)}><img alt="已添加参考图" src={item.image}/>{label}</button>:
            <><FileText size={15}/><span>{item.name}</span></>}
          <button type="button" disabled={disabled} aria-label={item.image&&images.length===1?'移除参考图':'移除'+label}
            onClick={()=>remove(i)}><X size={14}/></button>
        </span>;
      })}
    </div>}
    {preview && items.includes(preview) && <button type="button" className="pfsp-ref-preview" aria-label="收起预览" onClick={()=>setPreview(null)}>
      <img src={preview.image} alt={preview.name}/>
    </button>}
    <div className="pfsp-composer-meta">
      <label className="pfsp-reference" title="图片、PDF、Office 文档、日志、网页和文本源码">
        <Paperclip size={16}/>{attaching?'读取中…':'上传附件'}
        <input type="file" multiple disabled={disabled} accept={studioAccept} aria-label="上传附件"
          onChange={e=>{attach(Array.from(e.target.files));e.target.value='';}}/>
      </label>
      {children}
      <small>{images.length?images.length+'/'+limit+' 张':'可粘贴截图'}</small>
      <small>{characters.toLocaleString()} 字符</small>
    </div>
    {tokenizerError && <small className="pfsp-ref-note">暂时无法计算 Token，提交时将重试。</small>}
    {scope && <SourceScope scope={scope}/>}
    {items.length>0 && <small className="pfsp-ref-note">图片按编号发送，文档只提取文字。自动续写沿用本次附件，刷新后需重新添加。</small>}
  </>;
}

function Pricing({rates,estimate,admin,source}) {
  return <details className="pfsp-price">
    <summary>费用估算<span>按实际用量计费<ChevronDown size={13}/></span></summary>
    <p>{estimate>0 && '首段按输出上限 '+rates.output_bound.toLocaleString()+' Token 估算约 '+userCredits(estimate,admin)+' 积分。'}
      开始时只占用少量积分，按实际 Token 用量结算。余额不足时停止生成。{source && '超时后如有可恢复的阶段草稿，可能按已用 Token 计费。'}
      {rates?.token_budget && '上下文估算包含系统说明、描述、附件、随请求发送的工程和草稿，以及参考图和联网搜索的预留量。'}
      {rates && '每百万 Token 输入 '+rates.input+'、输出 '+rates.output+'、缓存读取 '+rates.cache_read+
        (rates.cache_write_1h!=null?'、5 分钟写入 '+rates.cache_write+'、1 小时写入 '+rates.cache_write_1h:'、写入 '+rates.cache_write)+' 积分。'}</p>
  </details>;
}

function Checkpoint({source,draft,save,busy,onInspect,missingAttachments,discard,admin}) {
  const [confirm,setConfirm]=useState(false);
  const pending=!!draft.pending;
  const last=draft.tasks?.[0];
  return <section className="pfsp-checkpoint" aria-label="阶段草稿">
    <div className="pfsp-inline">
      <strong>阶段草稿 · {source.length.toLocaleString()} 字符</strong>
      {!pending && !busy && (confirm?<div className="pfsp-inline">
        <button type="button" onClick={()=>setConfirm(false)}>取消</button>
        <button type="button" className="pfsp-danger" onClick={discard}>确认放弃</button>
      </div>:<button type="button" onClick={()=>setConfirm(true)}>放弃草稿</button>)}
    </div>
    <p>{save==='error'?'保存失败，请勿离开页面。':save==='saving'?'正在保存到本机。':'已存本机。'}草稿不会自动运行或分享。</p>
    {!pending && <>
      <p>{last?.exhausted?'积分不足，补充积分后可续写。':last?.timedOut?'上次生成超时。':last?.invalid?'上次回复未通过工程校验。':''}{chargeNotice(last,admin)}</p>
      {onInspect && <div className="pfsp-inline pfsp-check-actions">
        <button type="button" onClick={onInspect}><FileText size={15}/>检查草稿</button>
        <span>本机检查 · 免费备份</span>
      </div>}
      <p>继续生成会发送原描述、{draft.modify?'原工程和':''}阶段草稿，单独按实际 Token 计费。</p>
      {missingAttachments && <p>原附件未保存在本机，如需参考请重新添加。</p>}
    </>}
  </section>;
}

export default function Generator({kind,showCode,onInspect,queryId,setQueryId,text,GameTrial,owner,admin,authHeaders,onLogin,onAccountRefresh,notify,book,job,recovery,startJob,report,acknowledge,onCreated}) {
  const {patch,finishGeneration}=book;
  const repair=!!(book.draft.repair && book.draft.modify && isFree(book.draft.project) && sourceOf(book.draft.project));
  const draft=useMemo(()=>repair?{...book.draft,prompt:book.draft.repairPrompt || ''}:book.draft,[repair,book.draft]);
  const is3d=kind==='3d';
  const free=isFree(draft.project);
  const canModify=!free || !!sourceOf(draft.project);
  const target=targetFile(draft);
  const showExamples=!inFreeWorkspace(draft);
  const ideas=examples[kind];
  const selection=useRef(0);
  useEffect(()=>{selection.current++;},[book.draft]);
  const [expanded,setExpanded]=useState(false);
  const [previous,setPrevious]=useState(null);
  const [attachments,setAttachments]=useState(job?.attachments || book.initialAttachments || []);
  const images=useMemo(()=>attachments.filter(a=>a.image).map(a=>a.image),[attachments]);
  const content=useMemo(()=>studioContent(draft.prompt,attachments),[draft.prompt,attachments]);
  const [references,setReferences]=useState(null);
  const checkpoint=checkpointOf(draft);
  const search=checkpoint?undefined:searchIntent(draft.prompt);
  const {model,options,unavailable,rates,readyRates,estimate,tooLarge,scope,efforts,pause:previewPause}=useStudioPricing(kind,draft,content,images,search,showExamples);
  const paused=usePlatformStatus(model)==='paused';
  const blocked=paused||unavailable||tooLarge;
  const imageLimit=rates?.max_references ?? 10;
  const transportWarning='请求超过传输上限，请减少附件或精简描述。原文已保留。';
  const capacityWarning=previewPause==='transport'?transportWarning:checkpoint?'输入超出容量，请减少附件，或放弃草稿后精简描述。':'总输入超出容量，请减少附件、精简描述或分步修改。原文已保留。';
  const [attaching,setAttaching]=useState(false);
  const [error,setError]=useState('');
  const [plan,setPlan]=useState(null);
  const [summary,setSummary]=useState(null);
  const busy=!!job;
  const {receiving,phase}=job || {};
  useEffect(()=>{
    if(!report)return;
    if(report.completed){
      setReferences(report.sources?.length?{sources:report.sources,project:draft.project}:null);
      setPrevious(null);
      setAttachments([]);
    }
    setError(report.error || '');
    setSummary(report.info?{info:report.info,id:draft.id,project:draft.project}:null);
    acknowledge(draft.id);
  },[report,acknowledge,draft.id,draft.project]);
  const active=useRef(true);
  const locked=useRef(false);
  const pending=draft.pending;
  const watching=pending && !busy && owner!=='guest' && recovery!=='manual';
  const selected=ideas.find(idea=>idea.prompt===draft.prompt);
  const gallery=selected?.reference || MODEL_GALLERY;
  const disabled=busy || !!pending;
  const frozen=disabled || !!checkpoint;
  useEffect(()=>{active.current=true;return ()=>{active.current=false;};},[]);

  async function fill(idea) {
    const request=++selection.current;
    setError('');
    try {
      const entry=await exampleProject(kind,idea);
      if(request!==selection.current || locked.current || !active.current)return;
      book.viewExample(entry);
      setPrevious(null);
      onCreated(entry.project);
      if(text.current)text.current.scrollTop=0;
    } catch {
      if(active.current && request===selection.current)setError('示例未加载，请稍后重试。');
    }
  }
  function undoFill(){
    selection.current++;
    if(previous!==null){typePrompt(previous);}
    else book.restoreExample?.();
  }
  function typePrompt(prompt) {
    if(frozen)return;
    selection.current++;
    setError('');
    patch(repair?{repairPrompt:prompt}:{prompt});
    setPrevious(null);
  }
  async function attach(files,fromWeb=false) {
    if (!files.length || attaching || disabled) return;
    setError('');setAttaching(true);
    const next=[...attachments], failures=[];
    const limit=rates?.body_limit ?? TEXT_BODY_LIMIT;
    let documentBytes=utf8(studioContent('',attachments));
    let count=images.length;
    for(const file of files) {
      if(!active.current)return;
      try {
        if(file.type.startsWith('image/') && count>=imageLimit)throw new Error('最多添加 '+imageLimit+' 张参考图。');
        const item=await studioAttachment(file,limit);
        if(item.image)count++;
        else {
          const bytes=utf8(studioContent('',[item]));
          if(documentBytes+bytes>limit)throw new Error('附件总量超过传输上限，请精简后重试。');
          documentBytes+=bytes;
        }
        next.push(item);
      } catch(e) {
        failures.push(file.name+' 未添加。'+(e.name==='InvalidStateError'?'图片无法解码，请重新选择。':e.message));
      }
    }
    if(active.current){setAttachments(next);setError(fromWeb?'':failures.join(' '));setAttaching(false);}
    if(fromWeb && failures.length)throw new Error(failures[0]);
  }
  function paste(event) {
    const files=Array.from(event.clipboardData.files);
    if(!files.length || disabled)return;
    event.preventDefault();
    void attach(files);
  }
  async function generate() {
    if (locked.current || busy || watching || attaching || draft.gameEdit || (!pending && blocked)) return;
    if(owner==='guest'){onLogin({...book.draft,attachments});return;}
    if(!pending && !draft.prompt.trim()) {text.current.focus();return;}
    const run=pending?null:createPersistentRun(plan,{custom:false});
    const controller=run?new AbortController():null;
    let inFlight=null;
    const launch=book.forGeneration();
    const task=startJob(launch,attachments,run && {plan,stop(){
      run.stop();
      controller.abort();
      if(inFlight)void stopChatRequest(authHeaders,inFlight);
    }});
    if(!task)return;
    locked.current=true;
    setError('');
    setSummary(null);
    const tally=()=>run?'第 '+run.round+' 轮 · 累计已结算 '+userCredits(run.spent,admin)+' 积分。':'';
    const fail=error=>task.report({error,info:tally()});
    let submitted=false;
    try {
      if(!pending)recordModelUse(owner,'platform',model);
      const {draft:requestDraft,result,pause,sources,output:tested,info,verified}=await generateStudio({
        ...task,book:{...book,draft:launch},kind,model,content,images,search,demo:showExamples,rates:pending?rates:await readyRates(),headers:authHeaders,
        hasAttachments:attachments.length>0,run,signal:controller?.signal,onRequest:id=>{inFlight=id;}
      });
      submitted=!!requestDraft;
      if(!task.active()) return;
      if(!result) {
        if(requestDraft && pause==='unknown')return;
        fail({capacity:capacityWarning,transport:transportWarning,tokenizer:'暂时无法计算 Token，本次未提交，请重试。',
          start:'浏览器无法保存恢复编号。请允许本地存储或释放磁盘空间后再试，本次未发起生成。',
          stale:staleMessage,stopped:'已停止持续模式。'}[pause] ||
          '暂时无法确认结果。请查询原任务，不会再次发起生成。');
        return;
      }
      const rid=requestDraft.pending;
      const charged=result.billing?.charged_credits;
      if(result.status==='succeeded' && result.reply) {
        const data=JSON.parse(result.reply);
        const output=tested || await finishGeneration(data,rid,requestDraft,charged);
        if(!task.active())return;
        if(!output){fail(staleMessage);return;}
        task.report({completed:true,sources:data.sources?.length?data.sources:sources,info:run?tally()+info:''},output.id);
        const amount=run?run.spent:totalCharge(requestDraft,charged);
        const segments=requestDraft.segments?.number;
        notify((!task.foreground()?'「'+output.title+'」已生成，可在我的项目中查看':target?'已修改 '+target+'，可撤销':draft.modify?'已修改当前作品，可撤销':'已生成新作品')+
          (run?' · '+run.round+' 轮合计':segments>1?' · '+segments+' 段合计':'')+(amount!=null?' '+userCredits(amount,admin)+' 积分':''));
        if(task.foreground() && (!run || verified))onCreated(output.project);
      } else if (result.status==='failed') {
        if(result.error_code==='MODEL_PAUSED')publishModelStatus(model,'paused');
        const refund=result.billing?.status==='refunded'?'refunded':undefined;
        const failed=settledGeneration(requestDraft,rid,'failed',refund,result.error_code,charged);
        const saved=await book.failGeneration(requestDraft,failed);
        if (!task.active()) return;
        if (!saved) {fail(staleMessage);return;}
        if(run && (task.stopped() || run.reason)){
          fail([result.message,run.reason || '已停止持续模式。'].filter(Boolean).join(' '));
          return;
        }
        if(pause) {
          fail({capacity:'续写内容超出容量，已保留草稿。请减少附件或分步修改。',
            transport:'续写请求超过传输上限，已保留草稿。请减少附件后继续。',
            tokenizer:'暂时无法计算 Token，已保留草稿。请稍后继续。',
            noProgress:'这一段没有新增内容，已暂停自动续写。',limit:'本轮已生成 '+maxSegments+' 段，仍未完成。可以从草稿继续生成。',
            stopped:'已停止自动续写，阶段草稿已保留。',storage:'无法安全保存下一段的任务编号，已暂停自动续写。'}[pause]);
          return;
        }
        if (result.message) {fail(result.message);return;}
        if (failed.checkpoint && ['AI_CHAT_TIMEOUT','AI_CHAT_BALANCE_EXHAUSTED'].includes(result.error_code)) return;
        const timeout=free && canModify ? '生成超时，未保存新版本。可从已有源码继续，每次修改一部分。'
          : '生成超时，未保存新版本。建议先生成核心内容，再分步完善。';
        const message={AI_CHAT_TIMEOUT:timeout,AI_CHAT_BALANCE_EXHAUSTED:'积分不足，生成已停止。请补充积分后重试。',
          AI_CHAT_RESULT_INVALID:isSceneDraft(draft.project.mode,failed.checkpoint)?'本次回复未能合并为完整场景。草稿已保留，请先点「检查草稿」查看源码。':
            repair?'未能安全应用修改，已保留原始源码。请补充报错信息后再试。':target?'未能只修改 '+target+'，已保留原工程。请检查修改范围。':failed.checkpoint?'本次回复未通过工程校验，阶段草稿已保留。':'模型没有返回完整可用的工程，请简化要求后重试。',
          AI_CHAT_OUTPUT_LIMIT:failed.checkpoint?'已达到单次输出上限，可从阶段草稿继续生成。':'已达到单次输出上限。',
          AI_CHAT_BUDGET_UNAVAILABLE:'暂时无法核对可用积分，生成已停止。',
          AI_CHAT_RESPONSE_INTERRUPTED:'模型响应中断。'}[result.error_code] || '本次生成失败。';
        fail((search==='answer' && result.error_code==='AI_CHAT_RESULT_INVALID'?'未获得完整工程或可核对的联网资料。':message)+
          (failed.checkpoint?'':chargeNotice(failed.tasks[0],admin)));
      } else if(result.status==='succeeded') {
        const saved=await book.failGeneration(requestDraft,settledGeneration(requestDraft,rid,'failed'));
        if (task.active()) fail(saved?'原任务的回复已过期，无法再恢复。':staleMessage);
      }
    } catch {
      if (!task.active()) return;
      fail('暂时无法确认结果。请查询原任务，不会再次发起生成。');
    } finally {
      locked.current=false;
      task.end();
      if(submitted || run?.spent)Promise.resolve(onAccountRefresh?.()).catch(()=>{});
    }
  }
  useEffect(()=>{
    if (!queryId || attaching || busy) return;
    setQueryId(null);
    // Only look up the exact saved request. Never start a generation from navigation.
    if (pending===queryId && owner!=='guest') void generate();
  });
  const picker=<Attachments items={attachments} limit={imageLimit} scope={scope} disabled={disabled||attaching} attaching={attaching}
    attach={attach} characters={draft.prompt.length} tokenizerError={!pending && previewPause==='tokenizer'} remove={index=>{
      setAttachments(items=>items.filter((_,i)=>i!==index));setError('');
    }}>
    <WebReference value={draft.prompt} onChange={typePrompt} authHeaders={authHeaders} disabled={frozen||attaching}
      onImage={file=>attach([file],true)} imageDisabled={images.length>=imageLimit}/>
  </Attachments>;
  return <div className="pfsp-generator">
    {canModify && <div className={'pfsp-segment'+(free?' pfsp-source-modes':'')} aria-label="生成方式">
      {(free?['生成新作品','修改当前','修复报错']:['生成新作品','修改当前']).map((label,i)=><button type="button" key={label} disabled={frozen}
        aria-pressed={(repair?2:draft.modify?1:0)===i} onClick={()=>{
          setPrevious(null);setError('');
          patch({modify:i!==0,...(i===0&&target?{targetFile:''}:{}),...(i===2||repair?{repair:i===2}:{}),...(i===2&&!draft.repairPrompt?{repairPrompt:'请根据报错信息和当前源码修复错误，保留其余功能和画面。'}:{})});
        }}>{label}</button>)}
    </div>}
    {draft.modify && draft.project.files && <label className="pfsp-change-scope">
      <span>{repair?'修复范围':'修改范围'}</span>
      <select disabled={frozen} value={target} onChange={e=>{patch({targetFile:e.target.value});setError('');}}>
        <option value="">{rates?.scoped_reads?'自动选择相关文件':'整个工程'}</option>
        {gameSources(draft.project).map(f=><option key={f.name} value={f.name}>{f.name}</option>)}
      </select>
    </label>}
    {draft.gameEdit&&<div className="pfsp-checkpoint">
      <p>源码有未应用的修改。请先应用或还原草稿，再使用 AI。</p>
      <button type="button" onClick={()=>showCode()}>查看编辑草稿</button>
    </div>}
    <div className="pfsp-prompt-label"><label htmlFor={'pfsp-input-'+kind}>{repair?'修复要求':'创作描述'}</label>
      {!frozen && <div className="pfsp-inline">
        {draft.prompt && <button type="button" onClick={()=>{typePrompt('');setPrevious(draft.prompt);}}>清空</button>}
        {!draft.prompt && previous && <button type="button" onClick={undoFill}>撤销清空</button>}
        <button type="button" onClick={()=>setExpanded(true)}><Maximize2 size={13}/>展开编辑</button>
      </div>}
    </div>
    <div className="pfsp-composer">
      <textarea id={'pfsp-input-'+kind} ref={text} value={draft.prompt} disabled={disabled} readOnly={!!checkpoint} onPaste={paste}
        placeholder={free?(draft.modify?'描述要修改的细节，AI 会保留其余内容…':is3d?
          '例如，做一座漂浮的机械天文台，黄铜行星沿椭圆轨道绕行，底部齿轮交错转动…':
          '例如，做一款俯视角塔防游戏。沿河岸建造炮塔，击退五波敌人，支持触屏和升级…'):draft.modify?(is3d?'想改变哪些部件、颜色或灯光？':'想调整地图、玩法、难度还是配乐？')
          :(is3d?'描述想要的 3D 场景、主体、材质和光线…':'描述玩法、主角、画风和配乐，例如轻快的像素音乐、清脆的拾取音效…')}
        onChange={e=>typePrompt(e.target.value)}/>
      {!expanded && picker}
    </div>
    {search==='answer' && <p className="pfsp-hint">将联网查找公开资料，按实际 Token 计费</p>}
    {references && references.project===draft.project && <WebSources sources={references.sources}/>}
    {!pending && tooLarge && <p className="pfsp-error" role="alert">{capacityWarning}</p>}
    {expanded && <PromptEditor value={draft.prompt} warning={tooLarge?capacityWarning:error} onPaste={paste}
      onChange={typePrompt} onClose={()=>setExpanded(false)}>{picker}</PromptEditor>}
    {is3d && <a className="pfsp-gallery" href={gallery.href} target="_blank" rel="noopener noreferrer">
      {gallery.label}<ExternalLink size={13} aria-hidden="true"/>
    </a>}
    {checkpoint?<Checkpoint key={pending||'ready'} source={checkpoint} draft={draft} save={book.save} onInspect={onInspect} busy={busy} admin={admin}
      missingAttachments={draft.checkpointAttachments && !attachments.length} discard={()=>{patch(clearCheckpoint);setError('');}}/>:
      repair?<p className="pfsp-hint">可直接粘贴报错截图或描述问题。注明文件名和行号有助于定位，修复后可撤销。</p>:!showExamples ? <p className="pfsp-hint">{is3d && draft.project.mode==='html'?'当前使用独立 HTML 场景，AI 将保留网页格式。':
      is3d?'支持 Three.js 场景，也可以在「源码」里直接粘贴完整 HTML。':
      draft.modify&&!draft.project.files?'当前为单文件游戏，可在「源码」中拆分脚本和样式。':
      '玩法、关卡、样式和音效可分文件编辑。试玩和下载时自动打包成一个网页。'}</p> : <PromptExamples ideas={ideas} disabled={disabled} selected={selected} fill={fill}
      renderTrial={GameTrial && (idea=><GameTrial demo game={idea} notify={notify}/>)}
      undo={previous!==null || book.restoreExample ? undoFill : null} undoLabel={previous!==null?'撤回填充':'返回原项目'}/>}
    <div className="pfsp-submit">
      {!pending && !busy && summary?.id===draft.id && summary.project===draft.project?<p role="status" className="pfsp-hint">{summary.info}</p>:
      !pending && !busy && !checkpoint && draft.tasks?.length>0 && <p role="status" className="pfsp-hint">
        {draft.tasks[0].status==='completed'?'上次生成已完成。':'上次生成未完成。'}{chargeNotice(draft.tasks[0],admin)}
      </p>}
      <ModelPicker className="pfsp-model" aria-label="生成模型" value={model} options={options} disabled={frozen}
        onChange={next=>{patch({model:next,effort:'high'});setError('');}}/>
      {!pending && (paused||unavailable) && <p className="pfsp-error" role="alert">{paused?MODEL_WARNINGS.paused.detail:'当前模型暂不可用，请切换模型或稍后再试。'}</p>}
      <label className="pfsp-field pfsp-effort" title={effortHint}>
        思考强度
        <select aria-label="思考强度" value={studioEffort(draft)} disabled={frozen} onChange={e=>patch({effort:e.target.value})}>
          {effortOptions(efforts?.length?efforts:studioEfforts).map(id=><option key={id} value={id}>{effortLabels[id]}</option>)}
        </select>
      </label>
      {(!pending || job?.plan) && <PersistentMode value={job?.plan || plan} onChange={setPlan} disabled={busy || attaching} custom={false}/>}
      {!busy && !pending && plan && <p className="pfsp-hint">AI 会试跑工程并修正问题，复核通过后自动结束。</p>}
      {!pending && !tooLarge && <Pricing rates={rates} estimate={estimate} admin={admin} source={free}/>}
      {busy && <p className="pfsp-hint">可在「我的项目」中新建或切换项目，请保持此页面打开。</p>}
      {busy && job.plan ? <div className="pfsp-segment-note">
        <span role="status">第 {job.round || 1} 轮 · {phase==='stopping'?'正在停止':job.testing?'隔离试跑中':job.round>1?'复核改进中':'生成中'}
          <br/>累计已结算 {userCredits(job.spent ?? 0,admin)} 积分</span>
        <button type="button" disabled={phase==='stopping'} onClick={job.stop}>停止持续模式</button>
      </div> : busy && phase!=='query' && <div className="pfsp-segment-note">
        <span role="status">{phase==='stopping'?'当前段结束后停止。':'第 '+(draft.segments?.number || 1)+' / '+maxSegments+' 段'}
          {draft.segments?.charged!=null && ' · 已结算 '+userCredits(draft.segments.charged,admin)+' 积分'}
          <br/>每段按实际 Token 计费</span>
        {phase==='generating' && !(draft.segments?.number>=maxSegments) &&
          <button type="button" onClick={job.stop}>停止自动续写</button>}
      </div>}
      <button type="button" className="pfsp-main" disabled={!!draft.gameEdit||busy||watching||attaching||(!pending&&(blocked||(!draft.prompt.trim()&&owner!=='guest')))} onClick={generate}>
        {busy?<><LoaderCircle className="pfsp-spin" size={18}/>{job.plan && phase==='stopping'?'正在停止…':job.testing?'正在试跑工程…':phase==='query'?'正在查询原任务…':draft.segments?.number>1?'正在自动续写…':receiving?'正在构建作品…':search==='answer' && !pending?'正在联网并构建作品…':'正在等待模型…'}</>:
          watching?<><LoaderCircle className="pfsp-spin" size={18}/>{recovery==='processing'?'原任务生成中 · 自动更新':recovery==='retrying'?'正在重新获取进度…':'正在自动查询原任务…'}</>:
          pending?<><RefreshCw size={17}/>查询原任务</>:
          checkpoint?<><Sparkles size={17}/>{scope?.fullScene?'修复并继续生成':'继续生成'}</>:
          <><Sparkles size={17}/>{owner==='guest'?(repair?'登录后修复':'登录后生成'):repair?'开始修复':draft.modify?'应用修改':is3d?'生成 3D 场景':'生成游戏'}</>}
      </button>
      {!watching && error && (!tooLarge || error!==capacityWarning) && <p className="pfsp-error" role="alert">{error}</p>}
      <p className="pfsp-hint">{watching?'完成后自动保存到本项目，查询进度不会重复扣费。':pending?(busy?'已保存任务编号，完成后自动更新。':'自动查询未成功，可手动查询原任务。'):
        checkpoint?'放弃草稿可编辑描述，原工程会保留。':
        target?'只允许修改 '+target+'，其他文件保持原样。':scope?.files.length?'只修改读取到的源码，修改后可撤销。':repair?'修复基于已应用的源码，编辑后请先点「应用并运行」。':draft.modify?'会将当前作品的工程数据发给模型，修改后可撤销。':
          free?'可在「源码」中查看和修改代码，运行时无需联网。':is3d?'生成可编辑的几何模型，原项目会保留。':'支持平台跳跃、迷宫寻宝和弹球消砖，自动搭配音乐与音效。'}</p>
    </div>
  </div>;
}
