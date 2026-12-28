import {useState} from "react";
import {Archive,RotateCcw,Download} from "lucide-react";
import {history,relink} from "../../lib/agent/store.js";
import {saveBrowserFile} from "../../lib/browserSave.js";
import Delivery from "./Delivery.jsx";

const clean=name=>name.replace(/[\\/:*?"<>|\p{Cc}]/gu,"-").slice(0,66);
export default function TaskFiles({owner,row,busy,report,say,reset,openProject}){
  const [snapshots,list]=useState([]),[view,select]=useState(null),[writing,wait]=useState(false);
  async function backUp(item){
    wait(true);report("");
    try{
      const result=await saveBrowserFile(clean(item.title)+"-v"+item.version+".pfagent.zip",async()=>{
        const {exportAgent}=await import("../../lib/agent/archive.js");
        return exportAgent(owner,item);
      });
      if(result!=="cancelled")say("已导出第 "+item.version+" 版工程包，包含所选原件，请妥善保管。");
    }catch(e){report(e.message);}finally{wait(false);}
  }
  async function connect(file,item){
    if(!file)return;
    try{await relink(owner,item,file);say("原件摘要一致，已重连。");report("");}
    catch(e){report(e.message);}
  }
  const copy=item=>reset({goal:item.goal,assets:item.assets,options:{uploadsOnly:item.policy.uploadsOnly,budget:"0"}});
  return <details className="pa-records" onToggle={e=>{
    if(e.currentTarget.open)history(owner,row.id).then(list).catch(e=>report(e.message));
    else select(null);
  }}>
    <summary><Archive size={15}/> 工程包与历史版本</summary>
    <div className="pa-record-body">
      <div className="pf-row">
        <button disabled={busy||writing} onClick={()=>backUp(row)}><Download size={15}/>{writing?"打包中":"下载 Agent 工程包"}</button>
        <button disabled={busy} onClick={()=>copy(row)}><RotateCcw size={14}/>复用本次要求</button>
      </div>
      <p>含本次要求、所选原件、分镜引用的素材和已完成的文件。回到新建页选择“添加文件”导入，副本不继承付款授权。</p>
      {row.assets.length>0&&<details><summary>重连附件</summary>
        {row.assets.map(item=><label key={item.id}>{item.name}<input type="file" disabled={busy} onChange={e=>{
          void connect(e.target.files[0],item);e.target.value="";
        }}/></label>)}
      </details>}
      {!!snapshots.length&&<div className="pf-row">{snapshots.map(item=>
        <button key={item.version} aria-pressed={item.version===view?.version}
          onClick={()=>select(item.version===view?.version?null:item)}>第 {item.version} 版</button>)}</div>}
      {view&&<><div className="pf-row">
        <button disabled={writing} onClick={()=>backUp(view)}>导出第 {view.version} 版</button>
        <button disabled={busy} onClick={()=>copy(view)}>按这版要求新建</button>
        <button onClick={()=>select(null)}>收起预览</button>
      </div>
      <Delivery key={view.version} owner={owner} task={view} select={()=>{}} openProject={view.version===row.version?openProject:null} report={report}/></>}
    </div>
  </details>;
}
