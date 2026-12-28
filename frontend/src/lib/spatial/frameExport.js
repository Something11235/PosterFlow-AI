export function requestFrame(frame,cmd,signal) {
  return new Promise((resolve,reject)=>{
    if(!frame)throw new Error('请先运行作品。');
    const {port1,port2}=new MessageChannel();
    const close=()=>{port1.close();clearTimeout(timer);signal?.removeEventListener('abort',abort);};
    const abort=()=>{close();reject(new DOMException('已停止导出','AbortError'));};
    const timer=setTimeout(()=>{close();reject(new Error('预览没有响应，请重新运行。'));},cmd==='glb'?25000:cmd==='png'?12000:4000);
    if(signal?.aborted)return abort();
    signal?.addEventListener('abort',abort,{once:true});
    port1.onmessage=({data})=>{
      close();
      if(typeof data?.error==='string')reject(new Error(data.error.slice(0,180)));
      else resolve(data?.value);
    };
    try {frame.postMessage(cmd,'*',[port2]);}
    catch(error){close();port2.close();reject(error);}
  });
}

export async function exportFrameAsset(frame,type,signal){
  const result=await requestFrame(frame,type,signal);
  if(type==='png' && result instanceof Blob && result.type==='image/png' && result.size<32*1024*1024)return result;
  if(type==='glb' && result instanceof ArrayBuffer && result.byteLength>=20 && result.byteLength<=64*1024*1024) {
    const header=new DataView(result);
    if(header.getUint32(0,true)===0x46546c67 && header.getUint32(4,true)===2 && header.getUint32(8,true)===result.byteLength)
      return new Blob([result],{type:'model/gltf-binary'});
  }
  throw new Error('导出内容无效或过大，请简化场景再试。');
}
