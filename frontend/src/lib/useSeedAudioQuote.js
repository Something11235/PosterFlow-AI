import { useCallback, useEffect, useRef, useState } from 'react';
import { buildSeedAudioRequest, fetchSeedAudioQuote, readSeedAudioDuration, seedAudioUrl } from './seedAudio.js';

// Only metadata is read in the browser. Signed upload durations and server pricing take precedence.
export function useSeedAudioQuote(values,references=[],config,{enabled=true}={}) {
  const [revision,setRevision]=useState(0);
  const refresh=useCallback(()=>setRevision(value=>value+1),[]);
  const known=useRef(new Map());
  const [measurements,setMeasurements]=useState(null);
  const [response,setResponse]=useState(null);
  const hasVideo=references.some(ref=>ref.kind==='video');
  const targets=references.filter(ref=>(ref.kind==='video' || !hasVideo && ref.kind==='audio') &&
    seedAudioUrl(ref.url) && !ref.duration_receipt && !(Number.isSafeInteger(ref.duration_ms) && ref.duration_ms>0));
  const targetKey=enabled && targets.length ? JSON.stringify(targets.map(({kind,url})=>[kind,url])) : '';
  const measuring=Boolean(targetKey) && (measurements?.key!==targetKey || measurements.revision!==revision);

  useEffect(()=>{
    if (!targetKey) return;
    const controller=new AbortController();
    const read=async ([kind,url])=>{
      if (known.current.has(url)) return [url,known.current.get(url)];
      try {
        const ms=await readSeedAudioDuration(url,kind,controller.signal);
        if (!controller.signal.aborted) known.current.set(url,ms);
        return [url,ms];
      } catch { return [url,null]; }
    };
    Promise.all(JSON.parse(targetKey).map(read)).then(entries=>{
      if (!controller.signal.aborted) setMeasurements({key:targetKey,revision,entries:new Map(entries)});
    });
    return ()=>controller.abort();
  },[targetKey,revision]);

  const measured=targetKey && !measuring ? measurements.entries : null;
  const resolved=references.map(ref=>measured?.get(ref.url) ? {...ref,duration_ms:measured.get(ref.url)} : ref);
  let body='',validation='';
  if (enabled && !measuring) {
    try { body=JSON.stringify(buildSeedAudioRequest(values,resolved,{forQuote:true})); }
    catch (error) { validation=error.message; }
  }
  const priceVersion=config?.pricing?.version;
  useEffect(()=>{
    if (!body) return;
    const controller=new AbortController();
    const timer=setTimeout(async ()=>{
      try {
        const quote=await fetchSeedAudioQuote(JSON.parse(body),{signal:controller.signal});
        if (!controller.signal.aborted) setResponse({body,revision,priceVersion,quote});
      } catch (err) {
        const error=err.code==='SEED_AUDIO_DURATION_REQUIRED'
          ? '无法读取素材时长，请上传原文件或更换可播放的 HTTPS 链接。' : err.message || '暂时无法取得报价。';
        if (!controller.signal.aborted) setResponse({body,revision,priceVersion,error});
      }
    },300);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[body,revision,priceVersion]);

  const current=body && response?.body===body && response.revision===revision && response.priceVersion===priceVersion ? response : null;
  return {quote:current?.quote??null,pending:measuring||Boolean(body&&!current),measuring,error:current?.error||'',
    validation,references:resolved,refresh};
}
