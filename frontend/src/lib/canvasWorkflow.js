import {newCanvasNode, CANVAS_NODE_TYPES} from "../components/creationCanvasLayout.js";
import {connectCanvasNodes} from "./creationCanvasProject.js";
import {publicText} from "./creativeRecipe.js";

const format="posterflow-workflow-1";
const fields=new Set(("size resolution duration imageMode aspect_ratio ratio generation_type workflow task "+
  "omni_reference_task_type mj_speed mj_action mj_hd mj_thinking audio generate_audio watermark return_last_frame seed output_format").split(" "));
const sound=new Set(["mode","output_format","speed","volume","language_code","watermark"]);
const unsafe=/(?:sk[-_]|pk[-_]|sb_secret_|AIza|gh[pousr]_)[\w-]{6,}|[a-z]{2,15}:\/\/|(?:api[_ -]?key|secret|token|authorization|password|signature|密钥)\s*[:=：]|[A-Za-z0-9_+/=-]{80,}/i;
const modelId=v=>typeof v==="string"&&/^[\w.-]{1,80}$/.test(v)&&!unsafe.test(v);
function paramsOf(values,keys) {
  return Object.fromEntries(Object.entries(values||{}).filter(([k,v])=>keys.has(k)&&(
    typeof v==="boolean"||Number.isFinite(v)&&Math.abs(v)<=2147483647
    ||typeof v==="string"&&/^[\w.:-]{0,40}$/.test(v)&&!unsafe.test(v))));
}
export const canvasPortableParams=(values,audio=false)=>paramsOf(values,audio?sound:fields);

function safePrompt(value) {
  const clean=publicText(value);
  if(unsafe.test(clean))throw new Error("提示词可能含凭据或链接，请移除后再公开。");
  return clean;
}

function requireGraph(value) {
  if(value?.format!==format||!Array.isArray(value.nodes)||value.nodes.length<2||value.nodes.length>100
    ||!Array.isArray(value.edges)||!value.edges.length||value.edges.length>256)throw new Error("工作流需要 2 至 100 个节点和 1 至 256 条连线。");
}

// Node and asset identifiers, provider addresses, actions, filenames and history never enter the public graph.
export function shareWorkflow(project, {prompts=[],recipe,target,quote}={}) {
  const ids=new Map(project.nodes.map((n,i)=>[n.id,i]));
  const nodes=project.nodes.map(n=>{
    const audio=n.type==="tts"||n.type==="audio";
    const model=audio?n.audioValues?.model||n.model:["image","video"].includes(n.type)?n.model||quote?.(n,project)?.model:null;
    return {type:n.type,x:Math.round(n.x||0),y:Math.round(n.y||0),
      ...(n.type==="reference"&&n.assetKind&&{assetKind:n.assetKind}),
      ...(n.type==="prompt"&&prompts.includes(n.id)&&{text:safePrompt(n.text)}),
      ...(modelId(model)&&{model}),
      ...(model&&{params:paramsOf(audio?n.audioValues:n.params,audio?sound:fields)})};
  });
  let edges=project.edges.map(e=>[ids.get(e.from),ids.get(e.to)]);
  if(recipe){
    const index=ids.get(target),node=nodes[index];
    if(node?.type!=="image"||!modelId(recipe.model))throw new Error("请选择适用此配方的生图节点。");
    node.model=recipe.model;
    node.params=paramsOf({...recipe.mjSettings,size:recipe.size,resolution:recipe.resolution},fields);
    // A shared prompt node can also drive other shots. Leave it untouched.
    edges=edges.filter(([a,b])=>b!==index||nodes[a]?.type!=="prompt");
    const y=Math.max(...nodes.map(n=>n.y))+215;
    edges.push([nodes.length,index]);
    nodes.push({type:"prompt",text:safePrompt(recipe.prompt+(recipe.negativePrompt?"\n避免："+recipe.negativePrompt:"")),x:node.x-290,y});
    const existing=edges.filter(([,b])=>b===index).length-1;
    for(let i=existing;i<(recipe.refs?.length||0);i++){
      edges.push([nodes.length,index]);
      nodes.push({type:"reference",assetKind:"image",x:node.x-290,y:y+215*(i-existing+1)});
    }
  }
  const graph={format,nodes,edges};
  restoreWorkflow(graph);
  return graph;
}

export function restoreWorkflow(value,name="复用的工作流") {
  requireGraph(value);
  const nodes=value.nodes.map((item,i)=>{
    const {type,x,y,assetKind,model,text,params}=item||{};
    if(!Object.hasOwn(CANVAS_NODE_TYPES,type)||![x,y].every(v=>Number.isSafeInteger(v)&&Math.abs(v)<=100000)
      ||model!=null&&!modelId(model)||assetKind!=null&&!["image","audio","video","document"].includes(assetKind))
      throw new Error("第 "+(i+1)+" 个节点已失效，请联系作者重新分享。");
    const node=newCanvasNode(type,x,y);
    if(type==="reference"&&assetKind)node.assetKind=assetKind;
    if(type==="prompt"&&typeof text==="string")node.text=safePrompt(text);
    if(["audio","tts"].includes(type)){
      if(model&&model!==node.model)throw new Error("第 "+(i+1)+" 个音频节点需要的模型已变更，请联系作者调整。");
      node.audioValues={...node.audioValues,...paramsOf(params,sound)};
    }else if(["image","video"].includes(type)){
      if(model)node.model=model;
      node.params=paramsOf(params,fields);
    }
    return node;
  });
  let project={name,canvasView:"graph",nodes,edges:[],workflowCopy:true};
  for(const e of value.edges){
    if(!Array.isArray(e)||e.length!==2||!e.every(i=>Number.isInteger(i)&&nodes[i]))throw new Error("工作流有连线指向失效节点。");
    project=connectCanvasNodes(project,nodes[e[0]].id,nodes[e[1]].id);
  }
  return project;
}
