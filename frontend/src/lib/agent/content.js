import {inputProvenance} from "./plan.js";
import {briefFromText} from "../motion/plan.js";
import {CINEMATIC_PRESET} from "../cinematicPreset.js";

export const jsonFile=(name,kind,value,extra)=>({name,kind,blob:new Blob([JSON.stringify(value,null,2)],{type:"application/json"}),...extra});
export const textFile=(name,content,extra)=>({name,kind:"text",blob:new Blob([content],{type:"text/plain;charset=utf-8"}),...extra});
export function outlineText(info){
  return [info.product,info.claim,"",...info.pages.slice(1).flatMap(([title,lines],i)=>[(i+1)+". "+title,...lines.map(t=>"   "+t),""]),
    ...info.sources.map(s=>"资料来源　"+s)].join("\n");
}
export function briefData(task,reference="",note=""){
  const goal=(task.brandGoal||task.goal).replace(CINEMATIC_PRESET.text,"").trim();
  const text=(goal+"\n"+reference.slice(0,16000)).trim();
  const {subject,brief}=briefFromText(text,task.assets.some(a=>a.kind==="image"));
  const explicit=goal.match(/[《「“]([^」”》]{1,46})[」”》]/)?.[1]||
    text.match(/(?:品牌名?|产品名称|名称)\s*(?:叫|是|为|[：:])\s*([^，。\n]{1,36})/)?.[1];
  const product=(explicit||brief.product.replace(/^这款/,"")||"创作提案").slice(0,40);
  const audience=text.match(/(?:面向|受众是|目标用户为|针对)\s*([^，。,;；\n]{1,40})/)?.[1]||brief.audience;
  const priceRaw=text.match(/(?:单价|报价|售价|价格|定价)[是为约￥¥\s：:]*(\d{1,8}(?:\.\d{1,2})?)\s*元?/)?.[1];
  const price=priceRaw==null?null:Number(priceRaw);
  const quantityRaw=text.match(/(?:数量|采购|订购)[是为共\s：:]*(\d{1,6})/)?.[1];
  const quantity=quantityRaw==null?null:Number(quantityRaw);
  const rows=[];
  for(const line of reference.split(/\r?\n/)){
    const [name,unit,count]=line.split(/[\t,，|]/).map(s=>s.trim());
    if(name&&/^\d{1,8}(?:\.\d{1,2})?$/.test(unit)&&/^\d{1,6}$/.test(count))rows.push([name.slice(0,60),+unit,+count]);
    if(rows.length===200)break;
  }
  if(!rows.length)rows.push([product,price,quantity]);
  const claim=(note||brief.claim).slice(0,72);
  const isAudio=subject==="headphones";
  const facts=reference.split(/[\n。]/).map(v=>v.trim()).filter(v=>v.length>=4&&v.length<=110&&!/^(来源|资料来源)/.test(v)).slice(0,16);
  const title=product+" · "+(isAudio?"耳机":"产品");
  const highlights=[...new Set([claim,...facts.slice(0,3)])];
  const pages=[
    [product,[claim]],
    [isAudio?"从通勤的一刻开始":"为谁设计",[audience,isAudio?"从人群、站台和车窗切入，镜头跟随一次戴上耳机的动作。":"从使用者第一次接触产品的场景开始，展示实际用途。"]],
    [isAudio?"走近耳机的细节":"看清产品细节",facts.length?facts.slice(0,3):
      [isAudio?"沿着头梁的弧线移动视线，再把焦点落在耳罩上。":"保留实物的轮廓与标识，正面和侧面各给一次近看。",claim]],
    [price!=null?"报价与数量":"视觉表达",price!=null?["单价 "+price+" 元",quantity!=null?"数量 "+quantity+"，合计 "+(quantity*price).toFixed(2)+" 元":"数量待确认"]:
      [isAudio?"用冷蓝光勾勒轮廓，最后停在完整的产品正面。":"主画面留给实物，文字只呈现一条核心信息。",claim]],
    [isAudio?"给自己一刻":product,[claim,product]],
  ];
  const sources=task.assets.map(a=>a.name+(a.link?.number?" V"+a.link.number:""));
  const urls=[...reference.matchAll(/^来源\s+(https?:\/\/\S+)/gm)].map(m=>m[1]);
  return {product,subject,title,audience,claim,price,quantity,rows,pages,highlights,facts,sources:[...sources,...urls],
    color:/红色|暖红/.test(text)?"#d45c50":/绿色|青绿/.test(text)?"#2b947e":/金色|暖金/.test(text)?"#c59a55":"#397ed1"};
}
export function tableData(info){
  const rows=[["产品","单价（元）","数量","小计（元）"],...info.rows.map(([name,unit,count],i)=>[name,unit??"待确认",count??"待确认",
    unit!=null&&count!=null?{formula:"B"+(i+2)+"*C"+(i+2)}:"待确认"])];
  if(rows.length>2&&info.rows.every(r=>r[1]!=null&&r[2]!=null))rows.push(["合计","","",{formula:"SUM(D2:D"+rows.length+")"}]);
  return {sheets:[{name:"报价明细",rows}]};
}
export async function textTools(ctx){
  const {task,inputs,step,readText,info}=ctx;
  switch(step.tool){
    case "web":{
      if(!task.policy.allowWeb||!ctx.session?.user?.id)throw new Error("请登录并允许读取所选的公开网址。");
      const {readWebReference}=await import("../webReference.js");
      const page=await readWebReference(step.params.url,ctx.authHeaders,ctx.signal);
      if(!page.text.trim())throw new Error("页面没有可用内容，请提供原文或截图。");
      const url=new URL(page.url);url.search="";url.hash="";
      return [textFile("网页参考.txt",[page.title||url.hostname,page.text.trim(),"来源　"+url.href].join("\n"),{note:"已读 "+url.hostname+" 的公开文字"})];
    }
    case "brief":{
      const source=await readText();
      const data=briefData({...task,assets:inputProvenance(task,step)},source,step.note);
      return [jsonFile("创作资料.json","brief",data,{internal:true})];
    }
    case "extract":{
      const entries=[];
      for(const {file} of inputs){
        if(file.size>24*1024*1024)throw new Error("附件超过 24 MB，请拆分后再导入。");
        const text=/\.(?:docx|xlsx|pptx|pdf)$/i.test(file.name)?
          (await (await import("../pptFiles.js")).importPptFile(file,"chat",{limit:60000,maxMB:24,pages:100})).source.text:
          (await file.text()).trim().slice(0,60000);
        if(!text)throw new Error(file.name+" 没有可读取的文字，请提供文本版。");
        entries.push(text+"\n来源　"+file.name);
      }
      return [textFile("附件资料.txt",entries.join("\n\n"),{internal:true})];
    }
    case "library":
      return [jsonFile("素材清单.json","manifest",inputs.map(({meta})=>({name:meta.name,origin:meta.origin,hash:meta.hash,version:meta.link?.number})),{internal:true})];
    case "recipe":{
      const value=JSON.parse(await inputs[0].file.text());
      return [textFile("配方资料.txt",[value.title,value.prompt,value.negativePrompt].filter(Boolean).join("\n"))];
    }
    case "role":{
      const card=JSON.parse(await inputs[0].file.text());
      const {name,description,author,source}=card;
      return [textFile("角色与剧情.txt",[name,description,"",name+"与"+info.product+"相遇。",name+"：“"+info.claim+"。”","署名　"+author,"来源　"+source].join("\n"))];
    }
    case "copy":
    case "outline":
      return [textFile(step.tool==="copy"?"创作文稿.txt":"内容提纲.txt",outlineText(info)+(step.note?"\n"+step.note:""))];
    case "publish":{
      const {publicText}=await import("../creativeRecipe.js");
      const body=publicText([info.product,info.claim,step.note].filter(Boolean).join("\n"),1800);
      return [textFile("作品发布草稿.txt",body,{note:"本机文案，未发布。选择对应作品的「预览广场草稿」后另行确认。"})];
    }
    default:throw new Error("没有可用的文本操作。");
  }
}
