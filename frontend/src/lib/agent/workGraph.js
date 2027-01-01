import {createStep,constraints,planGoal} from "./plan.js";
import {toolFor} from "./catalog.js";
import {quantities} from "../productionInstructions.js";
import {documentSteps} from "./workDocuments.js";
import {bundleKinds,workLabels,videoToolName,soundToolName} from "./workIntent.js";
import {pictureOrder,pictureModels} from "./pictureOrder.js";
import {fileSteps} from "./workUtilities.js";
import {checkAssets} from "./store.js";

export function narration(goal){
  const quoted=[...goal.matchAll(/[「“"]([^」”"]+)[」”"]/g)].map(m=>m[1]).join("\n");
  if(quoted)return quoted;
  const explicit=goal.match(/(?:台词|内容|朗读|配音|旁白|念一下|读一下|语音合成|转成语音)[^：:\n]{0,16}[：:]\s*([\s\S]+)/);
  if(explicit)return explicit[1].trim();
  const part=goal.split("\n");
  if(part.length>1)return part.slice(1).join("\n").trim();
  return goal.replace(/^.*?(?:请朗读|朗读|念一下|念出|读一遍|读一下|读出来|文字转语音|转成语音|合成语音|文字配音|配音|旁白|TTS)\s*(?:下面|这段|一句|以下|一下|这句|文字|内容|台词|文本|[，：:、\s])*/i,"").trim();
}
function stepRefs(assets,tool){
  const input=toolFor(tool).inputs;
  return assets.filter(a=>input.includes(a.kind)).map(a=>a.id);
}
function asTask(kind,goal,assets,options,steps){
  return {id:crypto.randomUUID(),title:goal.split(/[，。\n]/)[0].slice(0,24)+" · "+workLabels[kind],
    version:1,parent:null,goal,assets,policy:constraints(goal,options,null),steps,questions:[],
    status:"ready",events:[],spent:0,approved:false};
}
function slides(job,assets){
  const {goal,values={}}=job;
  const tool=/加动画|动效/.test(goal)?"pptMotion":/改写|润色|修改|重写|改字|编辑/.test(goal)&&assets.some(f=>/\.pptx$/i.test(f.name))?"pptRevise":
    /大纲|提纲/.test(goal)?"pptOutline":"pptCompose";
  const pages=Number(values.pages||quantities(goal).match(/(\d+)\s*页/)?.[1]||5);
  if(["pptRevise","pptMotion"].includes(tool)){
    const files=assets.filter(a=>/\.pptx$/i.test(a.name));
    if(files.length!==1)throw new Error("请添加一份要调整的 .pptx 制作附件，原稿会保留。");
    return [createStep(tool,{prompt:goal,page:Number(quantities(goal).match(/第\s*(\d+)\s*页/)?.[1]||1)},[],[files[0].id])];
  }
  if(!Number.isInteger(pages)||pages<1||pages>16)throw new Error("这次演示文稿需要几页？请选择 1 到 16 页。");
  const ref=assets.filter(a=>["text","document"].includes(a.kind));
  const steps=ref.length?[createStep("extract",{},[],ref.map(f=>f.id))]:[];
  return [...steps,createStep(tool,{prompt:goal,pages},steps.map(s=>s.id))];
}

function localGraph(kind,goal,assets,options){
  const aliases=goal.replace("批量改名","批量命名").replace(/(?:广场草稿|发布到广场的草稿)/,"发布草稿")
    .replace(/(?:视频截取尾帧|截取最后一帧)/,"提取尾帧").replace(/剪辑这段视频|剪辑视频/,"原片剪辑");
  const task=planGoal(aliases,assets,{...options,film:false,allowCustom:false,allowWeb:false,services:{}});
  task.goal=goal;
  if(task.questions.length)throw new Error(task.questions.join(" "));
  if(!task.steps.length||task.steps.at(-1).tool==="outline")throw new Error("请说得再具体一点。你希望拿到什么文件？");
  return task;
}

// Build the same whitelisted tool graph as the editable task view. Prompts
// and file names are data, never serialized tool calls or authorization.
export function workGraph(job,assets=[],options={},context={}){
  const {kind,goal,values={}}=job;
  if(!goal?.trim()||goal.length>6000)throw new Error("请将制作要求控制在 6000 字以内。");
  checkAssets(assets);
  const policy=constraints(goal,options,null);
  const steps=[];
  const one=(tool,params={},refs=stepRefs(assets,tool))=>steps.push(createStep(tool,params,[],refs));
  if(kind==="bundle"&&!policy.free){
    const parts=bundleKinds(goal);
    if(parts.length<2)throw new Error("想分别拿到哪些作品？请在一条消息里列出。");
    for(const part of parts){
      if(part==="image"){
        const pics=assets.filter(f=>f.kind==="image");
        const count=Number(quantities(goal).match(/(\d+)\s*[张幅款]\s*(?:宣传|活动|产品|竖版|横版)?(?:海报|插画|宣传图|封面图)/)?.[1]||1);
        if(!Number.isInteger(count)||count<1||count>4)throw new Error("一次组合制作请安排 1 到 4 张海报。");
        for(let i=0;i<count;i++){
          const prompt="本步只绘制一张独立的海报或插画。"+(count>1?"第 "+(i+1)+" 款，采用不同的构图。":"")+"\n项目要求\n"+goal;
          const ask="生成一张海报。"+goal.replace(/(?:[一二两三四五六七八九十\d]+)\s*[张幅款](?=.{0,6}(?:海报|插画|宣传图|封面图))/g,"");
          try{
            const order=pictureOrder({goal:ask,prompt,assets:pics,context,options,model:values.image});
            if(order.quantity!==1)throw new Error("组合制作需要可单张生成的图片模型。");
            steps.push(...order.task.steps);
          }catch(e){
            if(e.choice?.kind==="image"&&!e.choice.values?.length)e.choice.values=pictureModels(pics,context).map(({value,label})=>({value,label}));
            throw e;
          }
        }
      }else{
        const child=workGraph({...job,kind:part},assets,options,context);
        for(const step of child.steps){
          if(step.params.prompt===goal)step.params.prompt="本步只交付"+workLabels[part]+"。整体要求如下\n"+goal;
          steps.push(step);
        }
      }
    }
  }else if(kind==="utility"){
    steps.push(...fileSteps(goal,assets));
    if(!steps.length)return localGraph(kind,goal,assets,options);
  }else if(kind==="video"){
    const {tool,refs}=videoToolName(goal,assets);
    one(tool,{prompt:goal},refs);
  }else if(["music","sound","speech"].includes(kind)){
    const tool=soundToolName(kind,goal,assets);
    if(tool==="foley"||kind==="music"&&(policy.free||/程序配乐|本地配乐|本机配乐/.test(goal))){
      const brief=createStep("brief");
      const seconds=Number(quantities(goal).match(/(\d+)\s*秒/)?.[1]||10);
      if(seconds<1||seconds>120)throw new Error("请把本机音频时长设在 1 到 120 秒之间。");
      steps.push(brief,createStep(tool==="foley"?"foley":"score",{seconds},[brief.id]));
    }else{
      const prompt=kind==="speech"?narration(goal):goal;
      if(!prompt&&kind==="speech")throw new Error("请把要朗读的原文发给我。");
      one(tool,{prompt});
    }
  }else if(kind==="document"&&!/修改已有|替换表格|替换文档/.test(goal)){
    steps.push(...documentSteps(goal,assets,policy.free));
  }else if(kind==="slides"&&!policy.free){
    steps.push(...slides(job,assets));
  }else if(["scene","game","webpage","project"].includes(kind)&&!policy.free){
    const tool=kind==="scene"||kind==="project"&&assets.some(f=>f.projectKind==="3d")?"sceneAI":kind==="webpage"?"pageAI":"gameAI";
    one(tool,{prompt:goal,effort:values.effort||job.effort||"high"});
    const src=steps[0];
    for(const [match,action] of [
      [tool==="sceneAI"&&/(?:glb|导出三维模型)/i.test(goal),"glb"],
      [tool==="gameAI"&&/Godot/i.test(goal),"godot"],
      [tool==="gameAI"&&/源码|源文件|源代码/.test(goal),"gameSource"],
      [/截图|导出画面|场景预览图/.test(goal),"captureStudio"],
    ])if(match)steps.push(createStep(action,{},[src.id]));
  }else if(kind==="character"){
    if(!assets.some(a=>a.kind==="character"))throw new Error("请在对话里选择一张角色卡，再告诉我场景。只会使用你选中的角色设定。");
    const ids=assets.filter(a=>a.kind==="character").map(a=>a.id);
    if(ids.length!==1)throw new Error("请只选一个角色，核对简介和署名后再开始。");
    const brief=createStep("brief",{},[],ids);
    steps.push(brief,createStep(policy.free?"role":"dialogue",{prompt:goal},[brief.id],ids));
  }else return localGraph(kind,goal,assets,options);
  return asTask(kind,goal,assets,options,steps);
}
