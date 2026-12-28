import catalog from "../../../../backend/agent_catalog.json" with {type:"json"};

export const MAX_STEPS=36;
export const MAX_FILES=24;
export const MAX_BYTES=128*1024*1024;
export const UNITS=10000;
export const unitLabel=units=>(units/UNITS).toFixed(4).replace(/\.?0+$/,"")||"0";
export function units(input){
  const text=String(input??"").trim();
  if(!/^\d{1,7}(?:\.\d{1,4})?$/.test(text))throw new Error("请输入非负积分，最多保留四位小数。");
  const [n,f=""]=text.split(".");
  return +n*UNITS+Number(f.padEnd(4,"0"));
}
export const execution=Object.freeze({
  local:["本机","浏览器","本机处理，免费","本机存档","取消本机操作"],
  device:["设备","浏览器","需浏览器支持，免费","本机存档","取消本机操作"],
  web:["公开网址","服务端","仅公开页面，免费","本机存档","停止读取"],
  ppt:["演示文稿模型","服务端","按 PPT 价格快照与实际 Token","原请求号","已受理后查原单"],
  canvasAI:["画布文本","服务端","按最终模型与实际 Token","原请求号","已受理后查原单"],
  chat:["文本模型","服务端","按实际 Token","原请求号","请求停止"],
  image:["图片模型","服务端","按原模型和张数","原请求号","已受理后查原单"],
  video:["视频模型","服务端","按原模型、时长及规格","原请求号","已受理后查原单"],
  music:["音乐模型","服务端","按原业务操作","原请求号","已受理后查原单"],
  tts:["授权音色","服务端","按原朗读字符","原请求号","已受理后查原单"],
  audio:["音频模型","服务端","按原操作与实际用量","原请求号","已受理后查原单"],
});
export const tools=Object.freeze(Object.fromEntries(Object.entries(catalog).map(([id,item])=>{
  const [capability,location,quote,query,cancel]=execution[item.runner];
  const local=["local","device"].includes(item.runner);
  return [id,Object.freeze({...item,id,capability,location,quote,query,cancel,local,paid:!local&&item.runner!=="web",
    permission:local?"仅本次指定的本机资料":item.runner==="web"?"公开页面读取确认":"登录、服务和本次资料授权",
    maxBytes:local?MAX_BYTES:30*1024*1024,
    failure:local?"保留已完成文件，允许重做这一步":"未知先查单，明确失败再审价重试"})];
})));
export function toolFor(id){
  if(!Object.hasOwn(tools,id))throw new Error("计划含未登记的工具。");
  return tools[id];
}
export function assertGraph(steps){
  if(!Array.isArray(steps)||!steps.length||steps.length>MAX_STEPS)throw new Error("每个任务需要 1 至 "+MAX_STEPS+" 个步骤。");
  const seen=new Set(),jobs=new Set();
  for(const step of steps){
    const tool=toolFor(step.tool);
    if(!step.id||!step.rid||seen.has(step.id)||jobs.has(step.rid)||step.toolVersion!==tool.version)
      throw new Error("步骤编号、请求号或工具版本无效。");
    if(!Array.isArray(step.deps)||step.deps.some(id=>!seen.has(id)))throw new Error("依赖缺失或顺序无效，请先处理前置步骤。");
    if(!Array.isArray(step.refs)||new Set(step.refs).size!==step.refs.length)throw new Error("附件引用重复。");
    if(!Number.isSafeInteger(step.limit)||step.limit<0||(!tool.paid&&step.limit!==0))throw new Error("请核对这一步的预算。");
    if(tool.local?step.source!=="local":tool.paid?!["platform","own_key"].includes(step.source):step.source!=="public")
      throw new Error("此工具不支持所选服务。");
    seen.add(step.id);jobs.add(step.rid);
  }
  return true;
}
