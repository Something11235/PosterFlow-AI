import {useEffect,useRef,useState} from "react";
import {toolFor,unitLabel} from "../../lib/agent/catalog.js";
import {agentRequest} from "../../lib/agent/server.js";
import {canReadOriginal,readOriginal} from "../../lib/agent/original.js";
import {saveBrowserFile} from "../../lib/browserSave.js";

const labels={ready:"待执行",running:"待重连",unknown:"原单待确认",paused:"已暂停",received:"已结算",done:"已交付",failed:"失败"};
export default function RemoteTask(props){
  const {row,authHeaders,onImport,reset,report}=props;
  const [state,set]=useState(row),[busy,wait]=useState(false);
  const [history,versions]=useState(null),[downloads,show]=useState(null);
  const request=useRef(null),latest=useRef(row);
  useEffect(()=>()=>request.current?.abort(),[]);
  const held=state.steps.reduce((n,s)=>n+(s.reserved||0),0);
  const past=state.version!==row.version;
  const path="/"+row.id+"/versions";
  async function run(fn){
    if(request.current)return;
    const controller=new AbortController();
    request.current=controller;wait(true);report("");
    try{await fn(controller.signal);}
    catch(e){if(!controller.signal.aborted)report(e.message||"暂时无法核对，请稍后重试。");}
    finally{request.current=null;wait(false);}
  }
  function lookup(s,read){
    return run(async signal=>{
      show(null);
      const res=read?await readOriginal(props,state,s,signal):
        await agentRequest(authHeaders,"/"+state.id,{action:"receipt",version:state.version,id:s.id,rid:s.rid});
      if(signal.aborted)return;
      if(!past)latest.current=res.task;
      set(res.task);
      if(res.files?.length)show({rid:s.rid,files:res.files});
    });
  }
  function choose(number){
    return run(async()=>{
      const task=number===row.version?latest.current:(await agentRequest(authHeaders,path+"/"+number)).task;
      set(task);show(null);
    });
  }
  return <section className="pa-library">
    <h2>任务 {row.id.slice(-6)} · v{state.version}</h2>
    <p>本机缺少原工程。已保存的平台订单可以查单并取回仍可用的文件。继续制作需从原浏览器导出工程包。这里不会重新提交。</p>
    <div>已结算 {unitLabel(state.spent)} · 在途 {unitLabel(held)} · 已授权 {unitLabel(state.policy.budget)} 积分</div>
    {row.version>1&&!history&&<button type="button" disabled={busy}
      onClick={()=>run(async()=>versions((await agentRequest(authHeaders,path)).versions))}>查看服务端历史版本</button>}
    {history&&<label>查看版本<select value={state.version} disabled={busy} onChange={e=>choose(+e.target.value)}>
      <option value={row.version}>v{row.version} · 最新</option>
      {history.map(v=><option key={v.version} value={v.version}>v{v.version} · 只读</option>)}
    </select></label>}
    {state.steps.map(s=><details className="pa-step" key={state.version+"-"+s.id}>
      <summary><strong>{toolFor(s.tool).name}</strong>　{labels[s.state]}</summary>
      <div className="pa-step-body"><small>原请求号　{s.rid}</small>
        <small>{s.outputs.length} 个文件 · {s.source==="own_key"?"自带 Key，服务商费用未知":s.receipt?unitLabel(s.receipt.units)+" 积分":s.model||"本机"}</small>
        {s.approval>0&&<p>原单待核准 {unitLabel(s.approval)} 积分。请返回原工程核对。</p>}
        {!past&&s.sent&&!s.receipt&&<button type="button" disabled={busy} onClick={()=>lookup(s,false)}>查询原账单</button>}
        {canReadOriginal(s)&&(!past||s.receipt)&&<button type="button" disabled={busy} onClick={()=>lookup(s,true)}>取回原单文件</button>}
        {downloads?.rid===s.rid&&downloads.files.map((f,i)=><button key={i} type="button" disabled={busy}
          onClick={()=>run(()=>saveBrowserFile(f.name,()=>Promise.resolve(f.blob)))}>下载 {f.name}</button>)}
      </div>
    </details>)}
    {busy&&<p role="status">正在核对进度…</p>}
    {!past&&<label>重连此工程<input type="file" accept=".pfagent.zip" disabled={busy} onChange={e=>{
      const file=e.target.files[0];if(file)run(()=>onImport(file,state));e.target.value="";
    }}/></label>}
    <button type="button" onClick={()=>reset()}>返回新建任务</button>
  </section>;
}
