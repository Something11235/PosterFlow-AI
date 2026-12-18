import React, {useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {ArrowUpRight, Box, Camera, Download, FileCode2, Lightbulb, Orbit, Palette, X} from 'lucide-react';
import ChatWorkspace from '../ChatWorkspace';
import {blenderContext, blenderDownload, blenderHistoryKey, downloadGlb} from '../../lib/spatial/blender';
import './blender.css';

const examples = [
  [Lightbulb, '给场景布光', '我已把 GLB 导入 Blender。请根据场景设计一组有层次的灯光，告诉我每盏灯的类型、摆放位置、颜色和功率，以及如何检查效果。'],
  [Palette, '找回模型颜色', '导入 GLB 后，模型在 Blender 里看上去是灰的。请从材质预览、顶点色、着色器连接开始，逐步帮我排查，保留原有材质。'],
  [Camera, '设置环绕镜头', '如何在 Blender 里给导入的模型添加一台相机，让它在 6 秒内平滑环绕主体一周？请给出适合新手的操作步骤和预览方法。'],
  [FileCode2, '生成 Python 脚本', '请生成一个 Blender Python 脚本，基于已导入网格的世界包围盒自动构图，新增一台相机和三点布光。保留原场景，避免重复运行时重复创建对象，并在注释中说明如何预览。', 'py']
];

function LocalGuide({api, draft, count}) {
  const free=draft.project.mode==='three';
  const frame=useRef(null);
  const [preview,setPreview]=useState('');
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  useEffect(()=>{
    if (!count) { setPreview(''); return; }
    // Match the actual card aspect ratio so wide and tall models both fit.
    let timer,live=true;
    const observer=new ResizeObserver(([{contentRect:{width,height}}])=>{
      clearTimeout(timer);
      if (!width || !height) return;
      timer=setTimeout(async()=>{
        try {const canvas=await api.current?.capture(768,Math.round(768*height/width));if(live)setPreview(canvas?.toDataURL('image/webp'));}
        catch { if(live)setPreview(''); }
      },80);
    });
    observer.observe(frame.current);
    return ()=>{ live=false;clearTimeout(timer); observer.disconnect(); };
  },[api,count,draft.project]);
  async function save() {
    setSaving(true); setError('');
    try { await downloadGlb(draft,api.current); }
    catch (e) { setError(e.message || '导出失败，请重试。'); }
    finally { setSaving(false); }
  }
  return <section className="pfbl-guide" aria-label="本地 Blender 使用指南">
    <figure ref={frame}>
      {preview ? <img src={preview} alt=""/> : <Box size={40}/>}
      <figcaption><strong>{draft.title}</strong><span>{free?'Three.js 场景':count+' 个可见部件'}</span></figcaption>
    </figure>
    <ol>
      <li><h3>安装 Blender</h3>
        <p>在电脑上选择 Windows、macOS 或 Linux 版本。已安装可跳过。</p>
        <a href={blenderDownload} target="_blank" rel="noopener noreferrer">官网下载 Blender <ArrowUpRight size={16}/></a>
      </li>
      <li><h3>下载当前模型</h3>
        <p>{free?'请先运行场景。GLB 可保留兼容的可见模型和材质，脚本动画和自定义着色器需要在 Blender 里重建。':count ? '保留可见部件、材质与动画。网页灯光、背景和相机不会导出。' : '场景为空或部件已隐藏，请先添加或显示部件。'}</p>
        <button type="button" onClick={save} disabled={!count || saving}><Download size={16}/>{saving?'正在导出…':'导出当前模型 · GLB'}</button>
        {error && <p role="alert">{error}</p>}
      </li>
      <li><h3>在 Blender 中打开</h3>
        <p>选择「文件 → 导入 → glTF 2.0」，打开 .glb 文件。切换到「材质预览」查看颜色，编辑后另存为 .blend。</p>
      </li>
    </ol>
    <details><summary>如何使用助手生成的 .py 脚本？</summary>
      <p>先备份工程。在 Blender 的「脚本 / Scripting」工作区，用文本编辑器打开下载的 .py 文件。逐行检查并确认可信后，再点「运行脚本」。网页不会自动执行脚本。</p>
    </details>
  </section>;
}

export default function BlenderAssistant({draft,api,owner,open,onClose,onLogin,initial,...service}) {
  const modal=useRef(null);
  const [chat,setChat]=useState(!!initial);
  const [include,setInclude]=useState(initial?.include ?? true);
  const {project}=draft;
  const count=project.mode==='three'?Number(!!project.code):project.objects.filter(o=>!o.hidden).length;
  const context=useMemo(()=>blenderContext(project,include),[project,include]);
  useLayoutEffect(()=>{
    const el=modal.current;
    if (open) el.showModal();
    return ()=>el.close();
  },[open]);
  const assistant={
    kind:'blender', historyKey:blenderHistoryKey(owner,draft.id), context, initial,
    placeholder:'描述你想在 Blender 里完成的操作…',
    welcome:fill=><div className="pfbl-welcome">
      <h3>想在 Blender 里做什么？</h3>
      <p>选择一个问题开始，或写下你的需求。助手可以给出操作步骤，也能生成可下载的 .py 脚本。</p>
      <div>{examples.map(([Icon,label,text,format])=>
        <button type="button" key={label} onClick={()=>fill(text,format)}>
          <Icon/>{label}<ArrowUpRight/>
        </button>)}</div>
    </div>,
    controls:({custom,disabled,format})=><>
      {format==='py' && <small className="pfbl-script-note">请先备份工程，检查脚本后再在本机运行。</small>}
      <div className="pfbl-controls">
        {project.mode!=='three' && count>0 && <label title="仅附上可见部件的名称、形状、材质、变换、动画与环境参数">
          <input type="checkbox" disabled={disabled} checked={include} onChange={e=>setInclude(e.target.checked)}/>
          附上场景摘要 · {count} 个部件</label>}
        <small>{custom?'使用自定义 API':'发送后按 AI 对话用量计费'}</small>
      </div>
    </>
  };
  return createPortal(<dialog ref={modal} className="pfbl" aria-labelledby="pfbl-title"
    onCancel={e=>{if(e.target===e.currentTarget){e.preventDefault();onClose();}}}
    onClick={e=>{if(e.target===e.currentTarget)onClose();}}>
    <div className="pfbl-frame" data-panel={chat?'chat':'guide'}>
      <header className="pfbl-top">
        <Orbit size={22}/><h2 id="pfbl-title">Blender AI 助手</h2>
        <button type="button" aria-label="关闭 Blender AI 助手" onClick={onClose}><X size={19}/></button>
      </header>
      <div className="pfbl-tabs">
        <button type="button" aria-pressed={!chat} onClick={()=>setChat(false)}>安装与导出</button>
        <button type="button" aria-pressed={chat} onClick={()=>setChat(true)}>问 AI 助手</button>
      </div>
      <div className="pfbl-main">
        {open && <LocalGuide api={api} draft={draft} count={count}/>}
        <ChatWorkspace {...service} owner={owner} signedIn={owner!=='guest'} assistant={assistant}
          onLogin={values=>onLogin({...values,include})}/>
      </div>
    </div>
  </dialog>,document.body);
}
