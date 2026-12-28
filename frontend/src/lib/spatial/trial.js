import {exportFrameAsset} from './frameExport.js';
import {bundleGame} from './gameFiles.js';
import {framePermissions,frameSandbox,previewPage} from './previewPage.js';
import {checkProject} from './projects.js';
import {isFree} from './source.js';

const unavailable={pause:'当前设备无法完成试跑，已暂停持续模式。'};
const cancelled={pause:'已停止持续模式。'};

// Treat every message as untrusted. The host resolves error coordinates from
// its own bundle. Never pass frame URLs, HTML, or the whole message to a model.
export function trialObservation(project,data) {
  if(data?.event==='pf-preview-error'){
    const message=typeof data.message==='string'?data.message.slice(0,240).replace(/[\p{Cc}\p{Cf}]/gu,' '):'运行失败';
    if(/creating WebGL|WebGL.*(?:disabled|not supported|unavailable)|图形上下文已丢失/i.test(message))return unavailable;
    const {line,column}=data;
    const where=project.files?bundleGame(project).locate(line,column):{line,column};
    const position=Number.isSafeInteger(where?.line) && where.line>0?
      (where.file?where.file+' ':'')+'第 '+where.line+' 行'+(Number.isSafeInteger(where.column) && where.column>0?'第 '+where.column+' 列':''):'';
    return {error:message,position};
  }
  if(data?.event!=='pf-trial-done')return;
  if(data.canvas!==true && data.dom!==true)return {error:'首屏未检测到画布或可见网页内容。'};
  if(project.mode==='three' && data.contrast!==true)return {error:'首屏画布颜色接近一致，请排查摄像机位置、物体可见性及灯光。'};
  return {detail:data.contrast===true?'画布已显示不同颜色的像素。':data.canvas===true?'已创建画布，请检查是否有可见内容。':'已检测到网页内容。'};
}

function hiddenSurface(tag) {
  const el=document.createElement(tag);
  el.inert=true;
  el.setAttribute('aria-hidden','true');
  el.style.cssText='position:fixed;left:0;top:0;width:800px;height:450px;opacity:0;pointer-events:none;border:0';
  return el;
}

async function testSource(kind,project,signal,asset) {
  const page=await previewPage(project,kind,true);
  if(signal?.aborted)return cancelled;
  return new Promise(resolve=>{
    const frame=hiddenSurface('iframe');
    frame.sandbox=frameSandbox;
    frame.allow=framePermissions+"; autoplay 'none'";
    frame.referrerPolicy='no-referrer';
    frame.title='隔离试跑';
    function finish(result) {
      clearTimeout(timer);
      window.removeEventListener('message',receive);
      signal?.removeEventListener('abort',abort);
      frame.remove();
      resolve(result);
    }
    const abort=()=>finish(cancelled);
    async function receive(event) {
      if(event.origin!=='null'||event.source!==frame.contentWindow)return;
      const result=trialObservation(project,event.data);
      if(asset && result?.detail){
        clearTimeout(timer);
        window.removeEventListener('message',receive);
        try{
          const blob=await exportFrameAsset(frame.contentWindow,asset,signal);
          finish({...result,blob});
        }catch(e){finish({error:e.message});}
        return;
      }
      if(result)finish(result.detail && kind==='game'?{detail:'已模拟空格和方向键。'+result.detail}:result);
    }
    const timer=setTimeout(()=>finish({pause:'试跑超时，已暂停持续模式。'}),12000);
    window.addEventListener('message',receive);
    signal?.addEventListener('abort',abort,{once:true});
    frame.srcdoc=page;
    document.body.appendChild(frame);
  });
}

// The structured demos are validated data, rendered by our own game
// simulation and Three.js stage, and contain no executable user source.
async function testDemo(kind,project,signal,asset) {
  const canvas=document.createElement('canvas');
  if(kind==='game'){
    const {createRun,advanceRun}=await import('./play.js');
    const {createArt,renderGame}=await import('./art.js');
    if(signal?.aborted)return cancelled;
    const run=createRun(project);
    run.phase='playing';
    for(let i=0;i<60;i++)advanceRun(run,project,1/60,{x:1,y:0,action:i===0,pointer:null});
    canvas.width=600;canvas.height=360;
    renderGame(canvas,project,createArt(project),run);
    if(asset==='png')return {blob:await png(canvas)};
    return {detail:'引擎完成 60 帧模拟输入及渲染，目标数 '+run.count+'。'};
  }
  const {createStage}=await import('./stage.js');
  if(signal?.aborted)return cancelled;
  const host=hiddenSurface('div');
  host.appendChild(canvas);
  document.body.appendChild(host);
  let stage;
  try {
    stage=createStage(canvas);
    stage.redraw(project);
    if(asset==='png')return {blob:await png(stage.capture(1600,900))};
    stage.capture(400,225);
    return {detail:'已渲染场景，共 '+project.objects.length+' 个部件。'};
  } finally {
    host.remove();
    stage?.dispose();
  }
}

const png=canvas=>new Promise(resolve=>canvas.toBlob(resolve,'image/png'));

export async function trialProject(kind,project,signal,asset) {
  if(signal?.aborted)return cancelled;
  checkProject(kind,project);
  try {
    return await (isFree(project)?testSource:testDemo)(kind,project,signal,asset);
  } catch {
    return unavailable;
  }
}
