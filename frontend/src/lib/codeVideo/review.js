import { chatAcceptsImages } from '../aiChat.js';
import { repeatedOutput } from '../persistent.js';
import { directVideo } from './director.js';
import { autoSettings, dimensions, videoRenderer } from './project.js';

export const canReviewFrames=(model,custom,images)=>!custom&&chatAcceptsImages(model,false)&&images.length<4;

// Include the last exported frame, not the out-of-range timestamp duration.
export function sampleTimes({duration,fps}) {
  return [0,.117,.354,.529,.824,1].map(p=>Math.round((duration*fps-1)*p)/fps);
}

// A single fade to black is normal. Reject only entirely blank output, and
// let the director decide whether a nearly still shot is intentional.
export function analyzeFrames(frames,times) {
  let changed=0,blank=0;
  const at=i=>+times[i].toFixed(2)+'s';
  const solid=[];
  for(const [i,data] of frames.entries()){
    let uniform=true,different=false;
    const previous=frames[i-1];
    for(let j=0;j<data.length;j+=4){
      for(let channel=0;channel<3;channel++){
        const v=data[j+channel];
        if(Math.abs(v-data[channel])>3)uniform=false;
        if(previous&&Math.abs(v-previous[j+channel])>3)different=true;
      }
      if(!uniform&&different)break;
    }
    if(different)changed++;
    if(uniform){
      solid.push(at(i));
      if(data.slice(0,3).every(n=>n<=3)||data.slice(0,3).every(n=>n>=252))blank++;
    }
  }
  return {
    usable:blank!==frames.length,
    issue:blank===frames.length?'blank':undefined,
    feedback:'抽帧时刻 '+times.map((_,i)=>at(i)).join('、')+'。相邻样本有变化 '+changed+'/'+(times.length-1)+'。'+
      (blank===frames.length?'抽样画面全黑或全白。':solid.length?'接近纯色的时刻 '+solid.join('、')+'。':'')+
      (!changed?'未检测到明显运动，请确认是否符合要求。':''),
  };
}

export async function inspectFilm(project,signal,includeSheet) {
  signal.throwIfAborted();
  const times=sampleTimes(project);
  const {width,height}=dimensions(project.ratio,180);
  const columns=width>height?2:3;
  const sheet=document.createElement('canvas');
  sheet.width=width*columns;
  sheet.height=height*times.length/columns;
  const ctx=sheet.getContext('2d',{willReadFrequently:true});
  if(!ctx)throw new Error('浏览器无法创建抽帧画布。');
  const samples=[];
  let renderer;
  try{
    renderer=await videoRenderer(project,540,signal);
    for(const [i,t] of times.entries()){
      signal.throwIfAborted();
      const frame=await renderer.frame(t);
      try {
        const x=i%columns*width,y=Math.floor(i/columns)*height;
        ctx.drawImage(frame,x,y,width,height);
        samples.push(ctx.getImageData(x,y,width,height).data);
      } finally { frame.close(); }
    }
  }catch(error){
    signal.throwIfAborted();
    // Retrying the model won't restore an unavailable browser drawing context.
    if(error instanceof DOMException||/支持离屏画布|绘制环境启动超时|浏览器无法创建|无法加载图像素材|未能读取画面|无法传递画面/.test(error.message))throw error;
    const detail=error.message.slice(0,240);
    // A change of line number alone does not mean the error was fixed.
    return {usable:false,issue:detail.replace(/^第 \d+ 行 · /,''),
      feedback:(renderer?'第 '+times[samples.length].toFixed(2)+' 秒试绘失败':'代码初始化失败')+' · '+detail};
  }finally{ renderer?.destroy(); }
  const report=analyzeFrames(samples,times);
  if(includeSheet)report.sheet=sheet.toDataURL('image/jpeg',.8);
  return report;
}

// Candidate code and contact sheets are ephemeral. Only a successfully
// rendered revision can replace a user's last good project.
export async function refineFilm({run,recovery,save,inspect=inspectFilm,...options}) {
  const {signal,status,model,profile}=options;
  const seenSource=repeatedOutput(),seenFailure=repeatedOutput();
  let project=options.project,review;
  const sheet=canReviewFrames(model,profile?.mode==='own_key',project.images);
  for(;;){
    signal.throwIfAborted();
    const result=await directVideo({...options,project,modify:!!review||options.modify,run,recovery,review});
    signal.throwIfAborted();
    if(result.passed)return {...result,message:'模型复核通过，已保留当前版本。'};
    if(seenSource(result.source))return {...result,repeated:true,message:'模型返回了已试过的版本，已停止修改，未覆盖当前工程。'};
    project=autoSettings(project,result.source);
    status('正在试绘 6 帧，检查画面和运行错误');
    review=await inspect(project,signal,!!run&&!run.reason&&!recovery&&sheet);
    signal.throwIfAborted();
    if(review.usable){
      await save({...project,prompt:''});
      signal.throwIfAborted();
      status('已保存 '+project.duration+' 秒版本，准备复核');
    }else if(seenFailure(review.issue || review.feedback)){
      return {...result,message:'修复后仍遇到同一问题，已停止，未覆盖当前工程。'+review.feedback};
    }else status('试绘未通过，准备修复');
    // A recovered receipt may be inspected and saved but never triggers another POST.
    if(recovery||!run?.next()){
      const message=review.usable?'6 帧试绘通过，已保存 '+project.duration+' 秒版本。':'未覆盖原工程。'+review.feedback;
      return {...result,message};
    }
  }
}
