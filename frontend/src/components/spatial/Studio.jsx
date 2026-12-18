import React, {lazy, Suspense, useCallback, useEffect, useRef, useState} from 'react';
import { ArrowUpRight, Box, Check, Download, FolderOpen, Gamepad2, Orbit, PencilLine, Redo2, Share2, SlidersHorizontal, Sparkles, Undo2 } from 'lucide-react';
import {communityPostUrl, publishCommunityWork} from '../../lib/community';
import {checkProject, kindLabel, thumbnail} from '../../lib/spatial/projects';
import {Tool} from './Ui';
import {useProjects} from './useProjects';
import {ProjectLibrary, RenameSheet, ExportSheet} from './ProjectSheets';
import Generator from './Generator';
import SceneView from './SceneView';
import {PartPicker, SceneTools} from './SceneTools';
import './studio.css';
import {inFreeWorkspace} from '../../lib/spatial/demos';
import {isFree,sourceOf} from '../../lib/spatial/free';
import FreeView,{SourceEditor} from './FreeView';

const BlenderAssistant=lazy(()=>import('./BlenderAssistant'));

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

export default function Studio({kind,owner,incoming,onImported,onLogin,game,...service}) {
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
  const [selected,setSelected]=useState(-1);
  const [busy,setBusy]=useState(false);
  const [preview,setPreview]=useState(null);
  useEffect(()=>{
    if(preview && preview!==draft?.project)setPreview(null);
  },[draft?.project,preview]);
  const panel=useRef(null);
  const promptRef=useRef(null);
  const locked=busy || !!draft?.pending;
  const close=()=>setSheet('');
  const id=draft?.id;
  const selectBrush=game?.selectBrush;
  useEffect(()=>{
    setSelected(-1);
    setTab('ai');
    setBusy(false);
    selectBrush?.('#');
  },[editorKey,selectBrush]);
  useEffect(()=>{if(panel.current)panel.current.scrollTop=0;},[tab,selected,editorKey]);
  function history(back) {
    if(locked)return;
    setSelected(-1);step(back);
  }
  useEffect(()=>{
    const onKey=e=>{
      if(!draft || sheet || locked || e.target.closest?.('input,select,textarea,[contenteditable],dialog') || document.querySelector('dialog[open]'))return;
      if ((e.ctrlKey||e.metaKey) && e.key.toLowerCase()==='z'){
        e.preventDefault();setSelected(-1);step(!e.shiftKey);
      } else if(e.key==='Escape')setSelected(-1);
    };
    window.addEventListener('keydown',onKey);
    return ()=>window.removeEventListener('keydown',onKey);
  },[draft,locked,sheet,step]);
  if(!draft)return <div role="status" className="pfsp-loading">正在打开本地项目…</div>;
  const data=draft.project;
  const free=isFree(data);
  const freeWorkspace=inFreeWorkspace(draft);
  const demoKey='posterflow.studio.demo-seen.v1:'+kind+':'+owner;
  const empty=free && !sourceOf(data);
  const Icon=is3d?Box:Gamepad2;
  function focusPrompt(){
    promptRef.current?.focus({preventScroll:true});
    promptRef.current?.scrollIntoView({block:'center',inline:'nearest'});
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
      publishCommunityWork({kind,title:draft.title,content:data,cover,remix_of:draft.source||undefined});
    } catch(e){notify(e.message);}
  }
  const shared={data,api,locked,change:apply,notify,editing:tab==='edit',
    brush:game?.brushFor(data.mode),selectBrush:game?.selectBrush};
  function generated(project){
    setSelected(-1);setBusy(false);setTab('ai');
    if(isFree(project))setPreview(project);
  }
  function editSource(project){
    if(!apply(project,{modify:true}))return false;
    setPreview(project);
    return true;
  }
  return <section className={'pfsp pfsp-'+kind} aria-label={kindLabel[kind]}>
    <header className="pfsp-header">
      <div className="pfsp-title"><Icon size={21}/><h1>{kindLabel[kind]}</h1></div>
      <div className="pfsp-segment pfsp-modes" role="group" aria-label="创作模式">
        {[true,false].map(value=><button key={String(value)} type="button" aria-pressed={freeWorkspace===value}
          disabled={busy} onClick={()=>book.switchMode(value)}>{value?'自由创作':'灵感 Demo'}
          {!value && <DemoAlert key={demoKey} storageKey={demoKey} active={!freeWorkspace}/>}</button>)}
      </div>
      <button className="pfsp-name" type="button" onClick={()=>setSheet('name')} aria-label={'重命名项目 '+draft.title}>
        <span>{draft.title}</span><PencilLine size={13}/>
      </button>
      <div className="pfsp-inline pfsp-history">
        <Tool icon={Undo2} label="撤销" disabled={!book.undo||locked} onClick={()=>history(true)}/>
        <Tool icon={Redo2} label="重做" disabled={!book.redo||locked} onClick={()=>history(false)}/>
      </div>
      <div className="pfsp-header-actions">
        <span className="pfsp-save">{save==='saved'?<><Check size={14}/>已存本机</>:save==='saving'?'保存中…':''}</span>
        <button type="button" onClick={()=>setSheet('files')} disabled={busy}><FolderOpen size={16}/>我的项目</button>
        {is3d && <button type="button" className="pfsp-blender" aria-haspopup="dialog" onClick={()=>showBlender(id)}>
          <Orbit size={17}/>Blender AI 助手</button>}
        <button type="button" disabled={empty} onClick={()=>setSheet('export')}><Download size={16}/>导出</button>
        <button type="button" className="pfsp-main" disabled={empty} onClick={share}><Share2 size={16}/>分享到社区</button>
      </div>
    </header>
    {save==='error' && <div className="pfsp-warn" role="alert">本机保存失败，请导出工程再离开。</div>}
    <div className="pfsp-body">
      {free ? <FreeView key={editorKey} {...shared} busy={busy} title={draft.title} demo={!freeWorkspace} autoRun={preview===data}
        onPrompt={focusPrompt} onImport={()=>setSheet('import')} onCode={()=>setTab('edit')}/> : is3d ? <SceneView data={data} api={api} locked={locked} selected={selected} update={update} pick={pick} fitKey={book.fitKey}
        add={()=>setSheet('add')}/> : <game.View key={editorKey} {...shared} busy={busy}
          onEdit={()=>setTab('edit')} onPrompt={focusPrompt}/>}
      <aside className="pfsp-sidebar">
        <div className="pfsp-tabs">
          <button aria-pressed={tab==='ai'} onClick={()=>{setTab('ai');setSelected(-1);}} type="button">
            <Sparkles size={16}/>{is3d?'AI 建模':'AI 创作'}</button>
          <button aria-pressed={tab==='edit'} onClick={()=>setTab('edit')} type="button">
            <SlidersHorizontal size={16}/>{free?'源码':is3d?'场景编辑':'关卡编辑'}</button>
        </div>
        <div className="pfsp-content" ref={panel}>
          {communityPostUrl(draft.source) && <a className="pfsp-source" href={communityPostUrl(draft.source)} target="_blank" rel="noopener noreferrer">
            复刻自作品广场 · 查看原作<ArrowUpRight size={14}/></a>}
          <div hidden={tab!=='ai'}><Generator key={editorKey} kind={kind} text={promptRef} GameTrial={game?.GameTrial} owner={owner} book={book} onLogin={onLogin}
            notify={notify} busy={busy} setBusy={setBusy} onCreated={generated} {...service}/></div>
          {tab==='edit' && <>
            {locked && <button type="button" className="pfsp-hint" onClick={()=>setTab('ai')}>正在生成，点击查看进度</button>}
            <fieldset disabled={locked}>{free ? <SourceEditor key={editorKey} data={data} kind={kind} apply={editSource} locked={locked} notify={notify}/> : is3d ? <SceneTools data={data} selected={selected} pick={pick} change={apply}
              update={update} duplicate={duplicate} remove={remove} add={()=>setSheet('add')}/> : <game.Tools {...shared}/>}</fieldset>
          </>}
        </div>
      </aside>
    </div>
    {is3d && assistant?.id===id && <Suspense fallback={sheet==='blender' && <div role="status" className="pfsp-toast">正在打开助手…</div>}>
      <BlenderAssistant key={id} draft={draft} owner={owner} api={api} open={sheet==='blender'} onClose={close}
        initial={assistant.initial} onLogin={initial=>{close();onLogin({...draft,blender:initial});}} {...service}/>
    </Suspense>}
    {(sheet==='files'||sheet==='import') && <ProjectLibrary importOnly={sheet==='import'} kind={kind} book={book} notify={notify} onExample={generated} onClose={close}/>}
    {sheet==='name' && <RenameSheet draft={draft} patch={book.patch} onClose={close}/>}
    {sheet==='export' && <ExportSheet api={api} draft={draft} kind={kind} gameExports={game?.exports} onClose={close}/>}
    {sheet==='add' && <PartPicker onPick={add} onClose={close}/>}
    {note && <div role="status" className="pfsp-toast">{note.message}</div>}
  </section>;
}
