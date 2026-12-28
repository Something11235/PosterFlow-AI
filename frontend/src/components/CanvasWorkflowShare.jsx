import FeatureGuide from "./FeatureGuide.jsx";
import {useEffect,useState} from "react";
import {records} from "../lib/creativeStore.js";
import {shareWorkflow} from "../lib/canvasWorkflow.js";
import {publishCommunityWork} from "../lib/community.js";
import "./production.css";

export default function CanvasWorkflowShare({project,owner,quote,onClose}){
  const [prompts,select]=useState([]),[recipes,list]=useState([]),[recipe,pick]=useState("");
  const images=project.nodes.filter(n=>n.type==="image");
  const [target,choose]=useState(images[0]?.id||""),[error,fail]=useState("");
  useEffect(()=>{
    let active=true;
    records(owner,"recipe").then(items=>{if(active)list(items);}).catch(e=>{if(active)fail(e.message);});
    return ()=>{active=false;};
  },[owner]);
  function start(){
    try{
      const content=shareWorkflow(project,{prompts,recipe:recipes.find(r=>r.id===recipe),target,quote});
      onClose();
      publishCommunityWork({kind:"workflow",content});
    }catch(e){fail(e.message);}
  }
  return <div className="pf-tools pf-share"><FeatureGuide name="share" title="分享工作流" />
    <small>只分享节点和参数。文件留在本机，素材变成占位符，项目名和提示词默认不公开。</small>
    {project.nodes.map((n,i)=>n.type==="prompt"&&n.text?.trim()?<label key={n.id} className="pf-row">
      <input type="checkbox" checked={prompts.includes(n.id)} onChange={e=>select(e.target.checked?[...prompts,n.id]:prompts.filter(id=>id!==n.id))}/>
      公开第 {i+1} 个节点的提示词 · {n.text.slice(0,32)}
    </label>:null)}
    {images.length>0&&recipes.length>0&&<>
      <label>套用我的单次配方<select value={recipe} onChange={e=>pick(e.target.value)}><option value="">保留原有配置</option>
        {recipes.map(r=><option key={r.id} value={r.id}>{r.title}</option>)}</select></label>
      {recipe&&<>
        <label>应用到<select value={target} onChange={e=>choose(e.target.value)}>{images.map(n=><option key={n.id} value={n.id}>{project.nodes.indexOf(n)+1} · {n.title}</option>)}</select></label>
        <small>会公开配方的提示词、模型和适用画幅等参数。参考图仅占位，沿用画布的出图张数。只改公开副本。</small>
      </>}
    </>}
    <button type="button" className="pf-primary" onClick={start}>预览并分享到广场</button>
    {error&&<p role="alert">{error}</p>}
  </div>;
}
