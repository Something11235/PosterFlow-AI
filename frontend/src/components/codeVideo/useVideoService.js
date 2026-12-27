import { useEffect, useState } from 'react';
import { useProfile } from '../useServiceProfile.js';
import { chatAcceptsImages, chatConnection } from '../../lib/aiChat.js';
import { usePlatformStatus } from '../../lib/modelBadges.js';
import { effortOptions } from '../../lib/reasoningEffort.js';
import { astra } from '../../lib/codeVideo/director.js';

export function useVideoService(identity,project,patch,pending) {
  const profile=useProfile(identity,'codeVideo');
  const [catalog,setCatalog]=useState(null);
  const [failed,setFailed]=useState(false);
  const [attempt,retry]=useState(0);
  const [settings,setSettings]=useState(false);
  useEffect(()=>{
    const controller=new AbortController();
    async function load(){
      try {
        const response=await fetch('/api/chat/config',{signal:controller.signal});
        if(!response.ok)throw new Error();
        const data=await response.json();
        if(!Array.isArray(data?.models)||!data.models.length)throw new Error();
        if(!controller.signal.aborted)setCatalog(data);
      }catch{if(!controller.signal.aborted)setFailed(true);}
    }
    load();
    return ()=>controller.abort();
  },[attempt]);

  // A saved receipt always belongs to its original platform model, even if
  // the account's service settings have changed since the request was sent.
  const custom=!pending&&profile.mode==='own_key';
  const models=catalog?.models||[];
  const model=pending ? pending.model||astra : project.platformModel||catalog?.default_model||astra;
  const selected=models.find(m=>m.id===model);
  const paused=usePlatformStatus(model,custom?'own_key':'platform')==='paused';
  const efforts=custom?[]:effortOptions(selected?.efforts||[]);
  const standard=efforts.includes(catalog?.default_effort)?catalog.default_effort:'auto';
  const preferred=pending?.effort||project.effort;
  const effort=efforts.includes(preferred)?preferred:standard;
  const label=custom?profile.model:selected?.label;
  const unsupported=Boolean(project.images.length)&&!chatAcceptsImages(model,custom);
  let configured=Boolean(selected?.credits_per_million);
  if(custom){
    try { chatConnection(profile);configured=true; }
    catch { configured=false; }
  }
  return {profile,custom,models,model,selected,efforts,effort,label,paused,configured,unsupported,
    settings,setSettings,failed,loading:!catalog&&!failed,
    reload(){setFailed(false);retry(n=>n+1);},
    select(id){patch({platformModel:id,effort:catalog?.default_effort||'high'});},
  };
}
