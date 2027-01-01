// A web page can ask to display a native review. The launcher, never this
// check, decides which origin, view, request and file operations are allowed.
export function inLauncher(page=globalThis.window){
  return Boolean(page&&page===page.top&&page.location?.origin==="https://www.posterflow-ai.xyz"&&
    page.__PF_LAUNCHER__===1&&typeof page.__TAURI_INTERNALS__?.invoke==="function");
}

export async function requestLauncher(kind,value="",page=globalThis.window){
  if(!inLauncher(page))throw new Error("请通过 PosterFlow AI启动器进入网页版。");
  const invoke=page.__TAURI_INTERNALS__.invoke;
  try{
    if(kind==="scene"){
      if(!(value instanceof Blob)||!value.size||value.size>32*1024*1024)
        throw new Error("支持 32 MB 以内的场景。更大的模型可以导出 GLB 后手动导入。");
      return await invoke("stage_scene",new Uint8Array(await value.arrayBuffer()));
    }
    if(!["files","tools","fileCommand","fileText"].includes(kind)||typeof value!=="string")
      throw new Error("无法发起这项本机操作。");
    await invoke("request_launcher",{kind,value});
  }catch(error){throw error instanceof Error?error:new Error(String(error));}
}
