import {midjourneyModeLabel} from "../provider.js";
import {midjourneyActions,midjourneyFields,midjourneyFollowUpFields} from "../midjourney.js";
import {canvasEditCapability,canvasSelectionRegions,exportCanvasEditMask,interactiveEditInstructions} from "../canvasImageEditing.js";
import {toolFor} from "./catalog.js";

const actions={mjVariation:"variation",mjReroll:"reroll",mjUpscale:"upscale",mjCreative:"upscale_creative"};
export const linkedImage=name=>Object.hasOwn(actions,name);
export function imageAction(task,item){
  const parent=task.steps.find(s=>s.id===item.deps[0]);
  if(item.deps.length!==1||item.refs.length||!parent||toolFor(parent.tool).runner!=="image"||
    parent.model!==item.model||parent.source!==item.source||parent.source==="own_key"&&item.params.origin!==parent.params.origin)
    throw new Error("请选择同一模型、服务和计费来源的一组原图。");
  let base=parent;
  const seen=new Set();
  while(linkedImage(base.tool)){
    if(seen.has(base.id))throw new Error("图片来源不完整。");
    seen.add(base.id);
    base=task.steps.find(s=>s.id===base.deps[0]);
    if(!base)throw new Error("缺少原始生图步骤。");
  }
  const fields=midjourneyFields(base.model,base.params.settings,base.refs.length||Number(base.tool==="reference"));
  if(linkedImage(parent.tool))fields.mj_action=actions[parent.tool];
  const images=parent.status==="done"?parent.outputs.filter(f=>f.kind==="image"):Array(4).fill(null);
  const action=midjourneyActions({model:item.model,status:"completed",images,parameters:fields})
    .find(a=>a.id===actions[item.tool]);
  if(!action)throw new Error("原图不能用于这项操作，请核对模型、高清模式和上一步操作。");
  const index=Number(item.params.index??1);
  const whole=action.id==="reroll";
  if(!whole&&(!Number.isInteger(index)||index<1||index>images.length))throw new Error("请在原图范围内选择序号。");
  return {charge:action.credits,detail:(whole?"整组":"第 "+index+" 张")+"，沿用原图 "+midjourneyModeLabel(item.model,fields)+" 模式，交付 "+action.count+" 张。",
    body:{count:action.count,...midjourneyFollowUpFields({id:parent.rid,model:item.model,parameters:fields},action,index)}};
}

export const editMethod=model=>{
  const capability=canvasEditCapability(model);
  return capability.mask?"mask":["region","interactive"].includes(capability.kind)?capability.kind:null;
};
export function region(params){
  const values=[params.p0,params.p1,params.p2,params.p3].map(n=>n==null||String(n).trim()===""?NaN:Number(n));
  const [x,y,w,h]=values;
  if(!values.every(Number.isFinite)||x<0||y<0||w<=0||h<=0||x+w>100||y+h>100)
    throw new Error("请用百分数指定完全在原图内的重绘区域。");
  return {left:x,top:y,width:w,height:h};
}
export async function areaEdit(step,file,prompt){
  const rect=region(step.params);
  const target={getBoundingRect:()=>({left:0,top:0,width:100,height:100})};
  const shapes=[{posterflowType:"annotation-shape",width:rect.width,height:rect.height,
    getBoundingRect:()=>rect,calcTransformMatrix:()=>[1,0,0,1,rect.left+rect.width/2,rect.top+rect.height/2]}];
  const type=editMethod(step.model);
  if(type==="region")return {prompt,selectionRegions:canvasSelectionRegions(target,shapes)};
  if(type==="interactive"){
    const box=interactiveEditInstructions(target,shapes);
    if(!box)throw new Error("选区太小，请放大后重试。");
    return {prompt:"只修改原图中以下选区，保留其他区域。"+box+"\n"+prompt};
  }
  if(type!=="mask")throw new Error("所选模型不支持选区重绘。");
  const maskBlob=await exportCanvasEditMask(target,shapes,file);
  if(!maskBlob)throw new Error("重绘区域太小，请重新选择。");
  return {prompt,maskBlob};
}
