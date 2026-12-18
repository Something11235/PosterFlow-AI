import React,{useCallback,useEffect,useRef,useState} from 'react';
import {Box,CodeXml,Copy,Crosshair,FileUp,Gamepad2,Maximize2,Play,RotateCcw,Sparkles,Square} from 'lucide-react';
import {checkFreeProject,sourceOf,sourceProject} from '../../lib/spatial/free';
import {framePermissions,frameSandbox,previewPage} from '../../lib/spatial/previewPage';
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

export default function FreeView({data,title,api,busy,locked,autoRun,onPrompt,onImport,onCode,publicView=false,demo=false,cover}) {
  const three=data.mode==='three',hasSource=!!sourceOf(data);
  const root=useRef(null),frame=useRef(null);
  const [run,setRun]=useState(null);
  const [error,setError]=useState('');
  const [ready,setReady]=useState(false);
  const [loading,setLoading]=useState(false);
  const revision=useRef(0);
  const invalidate=useCallback(()=>{revision.current++;},[]);
  const stop=useCallback(()=>{
    invalidate();
    setRun(null);setError('');setReady(false);setLoading(false);
  },[invalidate]);
  const start=useCallback(async()=>{
    stop();
    const id=revision.current;
    setLoading(true);
    try{
      const page=await previewPage(data);
      if(id===revision.current)setRun({page,id,data});
    } catch(e) {
      if(id===revision.current){setError(e.message);setLoading(false);}
    }
  },[data,stop]);
  useEffect(()=>{
    if(autoRun)start();else stop();
    return invalidate;
  },[autoRun,start,stop,invalidate]);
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
      }else if(event.data?.event==='pf-preview-loaded'){
        setReady(true);setLoading(false);
      }
    }
    window.addEventListener('message',receive);
    return ()=>window.removeEventListener('message',receive);
  },[stop]);
  useEffect(()=>{
    api.current={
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
  },[api,three,title]);
  const Icon=three?Box:Gamepad2;
  const running=run && run.data===data;
  const runText=three?'运行场景':'开始试玩';
  return <section className={'pfsp-view pfsp-free'+(demo?' pfsp-demo-preview':'')+(publicView?' pfsp-public':'')} ref={root}>
    {running && <div className="pfsp-runbar">
      <strong>{three?'Three.js':'HTML 游戏'}</strong>
      <div className="pfsp-inline">
        {three && <Tool icon={Crosshair} label="重置视角" onClick={()=>requestFrame(frame.current?.contentWindow,'reset').catch(e=>setError(e.message))}/>}
        <Tool icon={RotateCcw} label="重新运行" onClick={start}>重新运行</Tool>
        <Tool icon={Square} label="停止运行" onClick={stop}>停止</Tool>
        <Fullscreen target={root}/>
      </div>
    </div>}
    {running ? <iframe key={run.id} ref={frame} title={three?'Three.js 场景预览':'HTML 游戏试玩'}
      sandbox={frameSandbox} referrerPolicy="no-referrer" allow={framePermissions} srcDoc={run.page}
      onLoad={()=>{setLoading(false);setReady(true);}}/> :
      <div className="pfsp-free-empty">
        {cover && <img src={cover} alt="" />}
        <Icon size={58} strokeWidth={1.4} aria-hidden="true"/>
        <h2>{busy?'正在创作…':hasSource?title:three?'从一个想法搭建 3D 世界':'你想做一款什么游戏？'}</h2>
        <p>{busy?'作品完成后即可在这里预览。':locked?'请在「AI 创作」中查询原任务。':hasSource?
          (publicView?'作品将在隔离窗口中运行，请勿输入个人信息。':three?'拖动旋转视角，滚轮缩放，也可以继续用 AI 修改。':'点击试玩，或通过 AI 对话继续修改规则、画面和声音。'):
          (three?'描述场景、光线和动态效果，AI 将编写 Three.js 场景。':'玩法由你决定，AI 将编写可以直接试玩的网页游戏。')}</p>
        {error && <p className="pfsp-error" role="alert">运行出错 · {error}</p>}
        {hasSource?<div className="pfsp-inline">
          <button type="button" className="pfsp-main" disabled={loading} onClick={start}><Play size={16}/>{loading?'正在加载…':runText}</button>
          {!publicView && <button type="button" onClick={onCode}><CodeXml size={16}/>查看源码</button>}
        </div>:!locked && <div className="pfsp-inline">
          <button type="button" className="pfsp-main" onClick={onPrompt}><Sparkles size={16}/>填写创作描述</button>
          <button type="button" onClick={onImport}><FileUp size={16}/>导入{three?'场景':' HTML'}</button>
        </div>}
      </div>}
    {running && <small>{!ready?'正在加载…':three?'拖动旋转 · 滚轮缩放 · 右键平移':'点击游戏区域开始操作'} · 隔离运行</small>}
  </section>;
}

export function SourceEditor({kind,data,apply,locked,notify}) {
  const original=sourceOf(data);
  const [source,setSource]=useState(original);
  const [error,setError]=useState('');
  const [expanded,setExpanded]=useState(false);
  useEffect(()=>{setSource(original);setError('');},[original]);
  function commit(){
    try {
      const project=checkFreeProject(kind,sourceProject(kind,source));
      if(apply(project)){setError('');setExpanded(false);}
    } catch(e){setError(e.message);}
  }
  const label=kind==='3d'?'Three.js 源码':'HTML 源码';
  const form=<div className="pfsp-source-editor">
    <div className="pfsp-inline">
      {!expanded && <button type="button" onClick={()=>setExpanded(true)}><Maximize2 size={14}/>展开编辑</button>}
      <button type="button" disabled={!source} onClick={async()=>{
        try{await navigator.clipboard.writeText(source);notify('已复制源码。');}
        catch{setError('浏览器无法访问剪贴板，请手动复制。');}
      }}><Copy size={14}/>复制源码</button>
    </div>
    <textarea spellCheck={false} aria-label={label} disabled={locked} value={source}
      placeholder={kind==='3d'?'在这里粘贴场景代码，直接使用 THREE、scene、camera、renderer、controls 和 animate(fn)。':'在这里粘贴包含样式和脚本的完整 HTML 文件。'}
      onChange={e=>{setSource(e.target.value);setError('');}}/>
    {error && <p role="alert" className="pfsp-error">{error}</p>}
    <div className="pfsp-inline">
      <button type="button" disabled={source===original} onClick={()=>{setSource(original);setError('');}}>还原</button>
      <button type="button" className="pfsp-main" disabled={!source.trim()||locked} onClick={commit}><Play size={15}/>应用并运行</button>
    </div>
    <p className="pfsp-hint">点击「应用并运行」后保存修改。只运行你信任的源码。</p>
  </div>;
  return expanded?<Sheet title={label} onClose={()=>setExpanded(false)}>{form}</Sheet>:form;
}
