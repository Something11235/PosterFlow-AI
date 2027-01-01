// Only the script writer sees the full brief. Media requests are built from one
// validated shot and the shared visual description, never the other shots.
function narrationLimit({filmCount,seconds}){
  if(!Number.isSafeInteger(filmCount)||filmCount<1||filmCount>24||!Number.isFinite(seconds)||seconds<=0)
    throw new Error("请先核对短片的镜头数和总时长。");
  return Math.min(160,Math.max(1,Math.floor(seconds*4/filmCount)));
}

export function filmScriptHint(params){
  const {filmCount,seconds,ratio,filmVoice,filmCaptions}=params;
  const limit=narrationLimit(params);
  return [
    "为用户编写可直接拍摄的短片分镜剧本。全片 "+seconds+" 秒，画幅 "+ratio+"，严格按时间顺序写 "+filmCount+" 个镜头，每镜约 "+Number((seconds/filmCount).toFixed(2))+" 秒。",
    '只返回一个 JSON 对象，不加代码围栏、解释或其他字段。格式为 {"style":"全片视觉设定","shots":[{"title":"短标题","description":"具体画面与动作","camera":"景别与运镜","narration":"本镜文案"}]}。',
    "style 写明固定的人物外观和服装、场景、关键道具、色调、光线与视觉风格。保持角色与产品一致，不编造产品数据。",
    "每镜只写一个连续动作。写清起始构图、主体位置与动作终点，合理衔接前后镜。每镜独立可画，避免用同上、接上一镜等代词。",
    "title 最多 60 字，style、description、camera 各不超过 600 字，均不可为空。",
    filmVoice||filmCaptions
      ?"每镜 narration 必填，只写一句"+(filmVoice?"可直接朗读的旁白":"可直接上屏的字幕")+"，含标点最多 "+limit+" 字。不要写人物名标签、舞台指示、时间码或朗读说明。"
      :'全片无旁白和字幕，每镜 narration 填空字符串 ""。',
  ].join("\n");
}

export function parseFilmScript(value,params){
  const limit=narrationLimit(params);
  const valid=(text,max)=>typeof text==="string"&&text.trim()&&Array.from(text.trim()).length<=max;
  if(!valid(value?.style,600)||Object.keys(value).length!==2||!Array.isArray(value.shots)||value.shots.length!==params.filmCount)
    throw new Error("短片剧本需要统一的视觉设定和恰好 "+params.filmCount+" 个分镜，请重做剧本。");
  const shots=value.shots.map((shot,i)=>{
    if(!valid(shot?.title,60)||!valid(shot.description,600)||!valid(shot.camera,600)||Object.keys(shot).length!==4)
      throw new Error("第 "+(i+1)+" 镜的标题、画面或运镜不符合要求，请重做剧本。");
    const spoken=params.filmVoice||params.filmCaptions;
    if(spoken?!valid(shot.narration,limit):shot.narration!=="")
      throw new Error("第 "+(i+1)+" 镜"+(spoken?"需要 1 至 "+limit+" 字的旁白或字幕":"应留空旁白和字幕")+"，请重做剧本。");
    return {title:shot.title.trim(),description:shot.description.trim(),camera:shot.camera.trim(),narration:shot.narration.trim()};
  });
  return {style:value.style.trim(),shots};
}

export function parseSavedFilmScript(value){
  // Remote checkpoints omit duration and speech preferences. Apply the maximum
  // film duration for structural validation. readOriginal verifies exact bytes.
  const {shots}=value;
  if(shots.length>10)throw new Error("短片剧本超出原单的镜头数量上限。");
  return parseFilmScript(value,{filmCount:shots.length,seconds:120,filmVoice:shots.some(s=>s?.narration!=="")});
}

export function formatFilmScript({style,shots}){
  return ["全片视觉设定\n"+style,...shots.map((s,i)=>[
    "镜头 "+String(i+1).padStart(2,"0")+"　"+s.title,"画面　"+s.description,"运镜　"+s.camera,
    s.narration&&"文案　"+s.narration,
  ].filter(Boolean).join("\n"))].join("\n\n");
}

async function filmShotData(ctx){
  const {task,step,refs}=ctx;
  const {filmCount,filmShot}=step.params;
  const parents=task.steps.filter(s=>step.deps.includes(s.id));
  const scripts=refs.filter(f=>f.kind==="shots");
  const split=parents.find(s=>s.tool==="split"&&s.id===scripts[0]?.stepId);
  if(!Number.isSafeInteger(filmShot)||filmShot<1||filmShot>filmCount||scripts.length!==1||scripts[0].taskId!==task.id||!split||
      !split.params.direction&&["filmCount","seconds","ratio","filmVoice","filmCaptions"].some(k=>split.params[k]!==step.params[k]))
    throw new Error("未找到本镜对应的分镜剧本，请核对分镜编号和前置步骤。");
  if(step.tool==="animate"){
    const picture=parents.find(s=>["generate","reference"].includes(s.tool)&&s.params.filmShot===filmShot&&
      s.params.filmCount===filmCount&&s.deps.includes(split.id));
    const images=refs.filter(f=>f.kind==="image");
    if(!picture||step.refs.length||!images.length||images.some(f=>f.taskId!==task.id||f.stepId!==picture.id))
      throw new Error("图生视频只能使用本镜对应的分镜图，请核对前置步骤。");
  }
  const data=await ctx.data("shots");
  if(split.params.direction){
    const d=data?.direction,p=step.params;
    if(!d||d.count!==p.filmCount||d.seconds!==p.seconds||d.ratio!==p.ratio||d.voice!==p.filmVoice||d.captions!==p.filmCaptions)
      throw new Error("AI 分镜与当前制作参数不一致，未继续提交。");
  }
  const {style,shots}=parseFilmScript(split.params.direction?{style:data.style,shots:data.shots}:data,step.params);
  return {style,...shots[filmShot-1]};
}

export async function filmMediaPrompt(ctx){
  return filmPromptText(ctx.step,await filmShotData(ctx));
}

export function filmPromptText(step,{style,title,description,camera}){
  const extra=[step.params.prompt?.trim(),step.note?.trim()].filter(Boolean).join("\n");
  return [
    step.tool==="animate"?"从所给分镜图开始，保持主体造型和场景连续，只制作一个连续镜头。":
      "为这个镜头绘制一张完整的起始画面，按景别构图，不画分格、拼贴或运镜箭头。",
    step.tool==="reference"&&"以所给参考图中的角色、产品和道具为准，保留外形、配色和材质细节。",
    "统一视觉设定　"+style,"本镜主题　"+title,"画面与动作　"+description,"景别与运镜　"+camera,
    "画面不要出现标题、字幕或说明文字。",extra&&"本镜补充要求（冲突时优先）　"+extra,
  ].filter(Boolean).join("\n");
}

export function filmLine(step,narration){
  return step?.params.prompt?.trim()||step?.note?.trim()||narration;
}

export async function filmNarration(ctx){
  if(!ctx.step.params.filmVoice)throw new Error("本次短片未启用配音。");
  const {narration}=await filmShotData(ctx);
  return filmLine(ctx.step,narration);
}
