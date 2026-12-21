import React,{useLayoutEffect,useRef,useState} from 'react';
import {Copy,FilePlus2,Files,FolderOpen,Maximize2,PencilLine,Play,Sparkles,Trash2} from 'lucide-react';
import {checkFreeProject,sourceLimit,sourceProject} from '../../lib/spatial/free';
import {entryName,maxGameFiles} from '../../lib/spatial/source';
import {changeGameFile,gameFile,gameSize,gameSources,splitGame,writeGameFile} from '../../lib/spatial/gameFiles';
import {Sheet,Tool} from './Ui';
import './gameFiles.css';

const starter=sourceProject('game','<!doctype html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n'+
  '<meta name="viewport" content="width=device-width,initial-scale=1">\n<title>未命名游戏</title>\n'+
  '<style>body { margin: 0; background: #0c1524; }\ncanvas { display: block; width: 100%; }</style>\n'+
  '</head>\n<body>\n<canvas id="game" width="960" height="540"></canvas>\n'+
  '<script>const canvas = document.querySelector("#game");\nconst ctx = canvas.getContext("2d");\n</script>\n</body>\n</html>');

function FileIcon({name}) {
  const type=name===entryName?'html':name.endsWith('.js')?'js':'css';
  return <span aria-hidden="true" className={'pfsp-ext pfsp-ext-'+type}>{type==='html'?'<>' :type==='css'?'#':'JS'}</span>;
}

function Action({action,name,confirm,cancel}) {
  const [value,setValue]=useState(action==='rename'?name:'');
  const [error,setError]=useState('');
  const input=useRef(null);
  useLayoutEffect(()=>{input.current?.select();},[]);
  const naming=action==='add'||action==='rename';
  const title={add:'新建文件',rename:'重命名文件',remove:'删除 '+name+'？',restore:'还原全部文件？'}[action];
  return <form className="pfsp-file-action" onKeyDown={e=>{
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();cancel();}
  }} onSubmit={e=>{
    e.preventDefault();
    try{confirm(value.trim());}catch(ex){setError(ex.message);}
  }}>
    <strong>{title}</strong>
    {naming?<><input aria-label="文件名" ref={input} required maxLength={64} value={value} onChange={e=>{setValue(e.target.value);setError('');}}
      placeholder="例如 levels.js 或 style.css" spellCheck={false}/>
      <small>入口引用会自动更新。脚本按 index.html 中的顺序运行。</small></>:
      <small>{action==='restore'?'放弃本次未应用的修改，恢复到上次运行前保存的版本。':'同时移除入口中的引用。应用前可以还原全部文件。'}</small>}
    {error && <p className="pfsp-error" role="alert">{error}</p>}
    <div><button type="button" onClick={cancel}>取消</button>
      <button className={naming?'pfsp-main':'pfsp-danger'} disabled={naming&&!value.trim()} type="submit">
        {naming?'确定':action==='remove'?'确认删除':'确认还原'}</button></div>
  </form>;
}

function CodeArea({name,source,change,editorRef,positions,locked,commit}) {
  const numbers=useRef(null);
  const scroll=useRef({top:0,left:0});
  const rows=source.split(/\r\n?|\n/).length;
  // Opening the wide editor and switching files both remount the textarea.
  // Keep view state separate from project data and undo history.
  useLayoutEffect(()=>{
    const input=editorRef.current;
    const cache=positions.current;
    const last=cache.get(name);
    let lineHeight,frame;
    function restore(){
      lineHeight=parseFloat(getComputedStyle(input).lineHeight);
      if(!last || last.source!==input.value)return;
      input.setSelectionRange(last.start,last.end,last.direction);
      input.scrollTop=last.line*lineHeight;
      input.scrollLeft=last.left;
      numbers.current.scrollTop=input.scrollTop;
      scroll.current={top:input.scrollTop,left:input.scrollLeft};
    }
    // A dialog becomes measurable after its parent's showModal effect.
    if(input.clientHeight)restore();else frame=requestAnimationFrame(restore);
    return ()=>{
      cancelAnimationFrame(frame);
      if(!lineHeight)return;
      const {top,left}=input.clientHeight?{top:input.scrollTop,left:input.scrollLeft}:scroll.current;
      cache.set(name,{start:input.selectionStart,end:input.selectionEnd,direction:input.selectionDirection,
        line:top/lineHeight,left,source:input.value});
    };
  },[editorRef,name,positions]);
  return <div className="pfsp-code">
    <pre aria-hidden="true" ref={numbers}>{Array.from({length:rows},(_,i)=>i+1).join('\n')}</pre>
    <textarea ref={editorRef} spellCheck={false} aria-label={name+' 源码'} readOnly={locked}
      value={source} wrap="off" autoComplete="off" autoCapitalize="off" autoCorrect="off"
      placeholder={name===entryName?'粘贴完整 HTML，或创建基础文件。':'在这里编写 '+name+' 的内容。'}
      onChange={e=>change(e.target.value)} onScroll={e=>{
        const {scrollTop:top,scrollLeft:left}=e.currentTarget;
        scroll.current={top,left};
        if(numbers.current)numbers.current.scrollTop=top;
      }}
      onKeyDown={e=>{
        if((e.ctrlKey||e.metaKey) && (e.key.toLowerCase()==='s'||e.key==='Enter')){
          e.preventDefault();if(!locked)commit();
        }
      }}/>
  </div>;
}

export default function GameFilesEditor({book,apply,locked,notify,editorRef,selected,select,onAsk}) {
  const {draft,patch}=book;
  const working=draft.gameEdit?.project||draft.project;
  const dirty=!!draft.gameEdit;
  const [expanded,setExpanded]=useState(false);
  const [action,setAction]=useState('');
  const [error,setError]=useState('');
  const [copied,setCopied]=useState('');
  const fileList=useRef(null);
  const positions=useRef(new Map());
  const sources=gameSources(working);
  const name=gameFile(working,selected)===undefined?entryName:selected;
  const source=gameFile(working,name);
  const size=gameSize(working);
  const single=!working.files;
  useLayoutEffect(()=>{
    const list=fileList.current;
    const names=new Set(Array.from(list.children,item=>item.title));
    for(const key of positions.current.keys())if(!names.has(key))positions.current.delete(key);
    const item=list?.querySelector('[aria-pressed="true"]');
    if(!item)return;
    const bounds=list.getBoundingClientRect(),row=item.getBoundingClientRect();
    if(row.top<bounds.top)list.scrollTop-=bounds.top-row.top+2;
    else if(row.bottom>bounds.bottom)list.scrollTop+=row.bottom-bounds.bottom+2;
  },[name,expanded,sources.length]);
  function choose(file) {
    select(file);setAction('');setError('');setCopied('');
  }
  function edit(project,file=name) {
    if(locked)return;
    const same=project.html===draft.project.html && JSON.stringify(project.files)===JSON.stringify(draft.project.files);
    patch({gameEdit:same?null:{project,file}});
    choose(file);
  }
  function confirm(value) {
    if(action==='restore')return edit(draft.project,entryName);
    const next=action==='remove'?null:value;
    const base=working.html?working:starter;
    edit(changeGameFile(base,action==='add'?null:name,next),next||entryName);
  }
  function split() {
    try {
      const next=splitGame(working.html?working:starter);
      edit(next,next.files.find(f=>f.name.endsWith('.js'))?.name||entryName);
    } catch(e){setError(e.message);}
  }
  function commit() {
    if(locked || action)return;
    try {
      const project=checkFreeProject('game',working);
      if(apply(project)){setError('');setExpanded(false);}
    } catch(e){setError(e.message);}
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(source);setCopied(name);
      if(!expanded)notify('已复制 '+name+'。');
    } catch{setError('剪贴板不可用，请手动选择并复制。');}
  }
  const form=<div className={'pfsp-game-files'+(expanded?' is-expanded':'')}>
    <div className="pfsp-file-tree">
      <div className="pfsp-file-heading">
        <strong><FolderOpen size={16}/>工程文件 <span>{sources.length}</span></strong>
        <div>
          <button type="button" disabled={locked||sources.length>=maxGameFiles} onClick={()=>{setError('');setAction('add');}}>
            <FilePlus2 size={15}/>新建文件</button>
          {!expanded&&<Tool icon={Maximize2} label="展开编辑" onClick={()=>setExpanded(true)}/>}
        </div>
      </div>
      <div className="pfsp-file-list" ref={fileList} role="group" aria-label="工程文件">
        {sources.map(file=><button type="button" key={file.name} aria-pressed={name===file.name}
          title={file.name} aria-label={file.name} aria-description={gameFile(draft.project,file.name)!==file.content?'有未应用的修改':undefined}
          onClick={()=>choose(file.name)}>
          <FileIcon name={file.name}/><span>{file.name}</span>
          {gameFile(draft.project,file.name)!==file.content && <i aria-hidden="true"/>}
        </button>)}
      </div>
      {single&&!locked&&<button type="button" className="pfsp-file-split" onClick={split}>
        <Files size={15}/>{working.html?'拆分脚本和样式':'创建基础文件'}</button>}
    </div>
    <div className="pfsp-file-main">
      {action&&<Action key={action} name={name} action={action} confirm={confirm} cancel={()=>setAction('')}/>}
      <div className="pfsp-file-bar">
        <span title={name}>{name}</span>
        {name!==entryName&&<>
          <Tool icon={PencilLine} label="重命名文件" disabled={locked} onClick={()=>setAction('rename')}/>
          <Tool icon={Trash2} label="删除文件" disabled={locked} onClick={()=>setAction('remove')}/>
        </>}
        <Tool icon={Copy} label="复制源码" disabled={!source} onClick={copy}>{copied===name?'已复制':'复制'}</Tool>
      </div>
      <CodeArea key={name} name={name} source={source} editorRef={editorRef} positions={positions} locked={locked} commit={commit}
        change={value=>edit(writeGameFile(working,name,value))}/>
      <div className="pfsp-file-stats">
        <span>{dirty?'草稿 · 未应用':name===entryName?'入口文件':name.endsWith('.css')?'样式表':'JavaScript'}</span>
        <span className={size>sourceLimit?'pfsp-error':''}>合计 {(size/1024).toFixed(1)} / {sourceLimit/1024} KiB</span>
      </div>
      {error&&<p className="pfsp-error" role="alert">{error}</p>}
      <div className="pfsp-file-buttons">
        <button type="button" disabled={!dirty||locked} onClick={()=>setAction('restore')}>还原</button>
        {!single&&!dirty&&!locked&&<button type="button" onClick={()=>{setExpanded(false);onAsk(name);}}>
          <Sparkles size={15}/>AI 改此文件</button>}
        <button type="button" className="pfsp-main" disabled={locked||!!action||!working.html.trim()||size>sourceLimit}
          title="应用并运行 (Ctrl / ⌘ + Enter)" aria-keyshortcuts="Control+Enter Meta+Enter Control+s Meta+s"
          onClick={commit}><Play size={15}/>应用并运行</button>
      </div>
      <p className="pfsp-hint">{dirty?'草稿只保存在本机。应用后才能交给 AI、分享或导出。':
        single?'可拆出内嵌脚本和样式，应用前不会改变游戏。':'按 index.html 的引用顺序打包。只运行你信任的源码。'}</p>
    </div>
  </div>;
  return expanded?<Sheet title="编辑游戏源码" onClose={()=>setExpanded(false)}>{form}</Sheet>:form;
}
