import ToolbarMenu from "./ToolbarMenu.jsx";
import {useId} from "react";
import {Check,ChevronDown,Coins,ShieldCheck,ShieldQuestionMark} from "lucide-react";
import {unitLabel,units} from "../../lib/agent/catalog.js";
import "./agentAccess.css";

export default function AgentAccess({automatic,change,disabled,budget,setBudget}){
  const id=useId();
  const autoHint="自动执行已授权的任务，付费操作会扣除积分。";
  let value="不限",invalid="";
  if(budget!=null&&budget!==""){
    try{value=unitLabel(units(budget))+" 积分";}
    catch(e){invalid=e.message;value="请检查";}
  }
  const controls=<div>
    <label>本次制作积分上限
      <input disabled={disabled} inputMode="decimal" value={budget??""} aria-invalid={!!invalid}
        placeholder="不限" onChange={e=>setBudget(e.target.value)}/>
    </label>
    <button type="button" disabled={disabled} onClick={()=>setBudget("")}>不设上限</button>
    {invalid?<small role="alert">{invalid}</small>:<small>留空不限，填 0 只用免费步骤。仅限本次制作，不含单独对话。</small>}
  </div>;
  return <>
    <ToolbarMenu name="permissions" label="执行权限" width={348} data-auto={automatic}
      title={automatic?"完全访问 · "+autoHint:"请求批准 · 制作前先确认"}
      trigger={<>{automatic?<ShieldCheck size={16}/>:<ShieldQuestionMark size={16}/>}<span>{automatic?"完全访问":"请求批准"}</span><ChevronDown size={13}/></>}>
      <details className="pa-permission-help">
        <summary>如何批准 Agent 的操作？<span>了解更多</span><span>收起</span></summary>
        <p>切换权限不会开始制作。你可以随时切回「请求批准」。修改或删除本机文件仍需单独确认。</p>
      </details>
      <button type="button" data-dismiss disabled={disabled} aria-label="请求批准" aria-pressed={!automatic}
        aria-describedby={id+"-ask"} onClick={()=>change(false)}>
        <span>请求批准<small id={id+"-ask"}>先查看方案，确认后再制作。</small></span>
        {!automatic&&<Check aria-hidden="true"/>}
      </button>
      <button type="button" className="pa-access-full" data-dismiss disabled={disabled} aria-label="完全访问" aria-pressed={automatic}
        aria-describedby={id+"-auto"} onClick={()=>change(true)}>
        <span>完全访问<small id={id+"-auto"}>{autoHint}</small></span>
        {automatic&&<Check aria-hidden="true"/>}
      </button>
    </ToolbarMenu>
    <ToolbarMenu name="budget" label="本次制作积分上限设置" title={"积分上限 · "+value}
      data-set={value!=="不限"} trigger={<><Coins size={16}/>{value!=="不限"&&<span>{value}</span>}</>}>
      <div className="pa-access-limit">{controls}</div>
    </ToolbarMenu>
  </>;
}
