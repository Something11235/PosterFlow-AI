import React, {useEffect, useRef, useState} from 'react';
import { ExternalLink, Maximize2, ChevronDown, ImagePlus, LoaderCircle, RefreshCw, Sparkles, X } from 'lucide-react';
import { chatRequest } from '../../lib/aiChat';
import { userCredits } from '../../lib/credits';
import { MODEL_GALLERY } from '../../lib/promptResources';
import { PromptEditor, PromptExamples } from './PromptExamples';
import {isFree,sourceOf} from '../../lib/spatial/free';
import { exampleProject, examples, inFreeWorkspace } from '../../lib/spatial/demos';
import { readReference } from '../../lib/spatial/projects';

const model='gpt-6.3-astra';
const utf8=text=>new TextEncoder().encode(text).length;

function Pricing({kind,draft,hasImage,admin}) {
  const [rates,setRates]=useState(null);
  useEffect(()=>{
    const controller=new AbortController();
    fetch('/api/chat/config',{signal:controller.signal}).then(r=>r.json()).then(data=>{
      const prices=data.models?.find(m=>m.id===model)?.credits_per_million;
      if(prices && data.studio?.[kind]) setRates({...data.studio[kind],...prices});
    }).catch(()=>{});
    return ()=>controller.abort();
  },[kind]);
  const size=rates && rates.input_overhead+utf8(draft.prompt.trim())+
    (draft.modify?utf8('\n当前作品数据：\n'+JSON.stringify(draft.project)):0)+(hasImage?rates.image_bound:0);
  const reserve=rates && Math.ceil((size*Math.max(rates.input,rates.cache_read,rates.cache_write||0)+
    rates.output_bound*rates.output)/100)/10000;
  return <details className="pfsp-price">
    <summary>GPT-6.3 Astra<span>{reserve>0?'预计预留 '+userCredits(reserve,admin)+' 积分':'按用量计费'}<ChevronDown size={13}/></span></summary>
    <p>使用平台积分，按实际 Token 用量结算，释放多余预留。{rates && '每百万 Token 输入 '+rates.input+'、输出 '+rates.output+'、缓存读取 '+rates.cache_read+'、写入 '+rates.cache_write+' 积分。'}</p>
  </details>;
}

export default function Generator({kind,text,GameTrial,owner,admin,authHeaders,onLogin,onAccountRefresh,notify,book,busy,setBusy,onCreated}) {
  const {draft,patch,finishGeneration}=book;
  const is3d=kind==='3d';
  const free=isFree(draft.project);
  const canModify=!free || !!sourceOf(draft.project);
  const showExamples=!inFreeWorkspace(draft);
  const ideas=examples[kind];
  const selection=useRef(0);
  useEffect(()=>{selection.current++;},[draft]);
  const [expanded,setExpanded]=useState(false);
  const [previous,setPrevious]=useState(null);
  const [reference,setReference]=useState(null);
  const [attaching,setAttaching]=useState(false);
  const [error,setError]=useState('');
  const [receiving,setReceiving]=useState(false);
  const active=useRef(true);
  const locked=useRef(false);
  const pending=draft.pending;
  const selected=ideas.find(idea=>idea.prompt===draft.prompt);
  const disabled=busy || !!pending;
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
    if(previous!==null){patch({prompt:previous});setPrevious(null);}
    else book.restoreExample?.();
  }
  function typePrompt(prompt) {
    selection.current++;
    patch({prompt});
    setPrevious(null);
  }
  async function attach(file) {
    if (!file) return;
    setError('');setAttaching(true);
    try {setReference(await readReference(file));}
    catch(e){setError(e.name==='InvalidStateError'?'图片无法解码，请重新选择。':e.message);}
    finally {setAttaching(false);}
  }
  async function generate() {
    if (locked.current || busy || attaching) return;
    if(owner==='guest'){onLogin(draft);return;}
    if(!pending && !draft.prompt.trim()) {text.current.focus();return;}
    locked.current=true;
    setError('');setBusy(true);setReceiving(false);
    const rid=pending||crypto.randomUUID();
    let submitted=!!pending;
    let requestDraft=draft;
    try {
      if(!pending) {
        // Persist the request id before sending. Returning to this project only
        // queries that id, even after a dropped connection or a page reload.
        requestDraft=await book.prepareGeneration(rid);
      }
      const body={model,reasoning_effort:'high',messages:[{role:'user',content:draft.prompt.trim()}],
        studio:{kind,...(free && showExamples?{demo:true}:{}),...(free?{format:draft.project.mode}:{}),...(draft.modify&&canModify?{base:draft.project}:{}),...(reference?{reference}:{})}};
      submitted=true;
      const result=await chatRequest(authHeaders,rid,pending?null:body,()=>{if(active.current)setReceiving(true);});
      if(!active.current) return;
      if(result.status==='succeeded' && result.reply) {
        const data=JSON.parse(result.reply);
        await finishGeneration(data,rid,requestDraft);
        setReference(null);
        setPrevious(null);
        const amount=result.billing?.charged_credits;
        notify((draft.modify?'已修改当前作品，可撤销':'已生成新作品')+(amount!=null?' · '+userCredits(amount,admin)+' 积分':''));
        onCreated(data.project);
      } else if (result.status==='failed') {
        patch({pending:null});
        const message={AI_CHAT_TIMEOUT:'本次生成超时。',AI_CHAT_RESULT_INVALID:'模型没有返回完整可用的工程，请简化要求后重试。',
          AI_CHAT_RESPONSE_INTERRUPTED:'模型响应中断。'}[result.error_code] || '本次生成失败。';
        setError(message+'预留积分已释放。');
      } else if(result.status==='succeeded') {
        patch({pending:null});setError('原任务的回复已过期，无法再恢复。');
      } else setError('原任务仍在生成，稍后可查询同一任务。');
    } catch(e) {
      if (!active.current) return;
      if(!submitted) setError('浏览器无法保存恢复编号。请允许本地存储或释放磁盘空间后再试，本次未发起生成。');
      else if(e.rejected && (!pending || e.code==='AI_CHAT_NOT_FOUND')) {
        patch({pending:null});setError(e.message);
      } else setError('暂时无法确认结果。请查询原任务，不会再次发起生成。');
    } finally {
      locked.current=false;
      if(active.current)setBusy(false);
      if(submitted)Promise.resolve(onAccountRefresh?.()).catch(()=>{});
    }
  }
  return <div className="pfsp-generator">
    {canModify && <div className="pfsp-segment" aria-label="生成方式">
      {[false,true].map(modify=><button type="button" key={String(modify)} disabled={disabled}
        aria-pressed={draft.modify===modify} onClick={()=>patch({modify})}>{modify?'修改当前':'生成新作品'}</button>)}
    </div>}
    <div className="pfsp-prompt-label"><label htmlFor={'pfsp-input-'+kind}>创作描述</label>
      {!disabled && <div className="pfsp-inline">
        {draft.prompt && <button type="button" onClick={()=>{setPrevious(draft.prompt);patch({prompt:''});}}>清空</button>}
        <button type="button" onClick={()=>setExpanded(true)}><Maximize2 size={13}/>展开编辑</button>
      </div>}
    </div>
    <div className="pfsp-composer">
      <textarea id={'pfsp-input-'+kind} ref={text} value={draft.prompt} disabled={disabled} maxLength={6000}
        placeholder={free?(draft.modify?'描述要修改的细节，AI 会保留其余内容…':is3d?
          '例如，做一座漂浮的机械天文台，黄铜行星沿椭圆轨道绕行，底部齿轮交错转动…':
          '例如，做一款俯视角塔防游戏。沿河岸建造炮塔，击退五波敌人，支持触屏和升级…'):draft.modify?(is3d?'想改变哪些部件、颜色或灯光？':'想调整地图、玩法、难度还是配乐？')
          :(is3d?'描述想要的 3D 场景、主体、材质和光线…':'描述玩法、主角、画风和配乐，例如轻快的像素音乐、清脆的拾取音效…')}
        onChange={e=>typePrompt(e.target.value)}/>
      <div className="pfsp-composer-meta">
        {reference ? <button type="button" disabled={disabled} onClick={()=>setReference(null)} aria-label="移除参考图"><img alt="参考图" src={reference}/>移除<X size={13}/></button> :
          <label className="pfsp-reference"><ImagePlus size={16}/>{attaching?'读取中…':'参考图'}<input type="file" disabled={disabled||attaching}
            accept="image/jpeg,image/png,image/webp" aria-label="添加参考图" onChange={e=>{attach(e.target.files?.[0]);e.target.value='';}}/></label>}
        <small>{draft.prompt.length} / 6000</small>
      </div>
    </div>
    {expanded && <PromptEditor value={draft.prompt} onChange={typePrompt} onClose={()=>setExpanded(false)}/>}
    {is3d && <a className="pfsp-gallery" href={MODEL_GALLERY.href} target="_blank" rel="noopener noreferrer">
      {MODEL_GALLERY.label}<ExternalLink size={13} aria-hidden="true"/>
    </a>}
    {!showExamples ? <p className="pfsp-hint">{is3d?'可自定义几何形状、材质、镜头和动画。使用内置 Three.js，无需安装软件。':
      '可自定义玩法、操作、计分和音效。生成单文件 HTML，支持离线试玩。'}</p> : <PromptExamples ideas={ideas} disabled={disabled} selected={selected} fill={fill}
      renderTrial={GameTrial && (idea=><GameTrial demo game={idea} notify={notify}/>)}
      undo={previous!==null || book.restoreExample ? undoFill : null} undoLabel={previous!==null?'撤回填充':'返回原项目'}/>}
    <div className="pfsp-submit">
      <Pricing key={free?draft.project.mode:kind} kind={free?draft.project.mode:kind} draft={draft} hasImage={!!reference} admin={admin}/>
      <button type="button" className="pfsp-main" disabled={busy||attaching||(!pending&&!draft.prompt.trim()&&owner!=='guest')} onClick={generate}>
        {busy?<><LoaderCircle className="pfsp-spin" size={18}/>{receiving?'正在构建作品…':'正在等待模型…'}</>:
          pending?<><RefreshCw size={17}/>查询原任务</>:
          <><Sparkles size={17}/>{owner==='guest'?'登录后生成':draft.modify?'应用修改':is3d?'生成 3D 场景':'生成游戏'}</>}
      </button>
      {error && <p className="pfsp-error" role="alert">{error}</p>}
      <p className="pfsp-hint">{pending?'已保存任务编号，返回本项目后可以继续查询。':
        draft.modify?'会将当前作品的工程数据发给模型，修改后可撤销。':
          free?'可在「源码」中查看和修改代码，运行时无需联网。':is3d?'生成可编辑的几何模型，原项目会保留。':'支持平台跳跃、迷宫寻宝和弹球消砖，自动搭配音乐与音效。'}</p>
    </div>
  </div>;
}
