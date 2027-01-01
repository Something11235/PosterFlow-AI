import {newCanvasNode} from "../../components/creationCanvasLayout.js";
import {connectCanvasNodes} from "../creationCanvasProject.js";
import {constraints} from "./plan.js";
import {pictureSetup} from "./pictureOrder.js";
import {artworkText} from "./pictureLanguage.js";

// A still has no timeline. Each requested output is a separate editable
// root. Models returning a fixed grid use exactly one native request.
export function buildPictureCanvas({goal,instruction="",assets=[],options={},context={},model}){
  const script=String(goal||"").trim();
  const policy=constraints(instruction?instruction+"\n"+script:script,options,null);
  if(policy.uploadsOnly)throw new Error("已选择只用提供的素材。请取消这一限制后再搭建生图画布。");
  const files=assets.map(({assetKind:kind,assetId:id,filename:name,size})=>{
    if(!id||kind!=="image")throw new Error("生图需要图片文件，请检查制作附件。");
    return {id,name,kind,size};
  });
  const {selected,spec,settings,quantity,fixed}=pictureSetup({goal:script,assets:files,context,model});
  const count=fixed?1:quantity;
  const prompt=artworkText(script).replace(/^(?:请|帮我|给我)?(?:搭建|搭|建)(?:一张|一个|个)?(?:生图)?画布[，,。\s]*/,"").trim();
  const title=script.match(/[《「“]([^》」”\n]{1,30})[》」”]/)?.[1]||prompt.split(/[，。\n]/)[0].slice(0,24)||"生图";
  let graph={name:title+" · Agent",canvasView:"graph",nodes:[],edges:[],storyboard:{script,shots:[]},
    film:{ratio:["9:16","3:4","2:3","4:5","1:4","1:8"].includes(spec.ratio)?"9:16":"16:9"}};
  const height=Math.max(count*300,files.length*226+236);
  const inputs=[{...newCanvasNode("prompt",0,0,"画面提示词"),text:prompt||script},...files.map((file,index)=>({
    ...newCanvasNode("reference",0,236+index*226,"参考素材 "+(index+1)),
    filename:file.name,assetKind:"image",assetId:file.id,
  }))];
  graph.nodes.push(...inputs);
  const imageIds=[];
  for(let i=0;i<count;i++){
    const image={...newCanvasNode("image",353,(height-count*300)/2+i*300,
      count>1?"生图 "+(i+1):"生图"),model:selected.value,params:{...settings}};
    graph.nodes.push(image);
    for(const input of inputs)graph=connectCanvasNodes(graph,input.id,image.id);
    imageIds.push(image.id);
  }
  graph.agentDraft={id:crypto.randomUUID(),version:1,seconds:null,
    maxUnits:policy.onlyPlan?0:policy.budget,allowCustom:!policy.onlyPlan&&policy.allowCustom,
    nodeIds:graph.nodes.map(n=>n.id),imageIds,videoIds:[],shotIds:[]};
  return graph;
}
