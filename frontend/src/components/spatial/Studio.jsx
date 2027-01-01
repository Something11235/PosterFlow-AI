import SectionTopbar from "../studio/SectionTopbar";
import {useRecentProject} from "../../lib/recentCreations.js";
import { useTaskSource } from '../../lib/taskCenter';
import { projectTasks } from '../../lib/spatial/records';
import AccountEntry from "../AccountEntry";
import React, {lazy, Suspense, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore} from 'react';
import { ArrowUpRight, Box, Check, Download, FolderOpen, Gamepad2, Orbit, PencilLine, Redo2, Share2, SlidersHorizontal, Sparkles, Undo2 } from 'lucide-react';
import {communityPostUrl, publishCommunityWork} from '../../lib/community';
import {checkProject, kindLabel, thumbnail} from '../../lib/spatial/projects';
import {Tool} from './Ui';
import {useProjectDrop} from '../../lib/useProjectDrop.js';
import {readProjectFile} from './readProjectFile.js';
import {useProjects} from './useProjects';
import {ProjectLibrary, RenameSheet, ExportSheet} from './ProjectSheets';
import LiveStage from './LiveStage';
import {useStudioJobs} from './useStudioJobs';
import {useStudioRecovery} from './useStudioRecovery';
import Generator from './Generator';
import SceneView from './SceneView';
import {PartPicker, SceneTools} from './SceneTools';
import './studio.css';
import {inFreeWorkspace} from '../../lib/spatial/demos';
import {isFree,sourceOf} from '../../lib/spatial/free';
import {checkpointOf,isSceneDraft} from '../../lib/spatial/generation';
import SceneDraft from './SceneDraft';
import FreeView,{SceneSourceEditor} from './FreeView';
import {entryName} from '../../lib/spatial/source';
import {gameFile} from '../../lib/spatial/gameFiles';
import GameFilesEditor from './GameFilesEditor';

const BlenderAssistant=lazy(()=>import('./BlenderAssistant'));

function Building({job,kind,draft}) {
  const source=useSyncExternalStore(job.feed.subscribe,job.feed.read);
  const saved=draft.checkpoint || '';
  return <LiveStage kind={kind} draft={draft} source={saved.length>source.length?saved:source}
    receiving={job.receiving} phase={job.phase} trial={job.plan && {round:job.round || 1,testing:job.testing}}/>;
}

function DemoAlert({storageKey,active}) {
  const [seen,setSeen]=useState(()=>{
    try{return localStorage.getItem(storageKey)==='1';}catch{return false;}
  });
  useEffect(()=>{
    if(seen)return;
    if(active){
      setSeen(true);
      try{localStorage.setItem(storageKey,'1');}catch{/* Keep the in-memory state. */}
      return;
    }
    function sync(event){
      if(event.key===storageKey && event.newValue==='1')setSeen(true);
    }
    window.addEventListener('storage',sync);
    return ()=>window.removeEventListener('storage',sync);
  },[active,seen,storageKey]);
  if(seen || active)return null;
  return <b className="pfsp-demo-alert" aria-hidden="true" title="查看灵感 Demo">!</b>;
}

export default function Studio({kind,owner,incoming,onImported,onLogin,game,visible=true,onRunningChange,...service}) {
  const is3d=kind==='3d';
  const api=useRef(null);
  const [note,setNote]=useState(null);
  const notify=useCallback(message=>setNote({message}),[]);
  useEffect(()=>{
    if (!note)return;
    const timeout=setTimeout(()=>setNote(null),4800);
    return ()=>clearTimeout(timeout);
  },[note]);
  const [sheet,setSheet]=useState('');
  const [assistant,setAssistant]=useState(null);
  const showBlender=useCallback((id,initial)=>{
    setAssistant({id,initial});
    setSheet('blender');
  },[]);
  const book=useProjects({kind,owner,incoming,onImported,notify,showBlender});
  const {draft,change,step,save,editorKey}=book;
  const [tab,setTab]=useState('ai');
  const [gameFileName,setGameFileName]=useState(entryName);
  const editingGame=!!draft?.gameEdit;
  const ready=!!draft;
  const [selected,setSelected]=useState(-1);
  const {jobs,startJob,report,acknowledge}=useStudioJobs(kind,draft?.id,visible,onRunningChange);
  const job=jobs.get(draft?.id);
  const busy=!!job;
  const [preview,setPreview]=useState(null);
  useEffect(()=>{
    if(preview && preview!==draft?.project)setPreview(null);
  },[draft?.project,preview]);
  const panel=useRef(null);
  const promptRef=useRef(null);
  const editorRef=useRef(null);
  const checkpoint=!!checkpointOf(draft);
  const locked=busy || !!draft?.pending || checkpoint;
  const close=()=>setSheet('');
  const id=draft?.id;
  useRecentProject(owner,kind,id,draft?.title,visible);
  const selectBrush=game?.selectBrush;
  const restoreEditor=useEffectEvent(()=>{
    setSelected(-1);
    setTab(draft?.gameEdit?'edit':'ai');
    setGameFileName(draft?.gameEdit?.file||entryName);
  });
  useEffect(()=>{
    restoreEditor();
    selectBrush?.('#');
  },[editorKey,selectBrush,ready]);
  useEffect(()=>{if(panel.current)panel.current.scrollTop=0;},[tab,selected,editorKey]);
  function history(back) {
    if(locked||editingGame)return;
    setSelected(-1);step(back);
  }
  useEffect(()=>{
    if(!visible){setSheet('');setPreview(null);return;}
    const onKey=e=>{
      if(!draft || sheet || locked || editingGame || e.target.closest?.('input,select,textarea,[contenteditable],dialog') || document.querySelector('dialog[open]'))return;
      if ((e.ctrlKey||e.metaKey) && e.key.toLowerCase()==='z'){
        e.preventDefault();setSelected(-1);step(!e.shiftKey);
      } else if(e.key==='Escape')setSelected(-1);
    };
    window.addEventListener('keydown',onKey);
    return ()=>window.removeEventListener('keydown',onKey);
  },[draft,locked,editingGame,sheet,step,visible]);
  const [queryId,setQueryId]=useState(null);
  const rows=useMemo(()=>draft?[draft,...book.list.filter(entry=>entry.id!==draft.id)]:[],[draft,book.list]);
  const recovery=useStudioRecovery(rows,jobs,book,owner,service);
  const taskRows=useMemo(()=>projectTasks(rows,new Set(
    rows.filter(entry=>entry.pending && jobs.has(entry.id)).map(entry=>entry.pending)
  ),recovery),[rows,jobs,recovery]);
  useTaskSource(kind,taskRows,(action,row)=>{
    const entry=rows.find(item=>item.id===row.projectId);
    if(!entry)return '这个项目已删除或不在当前浏览器中。';
    if(draft.id!==entry.id)book.open(entry);
    setSheet('');
    setTab('ai');
    setQueryId(action==='query' && entry.pending===row.id && !jobs.has(entry.id) ? row.id : null);
  },!!draft);
  const blender=is3d && sheet==='blender' && assistant?.id===id;
  useEffect(()=>{
    if(sheet==='blender' && !blender)setSheet('');
  },[sheet,blender]);
  const dropSession=useRef(0);
  useEffect(()=>()=>{dropSession.current++;},[id,owner,sheet,visible,locked]);
  const {dragging,dropProps}=useProjectDrop({
    disabled:!is3d || !visible || !ready || locked || !['','files','import','blender'].includes(sheet),
    ignoreImages:true,
    onError:message=>setNote({message,error:true,sheet}),
    async onFile(file){
      if(save==='error')throw new Error('当前项目未保存，请先导出备份。');
      const session=dropSession.current;
      const entry=await readProjectFile('3d',file);
      if(session!==dropSession.current)return;
      book.open(entry);
      close();
      notify('已导入场景。');
    }
  });
  if(!visible)return null;
  if(!draft)return <div role="status" className="pfsp-loading">正在打开本地项目…</div>;
  const restoring=draft.pending && !busy && owner!=='guest' && recovery.get(draft.pending)!=='manual';
  const activeCount=jobs.size+rows.filter(row=>!jobs.has(row.id) && recovery.get(row.pending)==='processing').length;
  const data=draft.project;
  const inspect=!busy && !draft.pending && checkpoint && isSceneDraft(data.mode,draft.checkpoint)?()=>setSheet('draft'):undefined;
  const free=isFree(data);
  const freeWorkspace=inFreeWorkspace(draft);
  const demoKey='posterflow.studio.demo-seen.v1:'+kind+':'+owner;
  const empty=free && !sourceOf(data);
  const Icon=is3d?Box:Gamepad2;
  function focusPrompt(){
    promptRef.current?.focus({preventScroll:true});
    promptRef.current?.scrollIntoView({block:'center',inline:'nearest'});
  }
  function showCode(location) {
    setTab('edit');
    if(!location)return;
    if(editingGame)return notify('行号对应上次运行的版本，请先应用或还原编辑草稿。');
    if(!is3d)setGameFileName(location.file||entryName);
    requestAnimationFrame(()=>{
      const input=editorRef.current;
      if(!input)return;
      const source=is3d?sourceOf(data):gameFile(data,location.file||entryName);
      if(input.value!==source.replace(/\r\n?/g,'\n'))return notify('源码有未应用的修改，行号对应上次运行的版本。');
      const rows=input.value.split('\n');
      const start=rows.slice(0,location.line-1).reduce((n,row)=>n+row.length+1,0);
      input.focus();
      input.setSelectionRange(start,start+rows[location.line-1].length);
      input.scrollTop=(location.line-1)*parseFloat(getComputedStyle(input).lineHeight)-input.clientHeight/2;
    });
  }
  function askForFile(name) {
    if(locked||editingGame)return;
    book.patch({modify:true,repair:false,targetFile:name});
    setTab('ai');
    requestAnimationFrame(()=>{focusPrompt();promptRef.current?.select();});
  }
  function repair(error,location) {
    if(locked)return;
    if(editingGame){setTab('edit');return notify('请先应用或还原编辑草稿，再修复运行中的版本。');}
    // Never turn arbitrary text sent by a sandboxed project into user instructions.
    const category=error.match(/\b(?:Syntax|Type|Reference|Range)Error\b/)?.[0] || '运行错误';
    const where=location?(location.file?location.file+' 的':'')+'第 '+location.line+' 行'+(location.column?'第 '+location.column+' 列':''):'';
    const token=error.match(/Unexpected token '[.,;:(){}=+*/<>-]'/)?.[0];
    const issue='请修复当前源码的'+where+' '+category+(token?'（'+token+'）':'')+'，保留其余功能和画面。';
    book.patch({modify:true,repair:true,repairPrompt:issue,targetFile:location?.file||''});
    setTab('ai');
    requestAnimationFrame(focusPrompt);
  }
  function apply(next,extra,reset){
    if(locked)return false;
    try {change(next,extra,reset);return true;} catch(e){notify(e.message);return false;}
  }
  function pick(i) {
    setSelected(i);
    if(i>=0)setTab('edit');
  }
  function update(i,values){
    apply({...data,objects:data.objects.map((o,j)=>j===i?{...o,...values}:o)});
  }
  function add(part){
    if(apply({...data,objects:[...data.objects,part]},undefined,true)){
      close();pick(data.objects.length);
    }
  }
  function duplicate(){
    const item=data.objects[selected];
    add({...item,name:item.name.slice(0,31)+' 副本',position:[Math.min(100,item.position[0]+0.5),...item.position.slice(1)]});
  }
  function remove(){
    if(apply({...data,objects:data.objects.filter((_,i)=>selected!==i)})) setSelected(-1);
  }
  async function share(){
    try {
      checkProject(kind,data);
      const cover=thumbnail(await api.current?.capture(640,384));
      publishCommunityWork({kind,title:draft.title,content:data,cover,remix_of:draft.source||undefined,
        prompt:draft.repair?'':draft.prompt});
    } catch(e){notify(e.message);}
  }
  const shared={data,api,locked,change:apply,notify,editing:tab==='edit',
    brush:game?.brushFor(data.mode),selectBrush:game?.selectBrush};
  function generated(project){
    setSelected(-1);setTab('ai');
    if(isFree(project))setPreview(project);
  }
  function editSource(project){
    if(project===data && !editingGame){api.current?.run?.();return true;}
    if(!apply(project,{modify:true,repair:false,...(!is3d?{gameEdit:null,targetFile:'',repairPrompt:''}:project.mode==='html'?{demo:false}:{})}))return false;
    setPreview(project);
    return true;
  }
  const dropNotice=dragging?<div className="pfsp-drop" role="status">
    <strong>松开以导入场景</strong><span>JSON · Three.js · HTML</span>
  </div>:note?.error && note.sheet===sheet?<div role="alert" className="pfsp-toast">{note.message}</div>:null;
  return <section className={'pfsp pfsp-'+kind} aria-label={kindLabel[kind]} data-blender={blender||undefined} {...(is3d?dropProps:{})}>
    {!sheet && dropNotice}
    <SectionTopbar area={kind} className="pfsp-header">
      {is3d?<div className="pfsp-workspaces" role="group" aria-label="3D 创作工作区">
        <button type="button" aria-pressed={!blender} onClick={close}><Box size={17}/>网页建模</button>
        <button type="button" className="pfsp-blender" aria-pressed={blender} onClick={()=>showBlender(id)}>
          <Orbit size={17}/>Blender 建模</button>
      </div>:<div className="pfsp-title"><Icon size={21}/><h1>{kindLabel[kind]}</h1></div>}
      {blender?<><h1 className="pfsp-blender-heading">Blender AI 助手</h1>
        <div className="pfsp-blender-account"><AccountEntry compact/></div></>:<>
      <div className="pfsp-segment pfsp-modes" role="group" aria-label="创作模式">
        {[true,false].map(value=><button key={String(value)} type="button" aria-pressed={freeWorkspace===value}
          onClick={()=>book.switchMode(value,generated)}>{value?'自由创作':'灵感 Demo'}
          {!value && <DemoAlert key={demoKey} storageKey={demoKey} active={!freeWorkspace}/>}</button>)}
      </div>
      <button className="pfsp-name" type="button" disabled={busy||!!draft.pending} onClick={()=>setSheet('name')} aria-label={'重命名项目 '+draft.title}>
        <span>{draft.title}</span><PencilLine size={13}/>
      </button>
      <div className="pfsp-inline pfsp-history">
        <Tool icon={Undo2} label="撤销" disabled={!book.undo||locked||editingGame} onClick={()=>history(true)}/>
        <Tool icon={Redo2} label="重做" disabled={!book.redo||locked||editingGame} onClick={()=>history(false)}/>
      </div>
      <div className="pfsp-header-actions">
        <span className="pfsp-save">{save==='saved'?<><Check size={14}/>已存本机</>:save==='saving'?'保存中…':''}</span>
        <button type="button" onClick={()=>setSheet('files')} aria-label="我的项目"><FolderOpen size={16}/>我的项目
          {activeCount>0 && <span className="pfsp-running-count" title={activeCount+' 个项目正在生成'}>{activeCount}</span>}</button>
        <button type="button" disabled={busy||restoring||empty||editingGame} onClick={()=>setSheet('export')}><Download size={16}/>导出</button>
        <button type="button" className="pfsp-main" disabled={busy||restoring||empty||editingGame} onClick={share}><Share2 size={16}/>分享到社区</button>
        <AccountEntry compact/>
      </div>
      </>}
    </SectionTopbar>
    {save==='error' && <div className="pfsp-warn" role="alert">{checkpoint?'阶段草稿未存入本机，请释放存储空间并保留此页面。':'本机保存失败，请导出工程再离开。'}</div>}
    {/* Keep the web editor mounted, including unsaved code and the live GLB export API. */}
    <div className="pfsp-body" inert={blender||undefined}>
      {job ? <Building key={id} kind={kind} draft={draft} job={job}/> :
        restoring ? <LiveStage key={id} kind={kind} draft={draft} source={draft.checkpoint || ''} phase={recovery.get(draft.pending)||'checking'}/> :
        free ? <FreeView key={editorKey} kind={kind} {...shared} busy={busy} resumable={checkpoint && !draft.pending} title={draft.title} demo={!freeWorkspace} autoRun={preview===data}
        onInspect={inspect} onPrompt={focusPrompt} onImport={()=>setSheet('import')} onCode={showCode} onRepair={repair}/> : is3d ? <SceneView data={data} api={api} locked={locked} selected={selected} update={update} pick={pick} fitKey={book.fitKey}
        add={()=>setSheet('add')}/> : <game.View key={editorKey} {...shared} busy={busy}
          onEdit={()=>setTab('edit')} onPrompt={focusPrompt}/>}
      <aside className="pfsp-sidebar">
        <div className="pfsp-tabs">
          <button aria-pressed={tab==='ai'} onClick={()=>{setTab('ai');setSelected(-1);}} type="button">
            <Sparkles size={16}/>{is3d?'AI 建模':'AI 创作'}</button>
          <button aria-pressed={tab==='edit'} aria-description={editingGame?'有未应用的草稿':undefined} onClick={()=>setTab('edit')} type="button">
            <SlidersHorizontal size={16}/>{free?'源码':is3d?'场景编辑':'关卡编辑'}{editingGame&&<i className="pfsp-edit-dot" aria-hidden="true"/>}</button>
        </div>
        <div className="pfsp-content" ref={panel}>
          {communityPostUrl(draft.source) && <a className="pfsp-source" href={communityPostUrl(draft.source)} target="_blank" rel="noopener noreferrer">
            复刻自作品广场 · 查看原作<ArrowUpRight size={14}/></a>}
          <div hidden={tab!=='ai'}><Generator key={editorKey} kind={kind} showCode={showCode} queryId={queryId} setQueryId={setQueryId} text={promptRef} GameTrial={game?.GameTrial} owner={owner} book={book} onLogin={onLogin}
            notify={notify} onInspect={inspect} job={job} recovery={recovery.get(draft.pending)} startJob={startJob} report={report} acknowledge={acknowledge} onCreated={generated} {...service}/></div>
          {tab==='edit' && <>
            {locked && <button type="button" className="pfsp-hint" onClick={()=>setTab('ai')}>
              {busy||restoring?'点击查看任务进度':draft.pending?'点击查询原任务':'点击继续生成或放弃阶段草稿'}</button>}
            {free&&!is3d?<GameFilesEditor key={editorKey} book={book} selected={gameFileName} select={setGameFileName}
              apply={editSource} locked={locked} notify={notify} editorRef={editorRef} onAsk={askForFile}/>:
            <fieldset disabled={locked}>{free ? <SceneSourceEditor key={editorKey} data={data} apply={editSource} locked={locked} notify={notify} editorRef={editorRef}/> : is3d ? <SceneTools data={data} selected={selected} pick={pick} change={apply}
              update={update} duplicate={duplicate} remove={remove} add={()=>setSheet('add')}/> : <game.Tools {...shared}/>}</fieldset>}
          </>}
        </div>
      </aside>
    </div>
    {is3d && assistant?.id===id && <Suspense fallback={sheet==='blender' && <div role="status" className="pfsp-toast">正在打开助手…</div>}>
      <BlenderAssistant key={id} dropNotice={dropNotice} draft={draft} owner={owner} api={api} open={blender}
        initial={assistant.initial} onLogin={initial=>{close();onLogin({...draft,blender:initial});}} {...service}/>
    </Suspense>}
    {(sheet==='files'||sheet==='import') && <ProjectLibrary dropNotice={dropNotice} jobs={jobs} recovery={recovery} importOnly={sheet==='import'} kind={kind} book={book} notify={notify} onExample={generated} onClose={close}/>}
    {sheet==='name' && <RenameSheet draft={draft} patch={book.patch} onClose={close}/>}
    {sheet==='draft' && inspect && <SceneDraft key={id} source={draft.checkpoint} draft={draft} book={book} notify={notify} onClose={close}/>}
    {sheet==='export' && <ExportSheet api={api} draft={draft} kind={kind} gameExports={game?.exports} onClose={close}/>}
    {sheet==='add' && <PartPicker onPick={add} onClose={close}/>}
    {note && !note.error && <div role="status" className="pfsp-toast">{note.message}</div>}
  </section>;
}
