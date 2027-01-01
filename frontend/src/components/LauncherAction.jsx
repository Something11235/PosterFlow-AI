import {useEffect,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {MonitorDown,X} from "lucide-react";
import {inLauncher,requestLauncher} from "../lib/launcher.js";
import "./launcherAction.css";

function ToolNotice({message,onClose}){
  const dialog=useRef(null);
  useEffect(()=>{
    const el=dialog.current;el.showModal();
    return ()=>el.close();
  },[]);
  return createPortal(<dialog className="pf-launch-info" ref={dialog} aria-label="使用 PosterFlow AI启动器"
    onCancel={onClose} onClick={e=>{if(e.target===e.currentTarget)onClose();}}>
    <div>
      <button type="button" aria-label="关闭启动器提示" onClick={onClose}><X size={19}/></button>
      <MonitorDown size={26}/>
      <h3>未能打开本机工具</h3>
      <p>{message}</p>
      <footer><button type="button" onClick={onClose}>知道了</button></footer>
    </div>
  </dialog>,document.body);
}

export function LauncherAction({kind,value="",prepare,children,disabled,...props}){
  const [notice,setNotice]=useState(null),[busy,setBusy]=useState(false);
  if(!inLauncher())return null;
  async function open(){
    setBusy(true);
    try{await requestLauncher(kind,prepare?await prepare():value);}
    catch(e){setNotice(e.message||"请先检查启动器版本。");}
    finally{setBusy(false);}
  }
  return <>
    <button {...props} type="button" disabled={disabled||busy} onClick={open}>{busy?"准备中…":children}</button>
    {notice!==null&&<ToolNotice message={notice} onClose={()=>setNotice(null)}/>}
  </>;
}

// A separate, explicit handoff, never a send or an executable instruction.
export function ConfirmedDraft({onInsert,disabled}){
  const [text,keep]=useState("");
  useEffect(()=>{
    if(!inLauncher())return;
    const receive=e=>{if(typeof e.detail==="string"&&e.detail.length<=262144)keep(e.detail);};
    window.addEventListener("posterflow:confirmed-text",receive);
    return ()=>window.removeEventListener("posterflow:confirmed-text",receive);
  },[]);
  if(!text)return null;
  return <section className="pf-launch-draft"><strong>来自本机文件 · {text.length} 字符</strong>
    <textarea readOnly aria-label="本机文件内容" rows={3} value={text}/>
    <button type="button" onClick={()=>keep("")}>丢弃</button>
    <button type="button" disabled={disabled} onClick={()=>{onInsert(text);keep("");}}>追加到输入框</button>
    <small>仅带入文字。发送后所选模型将收到这些内容。</small>
  </section>;
}
