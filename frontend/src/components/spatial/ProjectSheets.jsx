import React, {useCallback, useRef, useState} from 'react';
import {ArrowUpRight, Box, Check, Copy, FileArchive, FileJson, FileUp, FolderOpen, Image, LoaderCircle, LockKeyhole, Plus, Trash2} from 'lucide-react';
import {blankProject, downloadBlob, exportFile, importFile, newProject, projectTitle, checkProject} from '../../lib/spatial/projects';
import {blenderDownload,downloadGlb} from '../../lib/spatial/blender';
import {isFree,sourceOf,checkFreeProject} from '../../lib/spatial/free';
import {maxGameFiles,projectJsonLimit,projectPageLimit,sourceCapacity} from '../../lib/spatial/source';
import {checkpointOf} from '../../lib/spatial/generation';
import {offlinePage,previewPage,prepareSceneSource,restoreProject} from '../../lib/spatial/previewPage';
import {isBlankGame} from '../../lib/spatial/game';
import {exampleProject, inFreeWorkspace, isSiteDemo, siteDemos} from '../../lib/spatial/demos';
import {Sheet,Tool} from './Ui';

export function ProjectLibrary({kind,jobs,recovery,book,onClose,notify,importOnly,onExample}) {
  const [ask,setAsk]=useState(null);
  const [error,setError]=useState('');
  const file=useRef(null);
  const is3d=kind==='3d';
  const {draft,list,open,remove}=book;
  const free=inFreeWorkspace(draft);
  const personal=list.filter(item=>!isSiteDemo(kind,item.id));
  function switchTo(item){open(item);onClose();}
  async function showDemo(idea,button){
    try{
      const entry=await exampleProject(kind,idea);
      if(button.isConnected){switchTo(entry);onExample(entry.project);}
    }catch{setError('示例未加载，请稍后重试。');}
  }
  async function read(entries) {
    const [entry]=entries;
    if(!entry)return;
    try {
      if(!is3d && (entries.length>1 || /\.(zip|js|css)$/i.test(entry.name))){
        const {importGameSources}=await import('../../lib/spatial/gameArchive');
        const project=await importGameSources(entries);
        const name=entries.length===1?entry.name.replace(/\.zip$/i,''):'导入的游戏';
        switchTo({...newProject(kind,name,project),modify:true});
      } else if(/\.json$/i.test(entry.name)){
        if(entry.size>projectJsonLimit)throw new Error('请选择 3 MiB 以内的 JSON 工程。');
        switchTo(importFile(kind,await entry.text()));
      } else {
        if(entry.size>projectPageLimit)throw new Error('请选择 16 MiB 以内的网页或脚本。');
        const text=await entry.text();
        const project=is3d?await prepareSceneSource(text):checkFreeProject(kind,restoreProject(text,kind));
        switchTo({...newProject(kind,entry.name.replace(/\.[^.]+$/,''),project),modify:true});
      }
    } catch(e){setError(e instanceof SyntaxError?'文件格式无效，请选择导出的 JSON 工程。':e.message);}
  }
  function duplicate(item) {
    switchTo({...newProject(kind,item.title.slice(0,30)+' · 副本',item.project,item.source),prompt:item.prompt,demo:item.demo,effort:item.effort,modify:!isFree(item.project)||!!sourceOf(item.project)});
    notify('已打开副本。');
  }
  const picker=<input ref={file} type="file" aria-label="从本地导入工程" multiple={!is3d} accept={is3d?'.json,.js,.html,.htm':'.json,.html,.htm,.zip,.js,.css'} hidden
    onChange={e=>{read(Array.from(e.target.files));e.target.value='';}}/>;
  if(importOnly)return <Sheet title="导入工程" onClose={onClose}>
    <p className="pfsp-hint">{is3d?'可导入完整 HTML 网页、Three.js 场景脚本（.js）或 JSON 工程。':'可导入离线 HTML、源码 ZIP 或本站 JSON 工程。也可同时选择同一目录的 index.html 和它引用的 .js、.css 文件。'}
      {!is3d && '含入口最多 '+maxGameFiles+' 个文件，'}源码合计最多 {sourceCapacity}。导入后保存为独立项目，点击运行后才执行。</p>
    <div className="pfsp-files">{picker}<button type="button" className="pfsp-main" onClick={()=>file.current.click()}><FileUp size={16}/>选择文件</button></div>
    {error && <p className="pfsp-error" role="alert">{error}</p>}
  </Sheet>;
  return <Sheet title="我的项目" onClose={onClose}>
    <div className="pfsp-files">
      <button className="pfsp-main" type="button" onClick={()=>switchTo(blankProject(kind,free))}>
        <Plus size={16}/>{is3d?'新建空白场景':'新建游戏'}</button>
      <button type="button" onClick={()=>file.current.click()}><FileUp size={16}/>导入工程</button>
      {picker}
    </div>
    {error && <p className="pfsp-error" role="alert">{error}</p>}
    <section className="pfsp-demo-shelf" aria-label="内置 Demo">
      <h3><LockKeyhole size={14}/>内置 Demo <small>保留原版，修改时自动另存副本</small></h3>
      <div>{siteDemos[kind].map(item=>
        <button key={item.id} type="button" onClick={e=>showDemo(item.idea,e.currentTarget)} aria-current={draft.id===item.id}>
          <span>{item.title}</span>
          {draft.id===item.id?<Check size={16}/>:<ArrowUpRight size={16}/>}
        </button>)}</div>
    </section>
    <h3>个人项目 · {personal.length}</h3>
    <p className="pfsp-hint">仅保存在当前浏览器。换设备或清除网站数据前，请先导出工程。</p>
    {jobs.size>0 && <p className="pfsp-hint">有 {jobs.size} 个项目正在处理。可以新建或切换项目，请保持此页面打开。</p>}
    <div className="pfsp-library">{personal.map(item=><div key={item.id} className="pfsp-file">
      <button type="button" onClick={()=>switchTo(item)} aria-current={draft.id===item.id}>
        {jobs.has(item.id)?<LoaderCircle className="pfsp-spin" size={17}/>:draft.id===item.id?<Check size={17}/>:<FolderOpen size={17}/>}
        <span>{item.title}
          {jobs.has(item.id) && <b className="pfsp-file-progress">{jobs.get(item.id).phase==='query'?'查询中':item.segments?.number>1?'续写第 '+item.segments.number+' 段':'生成中'}</b>}
          {(jobs.has(item.id)||item.pending) && <small>{(item.repair?item.repairPrompt:item.prompt)?.slice(0,32)}</small>}
          {item.pending && !jobs.has(item.id) && <b className="pfsp-file-progress">{recovery.get(item.pending)==='processing'?'生成中':recovery.get(item.pending)==='manual'?'待确认':'自动查询中'}</b>}
          {!item.pending && !jobs.has(item.id) && item.tasks?.length>0 && <b className="pfsp-file-progress">{item.tasks[0].status==='completed'?'已完成':checkpointOf(item)?'可续写':'生成失败'}</b>}
          <small>{inFreeWorkspace(item)?'自由创作':'灵感 Demo'} · {item.project.files && (item.project.files.length+1)+' 个文件 · '}{item.gameEdit?'编辑草稿 · ':''}{checkpointOf(item)?'阶段草稿 · ':!is3d && !isFree(item.project) && isBlankGame(item.project)?'空白关卡 · ':''}{new Date(item.updated).toLocaleString('zh-CN')}</small></span>
      </button>
      {ask===item.id && !jobs.has(item.id) && !item.pending?<div className="pfsp-inline">
        <button type="button" onClick={()=>setAsk(null)}>取消</button>
        <button type="button" className="pfsp-danger" onClick={async()=>{
          try {await remove(item.id);setAsk(null);} catch {setError('本地删除失败，请重试。');}
        }}>确认删除</button>
      </div>:<>
        <Tool icon={Copy} label={'复制 '+item.title} onClick={()=>duplicate(item)}/>
        <Tool icon={Trash2} label={'删除 '+item.title} disabled={jobs.has(item.id)||!!item.pending} onClick={()=>setAsk(item.id)}/>
      </>}
    </div>)}</div>
  </Sheet>;
}

export function RenameSheet({draft,patch,onClose}) {
  const [name,setName]=useState(draft.title);
  const selectName=useCallback(node=>node?.select(),[]);
  const valid=name.trim() && projectTitle(name)===name.trim();
  return <Sheet title="项目名称" onClose={onClose}><form className="pfsp-rename" onSubmit={e=>{
    e.preventDefault();
    if(valid){patch({title:name.trim()});onClose();}
  }}>
    <input ref={selectName} maxLength={36} required aria-label="输入项目名称" value={name} onChange={e=>setName(e.target.value)}/>
    <button className="pfsp-main" disabled={!valid}>保存</button>
  </form></Sheet>;
}

export function ExportSheet({draft,kind,api,onClose,gameExports}) {
  const [saving,setSaving]=useState('');
  const [error,setError]=useState('');
  const is3d=kind==='3d';
  const free=isFree(draft.project);
  const htmlScene=is3d && draft.project.mode==='html';
  const options=free ? [
    ['html',FileJson,is3d?'离线场景 · HTML':'离线游戏 · HTML',is3d?'包含 Three.js 运行环境，可离线交互。':'自动打包成一个网页，双击即可离线试玩。重新导入可继续编辑。'],
    ...(draft.project.files?[['zip',FileArchive,'分文件源码 · ZIP','包含 index.html 和全部脚本、样式，解压后可在本地编辑。']]:[]),
    ...(is3d?[
      ...(!htmlScene?[['glb',Box,'三维模型 · GLB','先运行场景。导出当前可见模型，不包含脚本动画和自定义着色器。']]:[]),
      ['png',Image,'当前视角 · PNG','先运行场景，保存当前画面。'],
    ]:[]),
  ] : is3d ? [
    ['glb',Box,'三维模型 · GLB','包含可见部件、颜色、材质与动画，可导入 Blender。'],
    ['png',Image,'高清效果图 · PNG','按当前角度导出完整模型，隐藏编辑工具。'],
  ]:gameExports.options;
  async function download(key) {
    if (saving) return;
    setError('');setSaving(key);
    try {
      if(key==='json') {
        downloadBlob(draft.title,'posterflow.json',new Blob([exportFile(kind,draft)],{type:'application/json'}));
      } else if (free && key==='zip') {
        const {gameArchive}=await import('../../lib/spatial/gameArchive');
        downloadBlob(draft.title,'zip',gameArchive(draft.project));
      } else if (free) {
        checkProject(kind,draft.project);
        const blob=key==='html'?new Blob([offlinePage(draft.title,draft.project,await previewPage(draft.project,kind),kind)],{type:'text/html;charset=utf-8'}):
          await api.current.exportAsset(key);
        downloadBlob(draft.title,key,blob);
      } else if (is3d && key==='glb') {
        await downloadGlb(draft);
      } else {
        checkProject(kind,draft.project);
        if (is3d) {
          const canvas=api.current?.capture(2048,1536);
          if(!canvas)throw new Error('请先等三维预览加载完成。');
          const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
          if(!blob)throw new Error('无法生成预览图，请重试。');
          downloadBlob(draft.title,'png',blob);
        } else await gameExports.save(key,draft);
      }
    } catch (e){setError(e.message || '导出失败，请重试。');}
    finally {setSaving('');}
  }
  return <Sheet title="导出作品" onClose={onClose}>
    <div className="pfsp-export">
      {[...options,['json',FileJson,'可编辑工程 · JSON','可在“我的项目”中导入，不含提示词和参考图。']].map(([key,Icon,label,hint])=>
        <button type="button" key={key} onClick={()=>download(key)} disabled={!!saving}><Icon size={21}/>
          <span>{saving===key?'正在打包…':label}<small>{hint}</small></span>
        </button>)}
    </div>
    {error && <p className="pfsp-error" role="alert">{error}</p>}
    <footer>{htmlScene?<p>HTML 场景由网页自行渲染，无法直接导出 GLB。PNG 适用于可读取的画布。</p>:is3d?<><a href={blenderDownload} target="_blank" rel="noopener noreferrer">
      从官网下载 Blender <ArrowUpRight size={14}/></a>
      <p>在电脑上安装后，打开 Blender，选择「文件 → 导入 → glTF 2.0」，选中下载的 GLB。编辑后可另存为 .blend。环境背景和灯光留在网页中。</p>
    </>:free?<p>此游戏可导出独立网页或源码工程。需要 Godot 工程可使用「灵感 Demo」中的关卡编辑器。</p>:gameExports.help}</footer>
  </Sheet>;
}
