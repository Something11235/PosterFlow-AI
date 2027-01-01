// A follow-up can refer only to outputs linked to the current thread.
// The source file is read locally and verified again before it becomes an input.
const refers=/上一|上次|上张|上个|刚才|刚做|刚画|刚刚|刚生成|刚出|之前|这(?:一?[张个段幅首条份版款]|张图|部|个)|那[张个段幅首条份版款]|原图|上图|用它|让它|把它|接着|基于它|上面的/;
const clips=/视频|短片|成片|原片|动画/;
const music=/音频|配音|歌曲|音乐|音效|人声|录音|曲子/;
const art=/插画|图片|照片|张图|上图|原图|这幅|画的|那幅|海报|图生视频/;
const repeat=/改为|修改|改成|换成|换个|改一下|改下|加上|加一个|增加|加动画|重写|继续|调整|去掉|润色|添加|完善/;
const provides={
  image:["utility","video","film","bundle"],video:["video","film","motion","bundle"],audio:["music","sound","speech","utility","bundle"],
  pptx:["slides","bundle"],project:["game","scene","webpage","project","bundle"],document:["document","bundle"],
};
export function attachSource(job,text,turns,assets){
  if(job.source||job.picture||/(?:不|别|不要|无需|不用)(?:用|采用|再用|参考|基于|按|沿用|使用)|上传的|附件里|新做|重新开始|从头开始/.test(text))return;
  const cards=turns.filter(t=>t.agentCard?.taskId).map(t=>t.agentCard);
  const prior=cards.at(-1),explicit=refers.test(text),implicit=explicit||!assets.length;
  if(!implicit)return;
  let type;
  if(job.kind==="video"){
    if(/(?:续写|延长|编辑|修改|延展).{0,10}视频|视频(?:编辑|续写|延长)/.test(text))type="video";
    else if((explicit&&art.test(text)||/让它动起来|动起来|图生视频/.test(text))&&!/文生视频/.test(text))type="image";
  }else if(job.kind==="utility"){
    if(/取帧|截帧|首帧|尾帧|最后一帧|提取.{0,12}音轨/.test(text)||clips.test(text))type="video";
    else if(/转.{0,3}wav|分析节拍/i.test(text)||music.test(text))type="audio";
    else if(art.test(text)||/裁剪|裁切|加水印|切图|网格切分|反推提示词|压缩图片/.test(text))type="image";
    else if(/提取文档/.test(text))type="document";
  }else if(job.kind==="sound"){
    if(/视频配声|翻配/.test(text))type="video";
    if(/分离|分轨|参考录音|参考音频/.test(text))type="audio";
    if(/(?:照片|图片)配声/.test(text))type="image";
  }else if(job.kind==="music"&&explicit&&/参考|改编|翻唱/.test(text))type="audio";
  else if(job.kind==="slides"&&repeat.test(text)&&(explicit||job.previous))type="pptx";
  else if(["game","scene","webpage","project"].includes(job.kind)&&repeat.test(text)&&(explicit||job.previous))type="project";
  if(!type)return;
  const selected=cards.findLast(c=>!c.work?type==="image":provides[type]?.includes(c.kind)&&
    (type!=="project"||c.kind===job.kind||["project","bundle"].includes(c.kind))&&
    !(type==="image"&&c.kind==="video"&&!/尾帧/.test(text))&&
    (c.kind!=="utility"||!c.outputs||c.outputs.includes(type)));
  // A job with no usable reference must never silently turn into text-to-video.
  if(!selected||(!explicit&&selected!==prior)){
    if(explicit||/动起来/.test(text))job.missingSource=true;
    return;
  }
  if(!selected.work)job.picture=selected.taskId;
  else job.source={id:selected.taskId,type};
}

export function sourceFiles(files,type){
  const list=files.filter(f=>type==="image"?["image","frame"].includes(f.kind):
    type==="document"?["docx","pptx","pdf","xlsx","text"].includes(f.kind):
    type==="project"?f.kind==="project"&&/\.json$/i.test(f.name):f.kind===type);
  if(type==="video"&&list.some(f=>f.tool==="timeline"))return list.filter(f=>f.tool==="timeline");
  return list;
}

export async function referenceOutput(owner,{id,type},index){
  const [{agentTask,readOutput,addInput},{workReceipts}]=await Promise.all([import("./store.js"),import("./workDelivery.js")]);
  const row=await agentTask(owner,id);
  if(!row||row.owner!==owner||row.archiveOnly||row.id!==id)throw new Error("在当前账号找不到这份作品，请添加原件。");
  const files=sourceFiles(workReceipts(row).files,type);
  if(files.length>1&&index==null)throw Object.assign(new Error("想接着用哪一份？"),{
    choice:{kind:"reference",values:files.map((f,i)=>({label:(i+1)+" · "+f.name,value:String(i+1)}))},
  });
  const file=files[(index??1)-1];
  if(!file)throw new Error("该作品里没有已完成且可用于本次制作的文件，请添加原件。");
  const blob=await readOutput(owner,file,true);
  const input=await addInput(owner,new File([blob],file.name,{type:blob.type}),{origin:"对话作品"});
  if(type==="project"&&input.kind!=="project")throw new Error("这份工程在当前设备无法读取，请重新导入。");
  return {input};
}
