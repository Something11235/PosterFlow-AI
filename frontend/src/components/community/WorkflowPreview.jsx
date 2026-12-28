import FeatureGuide from "../FeatureGuide.jsx";
import "../production.css";

const labels={image:"生图",video:"视频",tts:"语音合成",audio:"音频",frame:"尾帧",prompt:"提示词",reference:"参考素材"};
export default function WorkflowPreview({value,guide=false}){
  if(value?.format!=="posterflow-workflow-1"||!Array.isArray(value.nodes)||!Array.isArray(value.edges))return <p role="alert">工作流版本已失效。</p>;
  return <div className="pf-tools cq-workflow">
    <strong>公开预览 · {value.nodes.length} 个节点，{value.edges.length} 条连接</strong>{guide&&<FeatureGuide name="workflow" title="复制工作流" compact/>}
    <ol>{value.nodes.map((node,i)=>{
      const source=value.edges.filter(([,b])=>b===i).map(([a])=>a+1);
      return <li key={i}>
        {labels[node.type]||"失效节点"}{node.type==="reference"?" · 待替换"+({audio:"音频",document:"文档",image:"图片",video:"视频"}[node.assetKind]||"素材"):""}
        {node.model&&<small> · {node.model}</small>}
        {!!source.length&&<small> ← {source.join("、")}</small>}
        {node.type==="prompt"&&<p>{node.text||"由使用者填写"}</p>}
        {Object.keys(node.params||{}).length>0&&<small style={{display:"block"}}>{Object.entries(node.params).map(([key,v])=>key+" = "+(v===""?"自动":String(v))).join(" · ")}</small>}
      </li>;
    })}</ol>
    <small>复制到当前浏览器的独立画布，替换占位素材后查看最新报价。复制不会生成，也不扣积分。</small>
  </div>;
}
