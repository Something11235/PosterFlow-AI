import {useEffect,useEffectEvent,useRef,useState} from 'react';
import {watchStudioRequest} from '../../lib/spatial/recovery';

export function useStudioRecovery(rows,jobs,book,owner,service) {
  const trackers=useRef(new Map());
  const [states,setStates]=useState(new Map());
  const headers=useEffectEvent(()=>service.authHeaders);
  const refresh=useEffectEvent(()=>Promise.resolve(service.onAccountRefresh?.()).catch(()=>{}));
  useEffect(()=>{
    const live=trackers.current;
    return ()=>{for(const stop of live.values())stop();live.clear();};
  },[]);
  useEffect(()=>{
    if(owner==='guest')return;
    const live=trackers.current;
    const waiting=new Map(rows.filter(row=>row.pending && !jobs.has(row.id)).map(row=>[row.pending,row]));
    for(const [id,stop] of live){
      if(waiting.has(id))continue;
      stop();
      live.delete(id);
      setStates(before=>{const next=new Map(before);next.delete(id);return next;});
    }
    for(const [id,draft] of waiting) {
      if(live.has(id))continue;
      const status=value=>setStates(before=>before.get(id)===value?before:new Map(before).set(id,value));
      status('checking');
      live.set(id,watchStudioRequest(draft,{book,headers:()=>headers(),refresh:()=>refresh(),status}));
    }
  },[rows,jobs,owner,book]);
  return states;
}
