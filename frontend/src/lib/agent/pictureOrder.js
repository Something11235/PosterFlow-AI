// Text can describe the artwork. Only the live user gesture supplies the model,
// budget, account, selected production files and permission to submit one job.
import {canvasGenerationSettings,canvasEffectiveControls} from "../creationCanvasGeneration.js";
import {UNITS,unitLabel} from "./catalog.js";
import {checkPlan} from "./state.js";
import {constraints,createStep} from "./plan.js";
import {serviceModels,pricePreview,checkMediaPlan} from "./serviceChoices.js";
import {requestedModel} from "./modelIntent.js";
import {framing,unsupportedFrame} from "./visualIntent.js";
import {imageResolutionSpec,IMAGE_RATIOS,MIDJOURNEY_V9} from "../provider.js";
import {pausedModelMessage} from "../modelBadges.js";
import {quantities} from "../productionInstructions.js";

const shortTitle=goal=>(goal.match(/[《「“]([^》」”\n]{1,30})[》」”]/)?.[1]||goal.split(/[。\n]/)[0].slice(0,30))+" · 对话生图";
const platform=context=>({...context,billingMode:"platform"});
export function pictureModels(assets=[],context={}){
  const item=createStep(assets.length?"reference":"generate",{},[],assets.map(a=>a.id));
  return serviceModels(item,platform(context),null,{}, {assets,steps:[item]})
    .filter(o=>!pausedModelMessage(o.value,"platform",context.modelHealth));
}

function parameter(control,value){
  return control.options?.find(opt=>[opt.label,opt.value].some(v=>String(v).toLowerCase()===value.toLowerCase()));
}
// Premium modes are explicit choices. Descriptive words like “高清照片” alone
// must not silently authorize an extra charge in automatic mode.
const mjModes=["普通","高清","思考","高清＋思考"];
export function pictureSettings(step,context,refs,{ratio,resolution,mjMode="普通"}){
  const params=step.model===MIDJOURNEY_V9?{
    mj_hd:mjMode.includes("高清"),mj_thinking:mjMode.includes("思考"),mj_speed:"fast"
  }:{};
  const settings=canvasGenerationSettings({kind:"image",model:step.model,params,context,billingMode:step.source});
  const controls=canvasEffectiveControls(settings,refs);
  for(const [key,value] of [["resolution",resolution],["ratio",ratio]]){
    if(!value)continue;
    const field=controls.find(c=>key==="ratio"?/画幅|比例/.test(c.label):c.key==="resolution"||/清晰度/.test(c.label));
    const option=field&&parameter(field,value);
    if(!option||field.disabled&&field.effectiveValue!==option.value){
      const values=field&&!field.disabled?field.options?.filter(o=>o.value).map(o=>o.label):[];
      throw Object.assign(new Error("当前模型不支持 "+value+"，请换一个"+(key==="ratio"?"画幅":"清晰度")+"或模型。"),
        {choice:{kind:key,values:values||[]}});
    }
    params[field.key]=option.value;
  }
  return params;
}
// Count requested outputs, never reference numbers or scene objects.
const batch=/(?:生成|绘制|制作|输出|交付|出图|生图|画|做|直接给我|给我来|给我|来|创作|要|出|总共|数量|张数|一共|先|^)(?:出|一共|想要|为|是|改成|改为|[:：])?\s*(\d+)\s*(?:张|幅)(?!参考|原图|素材|照片作为|图片作为)/g;
export function requestedQuantity(goal){
  const text=quantities(goal.normalize("NFKC"));
  const numbers=new Set([...text.matchAll(batch)].map(m=>Number(m[1])));
  if(numbers.size>1)throw Object.assign(new Error("想先生成几张图片？"),{choice:{kind:"quantity",values:["1 张","2 张","3 张","4 张"]}});
  return [...numbers][0];
}
export function chooseQuantity(goal,value){
  const n=parseInt(value,10);
  if(!Number.isSafeInteger(n)||n<1||n>4)throw new Error("请选择模型允许的张数。");
  let used=false;
  const text=quantities(goal.normalize("NFKC")).replace(batch,phrase=>{
    used=true;
    return phrase.replace(/\d+\s*(?=张|幅)/,String(n));
  });
  return used?text:text+"\n生成 "+n+" 张";
}
export function pictureSpec(goal){
  const raw=goal.normalize("NFKC");
  const resolutions=[...new Set([...raw.matchAll(/(?<![a-z0-9.])(\d+(?:\.\d+)?)\s*k(?![a-z0-9])/gi)].map(m=>m[1]+"K"))];
  if(resolutions.length>1)throw Object.assign(new Error("想用哪一种清晰度？"),{choice:{kind:"resolution",values:resolutions}});
  return {ratio:unsupportedFrame(raw)||framing(raw),resolution:resolutions[0]};
}
// The same request must resolve to the same options in a chat, a proposal
// and a local canvas. Preparing these settings does not authorize an upload.
export function pictureSetup({goal,assets=[],context={},model,ratio,resolution,mjMode}){
  if(assets.some(a=>a.kind!=="image"))throw new Error("生图只支持图片参考。请先移除其他制作附件。");
  const scope=platform(context),available=pictureModels(assets,scope);
  const intent=requestedModel(goal,"image",null,undefined,true);
  if(!model&&intent?.error)throw Object.assign(new Error("你想用哪个图片模型？"),{choice:{kind:"image"}});
  const preferred=model||intent?.model;
  const supported=available.filter(o=>!intent?.exclude?.includes(o.value));
  const selected=preferred?supported.find(o=>o.value===preferred):supported.find(o=>o.value===scope.imageModel)||supported[0];
  if(!selected)throw Object.assign(new Error("当前图片模型不支持这组素材，请选一个可用模型。"),{choice:{kind:"image"}});
  const support=imageResolutionSpec(selected.value);
  const quantity=requestedQuantity(goal)??support?.fixedCount??1;
  const max=support?.maxCount||1;
  if(quantity<1||quantity>max||support?.fixedCount&&support.fixedCount!==quantity){
    const values=support?.fixedCount?[support.fixedCount+" 张"]:Array.from({length:max},(_,i)=>(i+1)+" 张");
    throw Object.assign(new Error(selected.label+" 每次"+(support?.fixedCount?"固定生成 "+support.fixedCount:"最多生成 "+max)+" 张。请调整张数或更换模型。"),
      {choice:{kind:"quantity",values}});
  }
  const spec=pictureSpec(goal);
  if(selected.value===MIDJOURNEY_V9){
    spec.mjMode=mjModes.includes(mjMode)?mjMode:mjModes[0];
  }
  if(ratio)spec.ratio=ratio;
  if(resolution)spec.resolution=resolution;
  const settings=pictureSettings({model:selected.value,source:"platform"},scope,assets,spec);
  return {scope,selected,quantity,spec,settings,fixed:support?.fixedCount};
}

export function pictureOrder({goal,prompt=goal,assets=[],options={},context={},model,ratio,resolution,mjMode}){
  if(!goal?.trim()||!prompt?.trim())throw new Error("想画什么？也可以交给我选题材。");
  if(Array.from(prompt.trim()).length>6000||goal.length>6000)throw new Error("这段生图描述太长了，请精简到 6000 字以内再试。");
  const policy=constraints(goal,{budget:options.budget,uploadsOnly:options.uploadsOnly},null);
  if(policy.onlyPlan||policy.uploadsOnly||policy.free||policy.budget===0)throw new Error("已保留你的限制，本次没有提交付费生图。");
  const {scope,selected,quantity,spec,settings}=pictureSetup({goal,assets,context,model,ratio,resolution,mjMode});
  const step=createStep(assets.length?"reference":"generate",{prompt:prompt.trim()},[],assets.map(a=>a.id),"对话生图",{model:selected.value});
  if(quantity>1)step.params.imageCount=quantity;
  if(assets.length)step.allowUpload=true;
  const task={id:crypto.randomUUID(),title:shortTitle(goal),version:1,parent:null,goal,policy,
    steps:[step],assets,questions:[],status:"ready",events:[],spent:0,approved:false};
  step.params.settings=settings;
  const quote=pricePreview(step,task,scope,{});
  if(quote.error)throw new Error(quote.error);
  const units=Math.round(quote.charge*UNITS);
  if(!Number.isSafeInteger(units)||units<=0)throw new Error("暂时无法核对图片费用，未提交。");
  if(policy.budget!=null&&units>policy.budget)
    throw new Error("图片预留 "+unitLabel(units)+" 积分，超过了本次上限。未提交，可以调整上限或换一个模型。");
  policy.budget=step.limit=units;
  checkPlan(task);
  checkMediaPlan(task,null,scope);
  const defaults=canvasGenerationSettings({kind:"image",model:step.model,context:scope,params:step.params.settings,billingMode:"platform"});
  const quoteKey=JSON.stringify([selected.value,units,quantity,step.params,step.refs,assets.map(a=>a.hash)]);
  const fields=canvasEffectiveControls(defaults,assets);
  const resolutions=fields.find(c=>c.key==="resolution");
  const size=fields.find(c=>c.key==="size");
  const offered=c=>c&&!c.disabled?c.options?.filter(o=>o.value).map(o=>o.label)||[]:[];
  const support=imageResolutionSpec(selected.value);
  const quantities=support?.fixedCount?[support.fixedCount+" 张"]:
    Array.from({length:support?.maxCount||1},(_,i)=>i+1+" 张");
  const tuning=[
    {kind:"image",title:"生图模型",current:selected.value,values:pictureModels(assets,scope).map(({value,label})=>({value,label}))},
    ...spec.mjMode?[{kind:"mjMode",title:"生成模式",current:spec.mjMode,values:mjModes}]:[],
    {kind:"ratio",title:"画幅",current:spec.ratio||IMAGE_RATIOS[defaults.params.size],values:offered(size)},
    {kind:"resolution",title:"清晰度",current:parameter(resolutions||{},String(defaults.resolution))?.label,values:offered(resolutions)},
    {kind:"quantity",title:"张数",current:quantity+" 张",values:quantities},
  ].filter(field=>field.values.length>1);
  return {task,quoteKey,model:selected.value,label:selected.label,units,quantity,tuning,
    resolution:spec.mjMode||spec.resolution||parameter(resolutions||{},String(defaults.resolution))?.label,ratio:spec.ratio||IMAGE_RATIOS[defaults.params.size]};
}
