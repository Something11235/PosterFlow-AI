import {requestedModel} from "./modelIntent.js";
import {durationSeconds,omissions,quantities} from "../productionInstructions.js";
import {MAX_STEPS,unitLabel} from "./catalog.js";

const pictures=["generate","reference"];
const narrators=["speech","voice","personalVoice"];
const numbered=[...pictures,"animate",...narrators];
const shared=["filmCount","filmVoice","filmCaptions","seconds"];
const noVisual=/(?:不(?:需要|用|要|必)?|禁止|别|无需|只要脚本)\s*(?:AI\s*)?(?:生成|制作|做|画|出|用)?(?:分镜图|图片|生图|图生视频|视频|短片)/i;

// Keep plain movie requests and single-tool calls on the existing planner.
export function wantsShotFilm(text){
  if(noVisual.test(text)||/首尾帧|代码视频|只(?:做|要|生成)分镜|仅(?:做|要)分镜/.test(text))return false;
  const clean=quantities(omissions(text).clean);
  const film=/短片|宣传片|广告片|成片|视频|微电影/.test(clean);
  const series=/\d+\s*个?镜|逐镜|每(?:一|个)?镜|分镜|拆镜|多镜头|一条龙/.test(clean);
  if(!film||!series)return false;
  const picture=/生图|分镜图|生成.{0,6}图片|出图/.test(clean)||!!requestedModel(clean,"image")?.model;
  return picture||/一条龙|逐镜(?:制作|生成|拍摄)|图生视频/.test(clean);
}

export function filmOptions(goal,options={}){
  const {clean,noVoice,noCaptions,noScore}=omissions(goal);
  const text=quantities(clean);
  const seconds=Number(options.seconds||durationSeconds(clean));
  const count=text.replace(/第\s*\d+\s*个?\s*(?:分镜|镜头|镜)/g,"")
    .match(/(\d+(?:\.\d+)?)\s*(?:[个张幅]\s*)?(?:分镜|镜头|镜)/)?.[1];
  return {
    seconds,count:Number(options.count||count||Math.max(1,Math.min(10,Math.round(seconds/5)))),
    ratio:options.ratio||(/竖版|竖屏|9:16/.test(clean)?"9:16":"16:9"),
    voice:!noVoice&&(options.voice??true),captions:!noCaptions&&(options.captions??true),
    music:!noScore&&(options.music??/配乐|音乐/.test(clean)),
    effects:!noScore&&!/(?:不要|不用|无需|无)音效/.test(goal)&&(options.effects??/音效|拟音/.test(clean)),
  };
}

export function filmLabel(tool,params,fallback){
  if(!params.filmCount)return fallback;
  if(tool==="split")return "编写剧本与分镜";
  if(tool==="timeline")return "合成短片与可编辑工程";
  if(!numbered.includes(tool))return fallback;
  const action=pictures.includes(tool)?"分镜图":tool==="animate"?"图生视频":"旁白配音";
  return "镜头 "+String(params.filmShot).padStart(2,"0")+" · "+action;
}

export function narrationTool(goal,shot,count){
  if(/(?:个人|本人|我的|已授权|自有|指定的)音色/.test(goal))return "personalVoice";
  if(requestedModel(goal,"tts",shot,count)?.model)return "speech";
  return requestedModel(goal,"audio",shot,count)?.model||/文字配音/.test(goal)?"voice":"speech";
}

export function addShotFilm({goal,opts,policy,questions,steps,add,brief,sources,refImages,audio,clips}){
  const {seconds,count,ratio,voice,captions,music,effects}=filmOptions(goal,opts.film);
  const options=opts.film||{};
  const beds=policy.noScore||options.music===false?[]:audio;
  const score=music&&!beds.length;
  for(const m of quantities(goal).matchAll(/第\s*(\d+)\s*个?\s*(?:分镜|镜头|镜)/g)){
    if(Number(m[1])<1||Number(m[1])>count){
      questions.push("要求中提到了第 "+m[1]+" 镜，请核对镜头数。");
      break;
    }
  }
  if(policy.free||policy.uploadsOnly||noVisual.test(goal))
    questions.push("逐镜短片需要调用生图和视频模型，请核对素材和付费限制，或改用普通制作。");
  if(/首尾帧/.test(goal))questions.push("逐镜短片每镜生成一张起始图。需要指定首尾帧时，请关闭逐镜制作并按顺序添加两张图片。");
  if(clips.length)questions.push("逐镜短片从分镜图生成视频。请移除视频附件，或改为剪辑已有视频。");
  if(beds.length>1)questions.push("请只保留一份背景音乐。");
  if(!options.ratio&&/方版|1:1|横竖|竖横|横(?:版|屏).{0,6}竖(?:版|屏)|竖(?:版|屏).{0,6}横(?:版|屏)/.test(goal))
    questions.push("逐镜短片一次制作一个画幅，请选横屏或竖屏。");
  const pack=/打包|压缩包|zip/i.test(goal);
  const capacity=Math.min(10,Math.floor((MAX_STEPS-steps.length-2-Number(score)-Number(effects)-Number(pack))/(voice?3:2)));
  if(!Number.isInteger(count)||count<1||count>capacity)
    questions.push("本次可制作 1 至 "+capacity+" 个镜头，请调整镜头数。");
  if(!Number.isInteger(seconds)||seconds<5||seconds>120||seconds<count)
    questions.push("短片时长请选 5 至 120 秒的整数，每个镜头至少 1 秒。");
  if(questions.length)return;
  const base={seconds,ratio,filmCount:count,filmVoice:voice,filmCaptions:captions};
  const script=add("split",base,[brief,...sources.filter(id=>["extract","search","web","recipe"].includes(steps.find(s=>s.id===id)?.tool))],[],
    "先统一角色、场景和画风，再写每镜画面、运镜和台词。剧本不完整时停止制作");
  const shots=Array.from({length:count},(_,i)=>({...base,filmShot:i+1}));
  const images=shots.map(p=>add(refImages.length?"reference":"generate",{...p},[script],refImages,
    refImages.length?"沿用全片设定和选定参考图，绘制本镜起始画面":"沿用全片设定，绘制本镜起始画面"));
  const clipsByShot=shots.map((p,i)=>add("animate",{...p},[script,images[i]],[],"只用本镜分镜图和运镜要求生成视频"));
  const voices=voice?shots.map(p=>add(narrationTool(goal,p.filmShot,count),{...p},[script],[],"只朗读本镜旁白")):[];
  const sound=[];
  if(score)sound.push(add("score",{seconds},[brief],[],"在本机制作背景音乐"));
  if(effects)sound.push(add("foley",{seconds},[brief],[],"在本机制作音效"));
  add("timeline",{...base,short:opts.resolution||1080,originalGain:0},[script,...clipsByShot,...voices,...sound],beds,
    "按镜号剪辑并对齐音轨，导出 MP4"+(captions?"、字幕":"")+"和可编辑工程");
  if(pack)add("package",{},steps.map(s=>s.id),[],"打包交付文件");
}

export function checkShotFilm(task){
  const steps=task.steps.filter(s=>s.params.filmCount!=null||s.params.filmShot!=null);
  const directed=task.steps.find(s=>s.tool==="split"&&s.params.direction);
  if(directed&&steps.length){
    if(directed.status!=="done"||!directed.receipt||!directed.outputs?.some(o=>o.kind==="shots"))
      throw new Error("请先完成 AI 分镜设计。");
    // Keep the first settled request and all its signed parameters unchanged.
    steps.unshift({...directed,params:steps.find(s=>s.tool==="timeline")?.params||{}});
  }
  if(!steps.length)return;
  const [script]=steps.filter(s=>s.tool==="split"),[end]=steps.filter(s=>s.tool==="timeline");
  const invalid=()=>{throw new Error("逐镜短片的镜头数量、素材或依赖已变化，请重新查看制作方案。");};
  if(!script||!end)return invalid();
  const p=script.params,n=p.filmCount;
  if(!Number.isInteger(n)||n<1||n>10||!Number.isInteger(p.seconds)||p.seconds<Math.max(5,n)||p.seconds>120||
    !["16:9","9:16"].includes(p.ratio)||!["16:9","9:16"].includes(end.params.ratio)||
    typeof p.filmVoice!=="boolean"||typeof p.filmCaptions!=="boolean"||
    p.filmVoice&&task.policy.noVoice||p.filmCaptions&&omissions(task.goal).noCaptions||
    steps.length!==2+n*(p.filmVoice?3:2)||steps.some(s=>shared.some(k=>s.params[k]!==p[k])))invalid();
  const outputs=[script.id];
  const part=(i,tools,parents)=>{
    const s=steps.find(a=>a.params.filmShot===i&&tools.includes(a.tool));
    if(!s||s.params.ratio!==p.ratio||s.deps.length!==parents.length||parents.some(id=>!s.deps.includes(id)))invalid();
    if(s.tool==="reference"){
      if(!s.refs.length||s.refs.some(id=>!task.assets.some(a=>a.id===id&&a.kind==="image")))invalid();
    }else if(s.refs.length)invalid();
    return s.id;
  };
  for(let i=1;i<=n;i++){
    const image=part(i,pictures,[script.id]);
    outputs.push(part(i,["animate"],[script.id,image]));
    if(p.filmVoice)outputs.push(part(i,narrators,[script.id]));
  }
  const tracks=task.steps.filter(s=>end.deps.includes(s.id)&&["score","foley"].includes(s.tool));
  if(outputs.some(id=>!end.deps.includes(id))||end.deps.length!==outputs.length+tracks.length||
    new Set(tracks.map(s=>s.tool)).size!==tracks.length||task.policy.noScore&&(end.refs.length||tracks.length)||
    end.refs.length+tracks.filter(s=>s.tool==="score").length>1||
    end.refs.some(id=>!task.assets.some(a=>a.id===id&&a.kind==="audio")))invalid();
  const pending=task.steps.reduce((sum,s)=>sum+(s.source==="platform"&&s.status!=="done"&&!s.receipt?s.limit:0),0);
  if(!task.approved&&task.spent+pending>task.policy.budget)
    throw new Error("剩余步骤上限共 "+unitLabel(pending)+" 积分，超过剩余预算。请核对各步上限和总额。");
}

export function shotRevision(steps,index,instruction){
  const control=instruction.split(/[「“『"]/)[0];
  if(/字幕|时长|画幅|比例|\d+\s*秒|删(?:除|掉)|调换|顺序|转场|背景音乐|配乐|音效/.test(quantities(control)))
    throw new Error("请打开成片的可编辑工程调整字幕、剪辑和音轨，或修改制作要求。");
  if(/模型|换用|改用/.test(control))throw new Error("请展开对应镜头的步骤，点「从这一步重做」并选择新模型。");
  const sound=/音色|语速/.test(control);
  const voice=sound||/旁白|台词|配音|朗读/.test(control);
  const tools=voice?narrators:/运镜|镜头运动|视频|推镜|摇镜/.test(instruction)?["animate"]:pictures;
  const step=steps.find(s=>s.params.filmShot===index+1&&tools.includes(s.tool));
  if(!step)throw new Error("找不到对应镜头或配音，请核对镜号和制作方案。");
  if(!voice)return step;
  if(sound){
    if(step.tool!=="speech")throw new Error("请展开本镜配音步骤，重做时选择支持的声音设置。");
    return {...step,params:{...step.params,voice:""}};
  }
  const prompt=instruction.match(/(?:改成|改为|换成|换为|替换为|[:：])\s*(.+)$/s)?.[1].trim().replace(/^[“「『"]|[”」』"]$/g,"");
  if(!prompt&&!/重做|重录|重配/.test(instruction))throw new Error("请写明这一镜的新旁白，例如「第二镜旁白改为出发吧」。");
  return {...step,params:{...step.params,prompt:prompt||step.params.prompt||""}};
}
