import {checkFreeProject,sourceOf} from './free.js';

// Inline styles, scripts and embedded sounds/images are sufficient for offline works.
// The caller must always use an opaque sandbox, including for downloaded games.
export const frameSandbox='allow-scripts';
export const framePermissions="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-write 'none'; clipboard-read 'none'; payment 'none'; usb 'none'; display-capture 'none'; fullscreen 'none'";
const policy="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; worker-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
const header='<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+policy+'"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width, initial-scale=1">';

function connectFrame() {
  function report(error) {
    window.parent.postMessage({event:'pf-preview-error',message:String(error?.message||error||'运行失败').slice(0,300)},'*');
  }
  window.addEventListener('error',e=>{if(e.message)report(e.message);});
  window.addEventListener('unhandledrejection',e=>report(e.reason));
  window.navigation?.addEventListener('navigate',e=>{if(e.cancelable && !e.hashChange)e.preventDefault();});
  document.addEventListener('click',e=>{if(e.target.closest?.('a[href],area[href]'))e.preventDefault();},true);
  window.addEventListener('message',async event=>{
    if (event.source!==window.parent || !event.ports[0])return;
    const port=event.ports[0],cmd=event.data;
    try {
      if(cmd==='png'||cmd==='cover') {
        const canvas=[...document.querySelectorAll('canvas')].sort((a,b)=>b.width*b.height-a.width*a.height)[0];
        if(!canvas || !canvas.width || !canvas.height)throw new Error('画布尚未就绪。');
        const out=document.createElement('canvas');
        const scale=Math.min(1,(cmd==='cover'?800:2560)/Math.max(canvas.width,canvas.height));
        out.width=Math.max(1,canvas.width*scale);
        out.height=Math.max(1,canvas.height*scale);
        out.getContext('2d').drawImage(canvas,0,0,out.width,out.height);
        const bytes=await new Promise(resolve=>out.toBlob(resolve,'image/png'));
        port.postMessage({value:bytes});
      } else if (cmd==='glb'||cmd==='reset') {
        const value=await window.sceneCommands[cmd]();
        port.postMessage({value});
      }
    } catch(e){port.postMessage({error:String(e.message).slice(0,180)});}
  });
  window.addEventListener('load',()=>window.parent.postMessage({event:'pf-preview-loaded'},'*'));
}

export async function previewPage(project) {
  const three=project.mode==='three';
  checkFreeProject(three?'3d':'game',project);
  const head=header+'<script>('+connectFrame.toString()+')();</script>';
  if(!three)return head+project.html.trim().replace(/^<!doctype\s+html\s*>/i,'');
  const {default:runtime}=await import('virtual:posterflow-three-frame');
  return head+'<style>body{margin:0;overflow:hidden;background:#101c30}canvas{display:block;width:100%;height:100%;touch-action:none}</style><body>'+
    '<script>'+runtime.replace(/<\/script/gi,'<\\/script')+'</script>'+
    '<script>window.startScene(function(THREE,scene,camera,renderer,controls,animate){\n"use strict";\n'+project.code+'\n});</script></body>';
}

const escape=value=>value.replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;');

export function offlinePage(title,project,page) {
  const embedded=encodeURIComponent(sourceOf(project));
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<title>'+escape(title)+'</title><style>body{margin:0;background:#0b1422}iframe{display:block;border:0;width:100vw;height:100dvh}</style></head>'+
    '<body><iframe title="'+escape(title)+'" sandbox="'+frameSandbox+'" allow="'+framePermissions+'" referrerpolicy="no-referrer" srcdoc="'+escape(page)+'"></iframe>'+
    '<template data-posterflow="'+project.mode+'">'+embedded+'</template></body></html>';
}

export function restoreSource(text,kind) {
  const match=text.match(/<template data-posterflow="(three|html)">([^<]*)<\/template><\/body><\/html>\s*$/);
  if (!match)return text;
  if(match[1] !== (kind==='3d'?'three':'html'))throw new Error('该文件属于另一个创作版块。');
  return decodeURIComponent(match[2]);
}
