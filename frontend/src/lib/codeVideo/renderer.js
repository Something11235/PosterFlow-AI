// These two functions run in separate realms. Keep them self-contained when bundling.
function paintWorker(draw) {
  self.onmessage=({data,ports})=>{
    const {width:w,height:h,duration,fps,bpm,images,offset,accents}=data;
    const port=ports[0];
    const surface=new OffscreenCanvas(w,h);
    const ctx=surface.getContext('2d',{alpha:false});
    if(!ctx)throw new Error('浏览器无法创建视频画布。');
    port.onmessage=({data:t})=>{
      // Seeking, previewing and offline rendering must not depend on earlier frames.
      if(ctx.reset)ctx.reset();
      else surface.width=w;
      let seed=42;
      Math.random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
      // Let worker.onerror report the original line of a failed draw call.
      draw(ctx,w,h,t,duration,fps,bpm,(t-offset)*bpm/60,t/duration,images,accents.slice());
      if(surface.width!==w||surface.height!==h)throw new Error('请勿修改画布尺寸。');
      const frame=surface.transferToImageBitmap();
      port.postMessage(frame,[frame]);
    };
    port.postMessage(null);
  };
}

// The iframe never evaluates the source. Only its isolated worker can run it.
function bridge() {
  window.addEventListener('message',function init(event) {
    if(event.source!==parent||!event.ports[0])return;
    window.removeEventListener('message',init);
    const host=event.ports[0];
    const {source,runner,settings}=event.data;
    const fail=msg=>host.postMessage(String(msg||'无法绘制视频。').slice(0,240));
    try {
      const start='"use strict";delete self.Worker;delete self.SharedWorker;('+runner+')(function(ctx,w,h,t,duration,fps,bpm,beat,progress,images,accents){\n';
      const blob=new Blob([start,source,'\n});'],{type:'text/javascript'});
      const url=URL.createObjectURL(blob);
      const worker=new Worker(url);
      const {port1,port2}=new MessageChannel();
      worker.onerror=e=>{
        e.preventDefault();
        const line=e.lineno-start.split('\n').length+1;
        fail((line>0?'第 '+line+' 行 · ':'')+(e.message||'无法运行代码，请检查语法。'));
      };
      worker.onmessageerror=()=>fail('无法加载图像素材。');
      window.addEventListener('pagehide',()=>worker.terminate());
      let ready=false,pending=false;
      port1.onmessage=({data})=>{
        if(typeof data==='string')return fail(data);
        if(!ready&&data===null){
          URL.revokeObjectURL(url);
          ready=true;
          host.postMessage(null);
        }else if(pending&&data instanceof ImageBitmap&&data.width===settings.width&&data.height===settings.height){
          pending=false;
          host.postMessage(data,[data]);
        }else fail('绘制结果无效。');
      };
      host.onmessage=({data})=>{
        pending=true;
        port1.postMessage(data);
      };
      worker.postMessage(settings,[port2,...new Set(settings.images)]);
    }catch(e){fail(e.message);}
  });
}

const policy="default-src 'none'; script-src 'unsafe-inline'; worker-src blob:; connect-src 'none'; base-uri 'none'; form-action 'none'";
const html='<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+policy+'"><script>('+bridge.toString()+')()</script>';

// Caller retains ownership of inputs. Close each returned bitmap after drawing it.
export async function createRenderer({source,width,height,duration,fps,bpm,images=[],signal,offset=0,accents=[]}) {
  const stopped=()=>new DOMException('已停止绘制。','AbortError');
  if(signal?.aborted)throw stopped();
  if(typeof OffscreenCanvas==='undefined'||typeof ImageBitmap==='undefined'||typeof Worker==='undefined')
    throw new Error('请使用支持离屏画布的新版 Chrome 或 Edge 浏览器。');
  if(typeof source!=='string'||!source.trim())throw new Error('请先生成或输入视频代码。');
  if(![width,height].every(n=>Number.isInteger(n)&&n>0&&n<=4096)||width*height>4096*2160||
    ![duration,fps,bpm].every(n=>Number.isFinite(n)&&n>0))throw new Error('请检查视频尺寸、时长、帧率和节拍。');
  const iframe=document.createElement('iframe');
  iframe.hidden=true;
  iframe.title='代码视频渲染';
  iframe.sandbox='allow-scripts';
  iframe.referrerPolicy='no-referrer';
  iframe.srcdoc=html;
  const {port1,port2}=new MessageChannel();
  let pending,closed=false;
  function destroy(reason) {
    if(closed)return;
    closed=true;
    signal?.removeEventListener('abort',abort);
    iframe.onload=null;
    port1.close();
    port2.close();
    iframe.remove();
    clearTimeout(pending?.timer);
    pending?.reject(reason instanceof Error?reason:stopped());
    pending=null;
  }
  function abort(){destroy(stopped());}
  signal?.addEventListener('abort',abort,{once:true});
  function wait(init) {
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>destroy(new Error(init?'绘制环境启动超时，请重新加载。':'单帧绘制超时，请检查循环或减少图形数量。')),init?8000:4000);
      pending={resolve,reject,timer,init};
    });
  }
  port1.onmessage=({data})=>{
    if(typeof data==='string')return destroy(new Error(data));
    if(!pending||(pending.init?data!==null:!(data instanceof ImageBitmap))){
      if(data instanceof ImageBitmap)data.close();
      return destroy(new Error('未能读取画面。'));
    }
    clearTimeout(pending.timer);
    pending.resolve(data);
    pending=null;
  };
  port1.onmessageerror=()=>destroy(new Error('无法传递画面。'));
  const ready=wait(true);
  iframe.onload=()=>{
    iframe.onload=null;
    try{
      // Structured clone the images once. Never put user text in iframe markup.
      iframe.contentWindow.postMessage({runner:paintWorker.toString(),source,settings:{width,height,duration,fps,bpm,images,offset,accents}},'*',[port2]);
    }catch(e){destroy(e);}
  };
  document.body.append(iframe);
  await ready;
  async function frame(t) {
    if(closed)throw stopped();
    if(pending)throw new Error('请等待上一帧绘制完成。');
    if(!Number.isFinite(t))throw new Error('无效的画面时间。');
    port1.postMessage(Math.min(duration,Math.max(0,t)));
    return wait(false);
  }
  return {frame,destroy};
}
