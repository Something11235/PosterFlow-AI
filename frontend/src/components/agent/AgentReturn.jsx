import {useEffect,useState} from "react";
import {ArrowLeft,Check} from "lucide-react";
import {openCreativeProject} from "../../lib/creativeProjects.js";
import {refineSession,bringBack} from "../../lib/agent/refine.js";
import "./return.css";

export default function AgentReturn({owner,area,token}){
  const [session,set]=useState(null),[error,report]=useState(""),[busy,wait]=useState(false);
  useEffect(()=>{
    let stale=false;
    refineSession(owner,token,area).then(s=>{if(!stale)set(s);}).catch(e=>{if(!stale)report(e.message);});
    return ()=>{stale=true;};
  },[owner,area,token]);
  if(!session)return null;
  async function useChanges(){
    wait(true);report("");
    try{await bringBack(owner,session);}
    catch(e){report(e.message);wait(false);}
  }
  return <aside className="agent-return" aria-label="返回 Agent">
    <button type="button" disabled={busy} onClick={()=>openCreativeProject("agent",session.taskId)}><ArrowLeft size={15}/>返回 Agent</button>
    <span title={session.title}>{session.title} · v{session.version}</span>
    <button type="button" disabled={busy} onClick={useChanges}><Check size={16}/>{busy?"核对版本中":"带回精修版"}</button>
    {error&&<small role="alert">{error}</small>}
  </aside>;
}
