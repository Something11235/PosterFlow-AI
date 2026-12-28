import { useCallback, useEffect, useRef, useState } from 'react';
import { settledGeneration } from '../../lib/spatial/records';
import { blankProject, checkProject, fetchProjects, newProject, projectTitle, removeProject, saveCheckpoint, saveProject, updatePending } from '../../lib/spatial/projects';
import { advanceCheckpoint, clearCheckpoint, studioModel } from '../../lib/spatial/generation';
import { blenderHistoryKey } from '../../lib/spatial/blender';
import { editDraft, exampleProject, examples, inFreeWorkspace, inspirationDemo, isSiteDemo, restoreDemos } from '../../lib/spatial/demos';
import { sharedProjectPrompt } from '../../lib/spatial/sharedPrompts';
import { isFree, sourceOf } from '../../lib/spatial/free';

const reset = draft => ({draft,past:[],future:[]});
const snapshot = ({project,title,source,modify,targetFile,demo}) => ({project,title,source,modify,targetFile,demo});

export function useProjects({owner,kind,incoming,onImported,notify,showBlender}) {
  const [list,setList]=useState([]);
  const [state,setState]=useState(null);
  const [save,setSave]=useState('loading');
  const [fitKey,setFitKey]=useState(0);
  // Forking a demo changes the saved ID, but must not remount the editor.
  const [editorKey,setEditorKey]=useState(0);
  const received=useRef('');
  const committed=useRef(new WeakSet());
  const draft=state?.draft;
  const ready=!!draft;

  useEffect(()=>{
    let live=true;
    const token=new URLSearchParams(location.search).get("refine");
    const project=token?import("../../lib/agent/refine.js").then(mod=>mod.refineSession(owner,token,kind)).catch(()=>null):null;
    Promise.all([fetchProjects(owner,kind),project]).then(([rows,editing])=>{
      if(!live) return;
      const valid=rows.filter(entry=>{
        try { checkProject(kind,entry.project,true);return true; } catch { return false; }
      });
      const projects=restoreDemos(kind,valid);
      setList(projects);
      setState(reset((editing&&projects.find(p=>p.id===editing.project.id)) || projects[0] || blankProject(kind,true)));
      if (valid.length<rows.length) notify('已跳过无法读取的本地工程。');
    }).catch(()=>{if(live) setState(reset(blankProject(kind,true)));});
    return ()=>{live=false;};
  },[kind,owner,notify]);

  const open=useCallback((entry,initialAttachments=null)=>{
    checkProject(kind,entry.project,true);
    setState({...reset({...entry,updated:Date.now()}),initialAttachments});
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
        const prompt=sharedProjectPrompt(incoming.post);
        open({...newProject(kind,projectTitle(title).slice(0,30)+' · 复刻',content,id),prompt,modify:true});
        notify(prompt?'已复刻工程并填入公开提示词。':'已复刻工程，原作未公开提示词。');
      } else if (incoming.guest) {
        const {title,project,source,prompt,modify,demo,repair,repairPrompt,targetFile,effort}=incoming.guest;
        const entry={...newProject(kind,title,project,source),prompt,modify,demo,repair,repairPrompt,targetFile,effort,model:studioModel(incoming.guest)};
        // Keep guest attachments in memory through login, never in IndexedDB.
        open(entry,incoming.guest.attachments);
        if (kind==='3d' && incoming.guest.blender) showBlender(entry.id,incoming.guest.blender);
        notify('已带入登录前的创作内容。');
      }
    } catch(error){notify(error.message);}
    onImported(incoming.id);
  },[incoming,ready,owner,kind,notify,onImported,open,showBlender]);

  useEffect(()=>{
    if(!draft) return;
    let live=true;
    setList(previous=>[draft,...previous.filter(p=>p.id!==draft.id)]);
    // Pending rows are saved explicitly. Reopening a project must not write
    // an older cached copy over a checkpoint received outside this workspace.
    // A completed round is already committed by updatePending. Re-saving it
    // from this passive effect can erase the next round's request ID.
    if(draft.pending || committed.current.has(draft)){setSave('saved');return;}
    setSave('saving');
    saveProject(owner,kind,draft).then(()=>{if (live) setSave('saved');})
      .catch(()=>{if(live)setSave('error');});
    return ()=>{live=false;};
  },[owner,kind,draft]);

  function patch(values) {
    setState(current=>({...current,draft:editDraft(kind,current.draft,values)}));
  }
  function viewExample(entry) {
    setState(current=>({...reset({...entry,model:studioModel(current.draft),effort:current.draft.effort}),prior:current.prior || current}));
    setFitKey(n=>n+1);
  }
  function restoreExample() {
    if(!state.prior)return;
    const {draft:previous}=state.prior;
    setState({...state.prior,draft:{...previous,updated:Date.now()}});
    setFitKey(n=>n+1);
  }
  // A site demo needs a private identity before the first asynchronous step.
  function forGeneration() {
    if(!isSiteDemo(kind,draft.id))return draft;
    const copy=editDraft(kind,draft,{id:crypto.randomUUID()});
    setState(current=>({...current,draft:copy,prior:null}));
    return copy;
  }

  // Never apply a delayed result to the editor that happened to be open when
  // the request finished. Both the project and its segment must still match.
  function publish(previous,next,{copy,undo=false,unsavedCheckpoint=false}={}) {
    const matches=row=>row.id===previous.id && row.pending===previous.pending;
    setList(rows=>{
      const updated=rows.map(row=>matches(row)?next:row);
      return copy?[copy,...updated.filter(row=>row.id!==copy.id)]:updated;
    });
    setState(current=>{
      if(!matches(current.draft))return current;
      if(copy)return reset(copy);
      if(undo)return {draft:next,past:[...current.past.slice(-39),snapshot(current.draft)],future:[]};
      return {...current,draft:next,prior:null,unsavedCheckpoint};
    });
  }
  async function prepareGeneration(rid,hasAttachments,previous,automatic=false) {
    const next=editDraft(kind,previous,{pending:rid,pendingSince:Date.now(),checkpointAttachments:hasAttachments,segments:{number:1}});
    if(automatic){
      // A second tab may have changed the project while its preview ran.
      const saved=await updatePending(owner,kind,previous.id,previous.pending,row=>
        row.updated===previous.updated ? {...row,...next} : row);
      if(saved?.pending!==rid)return null;
    }else await saveProject(owner,kind,next);
    publish(previous,next);
    return next;
  }
  async function continueGeneration(previous,pending,segments) {
    const next=await updatePending(owner,kind,previous.id,previous.pending,row=>
      ({...row,checkpoint:previous.checkpoint,pending,segments,updated:Date.now()}));
    if(next)publish(previous,next);
    return next;
  }
  async function failGeneration(previous,failed) {
    let next;
    try {
      next=await updatePending(owner,kind,previous.id,previous.pending,row=>editDraft(kind,row,failed));
      if(!next)return false;
    } catch {
      next=editDraft(kind,previous,failed);
      notify('阶段草稿未存入本机，请释放存储空间并保留此页面。');
    }
    publish(previous,next);
    return true;
  }
  async function recordCheckpoint(requestDraft,rid,source) {
    let next=advanceCheckpoint(requestDraft,rid,source);
    let unsavedCheckpoint=false;
    try {
      const saved=await saveCheckpoint(owner,kind,requestDraft.id,rid,source);
      next=advanceCheckpoint(next,rid,saved);
    } catch {
      unsavedCheckpoint=true;
    }
    publish(requestDraft,next,{unsavedCheckpoint});
    return next;
  }
  async function syncDetached(previous) {
    // A second tab may have committed the same receipt first.
    const rows=await fetchProjects(owner,kind);
    const next=rows.find(row=>row.id===previous.id);
    if(!next)throw new Error('项目不在当前浏览器中。');
    checkProject(kind,next.project,true);
    publish(previous,next);
    const copy=rows.find(row=>row.id===previous.pending);
    if(copy)setList(list=>[copy,...list.filter(row=>row.id!==copy.id)]);
  }
  const modeRequest=useRef(0);
  useEffect(()=>()=>{modeRequest.current++;},[draft,kind,owner]);
  async function switchMode(free,onExample) {
    const request=++modeRequest.current;
    if (free===inFreeWorkspace(draft))return;
    const previous=list.find(row=>inFreeWorkspace(row)===free);
    if(!free && kind==='3d' && (!previous || isSiteDemo(kind,previous.id))) {
      // Run only source freshly loaded from our own bundle. Never auto-run a stored copy.
      try {
        const entry=await exampleProject(kind,examples[kind][0]);
        if(request!==modeRequest.current)return;
        open(entry);
        onExample(entry.project);
        return;
      } catch {
        if(request!==modeRequest.current)return;
        notify('首个示例未加载，已打开潮汐灯塔。');
        open(inspirationDemo(kind));
        return;
      }
    }
    open(previous || (free?blankProject(kind,true):inspirationDemo(kind)));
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
    setList(rows=>rows.filter(row=>row.id!==id));
    if (state.prior?.draft.id===id)setState(current=>({...current,prior:null}));
    if(draft.id===id)open(rest.find(row=>inFreeWorkspace(row)===inFreeWorkspace(draft))||rest[0]||blankProject(kind,inFreeWorkspace(draft)));
  }
  async function finishGeneration({title,project:generated,approved},rid,requestDraft,charged) {
    const previous=requestDraft.project;
    // Approval settles the pending request without creating a duplicate
    // project or undo step. Recovery uses this same path after a refresh.
    const project=approved===true?previous:generated;
    checkProject(kind,project);
    if (isFree(project)!==isFree(previous))throw new Error('返回的工程与当前创作模式不匹配。');
    const completed=settledGeneration(requestDraft,rid,'completed',undefined,undefined,charged);
    const blank=isFree(previous) && !sourceOf(previous);
    const copy=!blank && !requestDraft.modify ?
      {...newProject(kind,title,project),id:rid,tasks:completed.tasks.slice(0,1),prompt:requestDraft.prompt,modify:true,demo:requestDraft.demo,effort:requestDraft.effort,model:studioModel(requestDraft)}:null;
    const next=await updatePending(owner,kind,requestDraft.id,rid,row=>{
      if(copy)return {...row,pending:null,pendingSince:null,...clearCheckpoint};
      const untitled=row.title===(kind==='game'?'未命名游戏':'未命名场景');
      return editDraft(kind,row,{...completed,project,modify:true,repair:false,repairPrompt:'',targetFile:'',
        title:blank && untitled?title:row.title});
    },copy);
    if(!next)return null;
    committed.current.add(copy || next);
    publish(requestDraft,next,{copy,undo:!copy && !approved});
    return copy || next;
  }
  return {draft,list,open,remove,change,patch,step,save:draft?.pending && state.unsavedCheckpoint?'error':save,fitKey,editorKey,forGeneration,finishGeneration,switchMode,
    initialAttachments:state?.initialAttachments,
    prepareGeneration,continueGeneration,failGeneration,recordCheckpoint,syncDetached,viewExample,restoreExample:state?.prior ? restoreExample : null,
    undo:!!state?.past.length,redo:!!state?.future.length};
}
