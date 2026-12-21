import React,{useCallback,useEffect,useRef,useState} from 'react';
import {Box,CodeXml,Copy,Crosshair,FileUp,Gamepad2,Maximize2,Play,RotateCcw,Sparkles,Square} from 'lucide-react';
import {sourceOf} from '../../lib/spatial/free';
import {bundleGame} from '../../lib/spatial/gameFiles';
import {framePermissions,frameSandbox,loadSizedFrame,previewPage,prepareSceneSource,isHtmlScene} from '../../lib/spatial/previewPage';
import {Fullscreen,Sheet,Tool} from './Ui';
import './free.css';

function requestFrame(frame,cmd) {
  return new Promise((resolve,reject)=>{
    if(!frame)throw new Error('请先运行作品。');
    const {port1,port2}=new MessageChannel();
    const timer=setTimeout(()=>{port1.close();reject(new Error('预览没有响应，请重新运行。'));},cmd==='glb'?25000:4000);
    port1.onmessage=({data})=>{
      clearTimeout(timer);
      port1.close();
      if(typeof data?.error==='string')reject(new Error(data.error.slice(0,180)));
      else resolve(data?.value);
    };
    frame.postMessage(cmd,'*',[port2]);
  });
}

async function capture(frame,width,height) {
  const file=await requestFrame(frame,'cover');
  if(!(file instanceof Blob) || file.type!=='image/png'||file.size>4*1024*1024)throw new Error('无法读取作品封面。');
  const source=await createImageBitmap(file);
  const canvas=document.createElement('canvas');
  canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext('2d');
  const scale=Math.max(width/source.width,height/source.height);
  const w=source.width*scale,h=source.height*scale;
  ctx.drawImage(source,(width-w)/2,(height-h)/2,w,h);
  source.close();
  return canvas;
}

// DOM games may have no canvas. Generate a local title card without reading their DOM.
function titleCard(title,width,height) {
  const canvas=document.createElement('canvas');
  canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext('2d');
  ctx.scale(width/640,height/384);
  const gradient=ctx.createLinearGradient(0,0,640,384);
  gradient.addColorStop(0,'#17385a');gradient.addColorStop(.62,'#414697');gradient.addColorStop(1,'#14797b');
  ctx.fillStyle=gradient;ctx.fillRect(0,0,640,384);
  ctx.fillStyle='#d7eaff55';
  for(let x=16;x<640;x+=24)for(let y=11;y<384;y+=24)ctx.fillRect(x,y,1,1);
  ctx.fillStyle='#9fffe6';ctx.font='bold 22px sans-serif';ctx.fillText('HTML   /   GAME',42,129);
  ctx.fillStyle='white';ctx.font='bold 56px sans-serif';ctx.fillText(title,40,218,560);
  ctx.font='20px sans-serif';ctx.fillText('▶   点击试玩',44,298);
  return canvas;
}

export default function FreeView({kind,data,title,api,busy,locked,resumable,autoRun,onPrompt,onImport,onCode,onRepair,onInspect,publicView=false,demo=false,cover}) {
  const scene=kind==='3d' || data.mode==='three';
  const three=data.mode==='three',hasSource=!!sourceOf(data);
  const standalone=scene && !three;
  const root=useRef(null),frame=useRef(null);
  const [run,setRun]=useState(null);
  const [location,setLocation]=useState(null);
  const [error,setError]=useState('');
  const [ready,setReady]=useState(false);
  const [loading,setLoading]=useState(false);
  const revision=useRef(0);
  const invalidate=useCallback(()=>{revision.current++;},[]);
  const stop=useCallback(()=>{
    invalidate();
    setRun(null);setError('');setLocation(null);setReady(false);setLoading(false);
  },[invalidate]);
  const start=useCallback(async()=>{
    stop();
    const id=revision.current;
    setLoading(true);
    try{
      const page=await previewPage(data,kind);
      if(id===revision.current)setRun({page,id,data});
    } catch(e) {
      if(id===revision.current){setError(e.message);setLoading(false);}
    }
  },[data,kind,stop]);
  useEffect(()=>{
    if(autoRun)start();else stop();
    return invalidate;
  },[autoRun,start,stop,invalidate]);
  useEffect(()=>{
    if(standalone && run && run.data===data && frame.current)return loadSizedFrame(frame.current,run.page);
  },[standalone,run,data]);
  useEffect(()=>{
    const view=root.current;
    if(!run || !view || publicView || !matchMedia('(max-width:1023px)').matches)return;
    if(demo){
      view.scrollIntoView({block:'start',behavior:'instant'});
      return;
    }
    const studio=view.closest('.pfsp');
    if(studio && view.getBoundingClientRect().bottom-studio.getBoundingClientRect().top<=innerHeight-68)
      studio.scrollIntoView({block:'start'});
    else view.scrollIntoView({block:'center'});
  },[run,publicView,demo]);
  useEffect(()=>{
    function receive(event){
      if(!frame.current || event.source!==frame.current.contentWindow || event.origin!=='null')return;
      if(event.data?.event==='pf-preview-error'){
        const message=event.data.message;
        stop();setError(typeof message==='string'?message.slice(0,300):'运行失败');
        const {line,column}=event.data;
        if(data.files) {
          setLocation(bundleGame(data).locate(line,column));
          return;
        }
        const row=Number.isSafeInteger(line) && line>0 && sourceOf(data).split(/\r\n?|\n/)[line-1];
        if(typeof row==='string')setLocation({line,column:Number.isSafeInteger(column)&&column>0&&column<=row.length+1?column:0});
      }else if(event.data?.event==='pf-preview-loaded'){
        setReady(true);setLoading(false);
      }
    }
    window.addEventListener('message',receive);
    return ()=>window.removeEventListener('message',receive);
  },[stop,data]);
  useEffect(()=>{
    api.current={
      run:start,
      capture:async(w,h)=>{
        try{return await capture(frame.current?.contentWindow,w,h);}
        catch(e){if(three)throw e;return titleCard(title,w,h);}
      },
      async exportAsset(type){
        const result=await requestFrame(frame.current?.contentWindow,type);
        if(type==='png' && result instanceof Blob && result.type==='image/png' && result.size<32*1024*1024)return result;
        if(type==='glb' && result instanceof ArrayBuffer && result.byteLength>=20 && result.byteLength<=64*1024*1024) {
          const header=new DataView(result);
          if(header.getUint32(0,true)===0x46546c67 && header.getUint32(4,true)===2 && header.getUint32(8,true)===result.byteLength)
            return new Blob([result],{type:'model/gltf-binary'});
        }
        throw new Error('导出内容无效或过大，请简化场景再试。');
      },
    };
    return ()=>{api.current=null;};
  },[api,three,title,start]);
  const Icon=scene?Box:Gamepad2;
  const running=run && run.data===data;
  const runText=scene?'运行场景':'开始试玩';
  return <section className={'pfsp-view pfsp-free'+(demo?' pfsp-demo-preview':'')+(publicView?' pfsp-public':'')} ref={root}>
    {running && <div className="pfsp-runbar">
      <strong>{three?'Three.js':scene?'HTML 场景':'HTML 游戏'}</strong>
      <div className="pfsp-inline">
        {three && <Tool icon={Crosshair} label="重置视角" onClick={()=>requestFrame(frame.current?.contentWindow,'reset').catch(e=>setError(e.message))}/>}
        <Tool icon={RotateCcw} label="重新运行" onClick={start}>重新运行</Tool>
        <Tool icon={Square} label="停止运行" onClick={stop}>停止</Tool>
        <Fullscreen target={root}/>
      </div>
    </div>}
    {running ? <iframe key={run.id} ref={frame} title={three?'Three.js 场景预览':scene?'HTML 场景预览':'HTML 游戏试玩'}
      sandbox={frameSandbox} referrerPolicy="no-referrer" allow={framePermissions} srcDoc={standalone?undefined:run.page}
      onLoad={event=>{if(event.currentTarget.hasAttribute('srcdoc')){setLoading(false);setReady(true);}}}/> :
      <div className="pfsp-free-empty">
        {cover && <img src={cover} alt="" />}
        <Icon size={58} strokeWidth={1.4} aria-hidden="true"/>
        <h2>{busy?'正在创作…':hasSource?title:onInspect?'已保留阶段草稿':resumable?'作品尚未完成':three?'从一个想法搭建 3D 世界':'你想做一款什么游戏？'}</h2>
        <p>{busy?'作品完成后即可在这里预览。':resumable?(hasSource?'这里仍是原版本。':'')+(onInspect?'先在本机检查源码。检查通过后，可以另存副本并运行。':'可从阶段草稿继续生成。'):
          locked?'请在「'+(scene?'AI 建模':'AI 创作')+'」中查询原任务。':hasSource?
          (publicView?'作品将在隔离窗口中运行，请勿输入个人信息。':three?'拖动旋转视角，滚轮缩放，也可以继续用 AI 修改。':scene?'独立 HTML 场景，按网页内的方式交互。':'点击试玩，或通过 AI 对话继续修改规则、画面和声音。'):
          (three?'描述场景、光线和动态效果，AI 将编写 Three.js 场景。':'玩法由你决定，AI 将编写可以直接试玩的网页游戏。')}</p>
        {error && <p className="pfsp-error" role="alert">运行出错{location?.file && ' · '+location.file}{location && ' · 第 '+location.line+' 行'+(location.column?'，第 '+location.column+' 列':'')} · {error}</p>}
        {onInspect && !hasSource && <button type="button" className="pfsp-main" onClick={onInspect}><CodeXml size={16}/>查看阶段草稿</button>}
        {hasSource?<div className="pfsp-inline">
          <button type="button" className="pfsp-main" disabled={loading} onClick={start}><Play size={16}/>{loading?'正在加载…':runText}</button>
          {!publicView && <button type="button" onClick={()=>onCode(location)}><CodeXml size={16}/>{location?'定位源码':'查看源码'}</button>}
          {!publicView && error && onRepair && <button type="button" disabled={locked} onClick={()=>onRepair(error,location)}><Sparkles size={16}/>让 AI 修复</button>}
        </div>:!locked && <div className="pfsp-inline">
          <button type="button" className="pfsp-main" onClick={onPrompt}><Sparkles size={16}/>填写创作描述</button>
          <button type="button" onClick={onImport}><FileUp size={16}/>导入{three?'场景':'游戏工程'}</button>
        </div>}
      </div>}
    {running && <small>{!ready?'正在加载…':three?'拖动旋转 · 滚轮缩放 · 右键平移':scene?'HTML 场景':'点击游戏区域开始操作'} · 隔离运行</small>}
  </section>;
}

export function SceneSourceEditor({data,apply,locked,notify,editorRef}) {
  const original=sourceOf(data);
  const [source,setSource]=useState(original);
  const [error,setError]=useState('');
  const [expanded,setExpanded]=useState(false);
  const [preparing,setPreparing]=useState(false);
  const revision=useRef(0);
  const invalidate=useCallback(()=>{revision.current++;},[]);
  useEffect(()=>{
    setSource(original);setError('');setPreparing(false);
    return invalidate;
  },[original,invalidate]);
  async function commit(){
    if(locked || preparing)return;
    const id=++revision.current;
    setPreparing(true);
    try {
      const project=await prepareSceneSource(source);
      if(revision.current!==id || !editorRef.current?.isConnected || editorRef.current.disabled)return;
      if(apply(project)){setError('');setExpanded(false);}
    } catch(e){if(id===revision.current)setError(e.message);}
    finally {if(id===revision.current)setPreparing(false);}
  }
  const html=isHtmlScene(source);
  const label=data.mode==='html'?'HTML 场景源码':'Three.js 源码';
  const form=<div className="pfsp-source-editor">
    <div className="pfsp-inline">
      {!expanded && <button type="button" onClick={()=>setExpanded(true)}><Maximize2 size={14}/>展开编辑</button>}
      <button type="button" disabled={!source} onClick={async()=>{
        try{await navigator.clipboard.writeText(source);notify('已复制源码。');}
        catch{setError('浏览器无法访问剪贴板，请手动复制。');}
      }}><Copy size={14}/>复制源码</button>
    </div>
    <textarea ref={editorRef} spellCheck={false} aria-label={label} disabled={locked} readOnly={preparing} value={source}
      placeholder="粘贴完整 HTML 网页或 Three.js 场景脚本，自动识别格式。"
      onChange={e=>{setSource(e.target.value);setError('');}}/>
    {error && <p role="alert" className="pfsp-error">{error}</p>}
    <div className="pfsp-inline">
      <button type="button" disabled={source===original||preparing} onClick={()=>{setSource(original);setError('');}}>还原</button>
      <button type="button" className="pfsp-main" disabled={!source.trim()||locked||preparing} onClick={commit}><Play size={15}/>{preparing?'正在检查…':'应用并运行'}</button>
    </div>
    <p className="pfsp-hint">{html?'已识别 HTML 场景，内置 Three.js 和 OrbitControls。请内嵌其他脚本和资源。':
      '支持完整 HTML 或场景脚本。脚本可直接使用 THREE、scene、camera、renderer、controls 和 animate。'}只运行你信任的源码。</p>
  </div>;
  return expanded?<Sheet title={label} onClose={()=>setExpanded(false)}>{form}</Sheet>:form;
}
