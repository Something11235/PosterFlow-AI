import {useState,useEffect} from "react";
import {toolFor} from "../../lib/agent/catalog.js";
import {parseProposal} from "../../lib/agent/proposal.js";
import {readOutput} from "../../lib/agent/store.js";

export default function Proposal({owner,task,file,choose}){
  const [result,set]=useState(null),[selected,pick]=useState([]),[issue,report]=useState("");
  useEffect(()=>{
    let current=true;
    readOutput(owner,file,true).then(blob=>blob.text()).then(text=>{
      if(current)set(parseProposal(JSON.parse(text),task.policy));
    }).catch(e=>{if(current)report(e.message);});
    return ()=>{current=false;};
  },[owner,file,task.policy]);
  return <div className="pa-suggestions">
    <strong>选择要加入新版的建议</strong>
    <small>仅生成新方案。确认授权前不会执行。</small>
    {issue&&<p role="alert">{issue}</p>}
    {result?.steps.map((s,i)=><label key={i} className="pa-check">
      <input type="checkbox" checked={selected.includes(i)} onChange={e=>pick(e.target.checked?[...selected,i]:selected.filter(n=>n!==i))}/>
      <span>{toolFor(s.tool).name}{toolFor(s.tool).paid?" · 需授权":""}　{s.reason}</span></label>)}
    <button onClick={()=>choose(result,selected)} disabled={!selected.length}>加入新方案</button>
  </div>;
}
