import {useEffect,useRef,useState} from "react";
import {listAvailableVoices} from "../../lib/agent/voices.js";

export default function VoiceChoice({options,params,patch,disabled}){
  const [page,set]=useState(null),[error,report]=useState(""),[busy,wait]=useState(false);
  const service=useRef(null);
  useEffect(()=>()=>service.current?.abort(),[]);
  async function load(number){
    const controller=new AbortController();
    service.current=controller;
    wait(true);report("");
    try{
      const result=await listAvailableVoices({...options,signal:controller.signal},number);
      set(result);
      if(params.voiceGrant&&!result.voices.some(v=>v.grant===params.voiceGrant))patch({voiceGrant:"",rights:false});
    }catch(e){report(e.message);}
    finally{wait(false);service.current=null;}
  }
  return <>
    <div className="pf-row">
      <button type="button" disabled={disabled||busy} onClick={()=>load(page?.page||params.voicePage||1)}>
        {busy?"读取中…":page?"刷新音色":"读取我的可用音色"}</button>
      {page?.page>1&&<button disabled={busy} onClick={()=>load(page.page-1)}>上一页</button>}
      {page?.more&&<button disabled={busy} onClick={()=>load(page.page+1)}>下一页</button>}
    </div>
    {error&&<p role="alert">{error}</p>}
    {page?.voices.length>0?<label>本次个人音色<select disabled={busy} value={params.voiceGrant||""}
      onChange={e=>patch({voiceGrant:e.target.value,voicePage:page.page,rights:false})}>
      <option value="">请选择本人可用的音色</option>
      {page.voices.map(v=><option key={v.grant} value={v.grant}>{v.description||v.id} · {v.id.slice(-6)}</option>)}
    </select></label>:page&&<small>本页没有可用音色。请在音频工作区核对注册与有效期。</small>}
    {params.voiceGrant&&!page&&<small>已选择音色，执行前会重新核对状态。展开列表可以更换。</small>}
  </>;
}
