import { useCallback, useEffect, useRef, useState } from 'react';
import { blankProject, checkProject, fetchProjects, newProject, projectTitle, removeProject, saveProject } from '../../lib/spatial/projects';
import { blenderHistoryKey } from '../../lib/spatial/blender';
import { editDraft, inFreeWorkspace, inspirationDemo, isSiteDemo } from '../../lib/spatial/demos';
import { isFree, sourceOf } from '../../lib/spatial/free';

const reset = draft => ({draft,past:[],future:[]});
const snapshot = ({project,title,source,modify}) => ({project,title,source,modify});

export function useProjects({owner,kind,incoming,onImported,notify,showBlender}) {
  const [list,setList]=useState([]);
  const [state,setState]=useState(null);
  const [save,setSave]=useState('loading');
  const [fitKey,setFitKey]=useState(0);
  // Forking a demo changes the saved ID, but must not remount the editor.
  const [editorKey,setEditorKey]=useState(0);
  const received=useRef('');
  const draft=state?.draft;
  const ready=!!draft;

  useEffect(()=>{
    let live=true;
    fetchProjects(owner,kind).then(rows=>{
      if(!live) return;
      const valid=rows.filter(entry=>{
        try { checkProject(kind,entry.project,true);return true; } catch { return false; }
      });
      setList(valid);
      setState(reset(valid[0] || blankProject(kind,true)));
      if (valid.length<rows.length) notify('已跳过无法读取的本地工程。');
    }).catch(()=>{if(live) setState(reset(blankProject(kind,true)));});
    return ()=>{live=false;};
  },[kind,owner,notify]);

  const open=useCallback(entry=>{
    checkProject(kind,entry.project,true);
    setState(reset({...entry,updated:Date.now()}));
    setEditorKey(n=>n+1);
    setFitKey(n=>n+1);
  },[kind]);

  useEffect(()=>{
    if(!ready || !incoming || incoming.identity!==owner || incoming.kind!==kind || incoming.id===received.current) return;
    received.current=incoming.id;
    try {
      if (incoming.post) {
        const {title,content,id}=incoming.post;
        checkProject(kind,content);
        open({...newProject(kind,projectTitle(title).slice(0,30)+' · 复刻',content,id),modify:true});
        notify('已创建独立副本，可以自由修改。');
      } else if (incoming.guest) {
        const {title,project,source,prompt,modify,demo}=incoming.guest;
        const entry={...newProject(kind,title,project,source),prompt,modify,demo};
        open(entry);
        if (kind==='3d' && incoming.guest.blender) showBlender(entry.id,incoming.guest.blender);
        notify('已带入登录前的创作内容。');
      }
    } catch(error){notify(error.message);}
    onImported(incoming.id);
  },[incoming,ready,owner,kind,notify,onImported,open,showBlender]);

  useEffect(()=>{
    if(!draft) return;
    let live=true;
    setSave('saving');
    setList(previous=>[draft,...previous.filter(p=>p.id!==draft.id)]);
    saveProject(owner,kind,draft).then(()=>{if (live) setSave('saved');})
      .catch(()=>{if(live)setSave('error');});
    return ()=>{live=false;};
  },[owner,kind,draft]);

  function patch(values) {
    setState(current=>({...current,draft:editDraft(kind,current.draft,values)}));
  }
  function viewExample(entry) {
    setState(current=>({...reset(entry),prior:current.prior || current}));
    setFitKey(n=>n+1);
  }
  function restoreExample() {
    if(!state.prior)return;
    const {draft:previous}=state.prior;
    setState({...state.prior,draft:{...previous,updated:Date.now()}});
    setFitKey(n=>n+1);
  }
  async function prepareGeneration(rid) {
    // Reserve a personal ID before persisting recovery information for an original.
    const next=editDraft(kind,draft,{pending:rid});
    await saveProject(owner,kind,next);
    setState(current=>({...current,draft:next,prior:null}));
    return next;
  }
  function switchMode(free) {
    if (free===inFreeWorkspace(draft))return;
    open(list.find(row=>inFreeWorkspace(row)===free) || (free?blankProject(kind,true):inspirationDemo(kind)));
  }
  function change(project,extra={},reframe=false) {
    checkProject(kind,project,true);
    setState(current=>{
      const {draft,past}=current;
      const next=editDraft(kind,draft,{project,...extra});
      if (next===draft) return current;
      const previous=snapshot(draft);
      if(next.id!==draft.id)previous.title=next.title;
      return {draft:next,past:[...past.slice(-39),previous],future:[]};
    });
    if (reframe) setFitKey(n=>n+1);
  }
  function step(backwards) {
    setState(({draft,past,future})=>{
      const stack=backwards?past:future;
      if (!stack.length) return {draft,past,future};
      const next={...draft,...stack.at(-1),updated:Date.now()};
      return backwards ? {draft:next,past:past.slice(0,-1),future:[...future,snapshot(draft)]}
        : {draft:next,past:[...past,snapshot(draft)],future:future.slice(0,-1)};
    });
    setFitKey(n=>n+1);
  }
  async function remove(id) {
    if(isSiteDemo(kind,id))return;
    await removeProject(owner,kind,id);
    if (kind==='3d') {
      try { localStorage.removeItem(blenderHistoryKey(owner,id)); }
      catch { notify('无法清除本机的助手对话记录。'); }
    }
    const rest=list.filter(p=>p.id!==id);
    setList(rest);
    if (state.prior?.draft.id===id)setState(current=>({...current,prior:null}));
    if(draft.id===id)open(rest.find(row=>inFreeWorkspace(row)===inFreeWorkspace(draft))||rest[0]||blankProject(kind,inFreeWorkspace(draft)));
  }
  async function finishGeneration({title,project},rid,requestDraft) {
    checkProject(kind,project);
    if (isFree(project)!==isFree(draft.project))throw new Error('返回的工程与当前创作模式不匹配。');
    if (isFree(draft.project) && !sourceOf(draft.project)) {
      change(project,{pending:null,modify:true,title:draft.title===(kind==='game'?'未命名游戏':'未命名场景')?title:draft.title},true);
    } else if (draft.modify) {
      change(project,{pending:null},true);
    } else {
      const original={...requestDraft,pending:null};
      const result={...newProject(kind,title,project),id:rid,prompt:draft.prompt,modify:true,demo:draft.demo};
      // Save the new copy before clearing recovery on the original project.
      await saveProject(owner,kind,result);
      await saveProject(owner,kind,original);
      setList(rows=>rows.map(row=>row.id===draft.id?original:row));
      open(result);
    }
  }
  return {draft,list,open,remove,change,patch,step,save,fitKey,editorKey,finishGeneration,switchMode,
    prepareGeneration,viewExample,restoreExample:state?.prior ? restoreExample : null,
    undo:!!state?.past.length,redo:!!state?.future.length};
}
