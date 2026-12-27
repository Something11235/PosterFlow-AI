import {useLayoutEffect,useRef,useState} from 'react';
import {checkpointOf} from '../../lib/spatial/generation';

// The request belongs to the workspace, not to the replaceable prompt editor.
// Only the visible stage subscribes to source chunks. They are never executed,
// used for billing, or treated as a durable continuation checkpoint.
function previewFeed(initial) {
  let source=initial;
  const listeners=new Set();
  return {
    subscribe(fn){listeners.add(fn);return ()=>listeners.delete(fn);},
    read:()=>source,
    replace(text){source=text;for(const fn of listeners)fn();},
  };
}

export function useStudioJobs(kind,selected,visible,onRunningChange) {
  const foreground=useRef(null);
  const running=useRef(new Map());
  const [jobs,setJobs]=useState(new Map());
  const [reports,setReports]=useState(new Map());
  useLayoutEffect(()=>{
    foreground.current={selected,visible};
    return ()=>{foreground.current=null;};
  },[selected,visible]);

  function acknowledge(id) {
    setReports(prev=>{
      if(!prev.has(id))return prev;
      const next=new Map(prev);
      next.delete(id);
      return next;
    });
  }
  function startJob(draft,attachments,persistent) {
    let {id}=draft;
    const registry=running.current;
    if(registry.has(id))return;
    const feed=previewFeed(checkpointOf(draft));
    const active=()=>!!foreground.current && registry.get(id)?.feed===feed;
    function update(values) {
      if(!active())return;
      registry.set(id,{...registry.get(id),...values});
      setJobs(new Map(registry));
    }
    const receiving=()=>{
      if(!registry.get(id)?.receiving)update({receiving:true});
    };
    const stop=()=>{
      if(!active() || registry.get(id).phase==='stopping')return;
      update({phase:'stopping'});
      persistent?.stop();
    };
    registry.set(id,{feed,attachments,phase:draft.pending?'query':'generating',receiving:false,stop,plan:persistent?.plan});
    setJobs(new Map(registry));
    if(registry.size===1)onRunningChange?.(kind,true);
    return {
      active,receiving,
      progress(values){update(values);},
      // "Generate new" on a populated project creates a copy. Subsequent
      // rounds and the stop button must follow it, not the source project.
      follow(nextId) {
        if(!active() || registry.has(nextId))return nextId===id;
        const job=registry.get(id);
        registry.delete(id);
        id=nextId;
        registry.set(id,job);
        setJobs(new Map(registry));
        return true;
      },
      stopped:()=>registry.get(id)?.phase==='stopping',
      foreground:()=>active() && foreground.current.visible && foreground.current.selected===id,
      onSegmentStart:feed.replace,
      onStudioDelta(text) {
        if(!active())return;
        receiving();
        feed.replace(feed.read()+text);
      },
      report(result,projectId=id) {
        if(active())setReports(prev=>new Map(prev).set(projectId,result));
      },
      end() {
        if(!active())return;
        registry.delete(id);
        setJobs(new Map(registry));
        if(!registry.size)onRunningChange?.(kind,false);
      }
    };
  }
  return {jobs,startJob,report:reports.get(selected),acknowledge};
}
