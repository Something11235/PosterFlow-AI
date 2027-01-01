import {ChevronDown, Infinity as Loop} from "lucide-react";
import {effortHint, effortLabels, effortOptions} from "../lib/reasoningEffort";
import ToolbarMenu from "./agent/ToolbarMenu";
import "./chatModelMenu.css";

export function ChatEffort({efforts,value,onChange,disabled}){
  return <select className="chat-effort" aria-label="思考强度" title={effortHint}
    disabled={disabled} value={value} onChange={e=>onChange(e.target.value)}>
    {effortOptions(efforts).map(id=><option key={id} value={id}>{id==="auto"?"":"思考 · "}{effortLabels[id]}</option>)}
  </select>;
}

export default function ChatModelMenu({modelName,effortName,continuing,modelPicker,persistent,hidden,id,heading="对话模型",badge}){
  if(hidden)return null;
  const title=[modelName,effortName&&"思考 · "+effortName,persistent&&(continuing?"持续模式已开启":"持续模式")].filter(Boolean).join(" · ");
  return <ToolbarMenu id={id} name="model" label="模型与思考设置" align="right" width={322}
    title={title} aria-description={title}
    trigger={<><span>{modelName}</span>{badge}
      {effortName&&<em>{effortName}</em>}{continuing&&<Loop size={16} aria-label="持续模式已开启"/>}
      <ChevronDown size={13}/></>}>
    <div className="pa-tray-label">{heading}</div>
    {modelPicker}
    {persistent}
  </ToolbarMenu>;
}
