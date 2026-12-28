import {checkFreeProject,sourceLimit,sourceOf,sourceProject} from './free.js';
import {bundleGame} from './gameFiles.js';

// Inline styles, scripts and embedded sounds/images are sufficient for offline works.
// The caller must always use an opaque sandbox, including for downloaded games.
export const frameSandbox='allow-scripts';
export const framePermissions="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-write 'none'; clipboard-read 'none'; payment 'none'; usb 'none'; display-capture 'none'; fullscreen 'none'";
const policy="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; worker-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
const header='<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+policy+'"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width, initial-scale=1">';

function connectFrame(offset,trial) {
  function report(error, line, column) {
    window.parent.postMessage({event:'pf-preview-error',line,column,message:String(error?.message||error||'运行失败').slice(0,300)},'*');
  }
  window.addEventListener('error',e=>{if(e.message)report(e.message,e.lineno-offset,e.colno);});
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
  if(trial)window.addEventListener('load',()=>{
    // Synthetic input stays inside this opaque frame. Never focus the frame
    // or dispatch real pointer actions on a visitor's behalf.
    if(trial==='game'){
      const target=document.querySelector('canvas') || document.body;
      for(const [key,code] of [[' ','Space'],['ArrowRight','ArrowRight']]){
        const send=type=>target.dispatchEvent(new KeyboardEvent(type,{key,code,bubbles:true,cancelable:true}));
        setTimeout(()=>send('keydown'),180);
        setTimeout(()=>send('keyup'),320);
      }
    }
    // A slow initial upload can leave a real 3D scene blank at the first
    // sample. Recheck this frame only, without rerunning the user's script.
    const delays=[250,500,750];
    function observe(){
      const canvas=[...document.querySelectorAll('canvas')].find(c=>c.width && c.height && c.clientWidth && c.clientHeight);
      const dom=!!(document.body.innerText.trim() || document.querySelector('svg,img,video') ||
        Array.from(document.body.children).some(el=>el.tagName!=='CANVAS' && el.clientWidth && el.clientHeight));
      let contrast=false;
      if(canvas)try {
        const sample=document.createElement('canvas');
        sample.width=32;sample.height=18;
        const ctx=sample.getContext('2d');
        ctx.drawImage(canvas,0,0,32,18);
        const pixels=ctx.getImageData(0,0,32,18).data;
        contrast=pixels.some((v,i)=>Math.abs(v-pixels[i%4])>8);
      } catch { /* Some WebGL renderers discard the buffer after display. */ }
      if(trial==='three' && !contrast && delays.length){
        setTimeout(observe,delays.shift());
        return;
      }
      window.parent.postMessage({event:'pf-trial-done',canvas:!!canvas,contrast,dom},'*');
    }
    setTimeout(observe,750);
  });
}

export async function previewPage(project,kind,trial=false) {
  const three=project.mode==='three';
  const scene=three || kind==='3d';
  checkFreeProject(scene?'3d':'game',project);
  // Count the actual bundled prefix (including Three.js) rather than assuming
  // a fixed number of script lines in development and production.
  const head=header+'<script>('+connectFrame.toString()+')(';
  function prefix(extra='') {
    const suffix=(trial?','+JSON.stringify(three?'three':scene?'3d':'game'):'')+');</script>'+extra+'\n';
    const offset=(head+suffix).split(/\r\n?|\n/).length-1;
    return head+offset+suffix;
  }
  let runtime='';
  if(scene) {
    const frame=await import('virtual:posterflow-three-frame');
    runtime=frame.default.replace(/<\/script/gi,'<\\/script');
  }
  if(!three) {
    const libraries=scene?'<script>'+runtime+'\nwindow.installSceneLibraries();</script>':'';
    return prefix(libraries)+bundleGame(project).html.replace(/^\s*<!doctype\s+html\s*>/i,s=>s.replace(/[^\r\n]/g,' '));
  }
  return prefix('<style>body{margin:0;overflow:hidden;background:#101c30}canvas{display:block;width:100%;height:100%;touch-action:none}</style><body>'+
    '<script>'+runtime+'</script>'+
    '<script>window.startScene(function(THREE,scene,camera,renderer,controls,animate){\n"use strict";')+project.code+'\n});</script></body>';
}

const escape=value=>value.replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;');

// Some standalone renderers size the canvas just once during parsing.
// Wait for layout before navigating the opaque frame, also in offline exports.
export function loadSizedFrame(frame,page) {
  let ticket=0;
  const observer=new ResizeObserver(()=>{
    if(ticket)return;
    ticket=requestAnimationFrame(()=>{
      ticket=0;
      if(!frame.isConnected || !frame.clientWidth || !frame.clientHeight)return;
      observer.disconnect();
      frame.srcdoc=page;
    });
  });
  observer.observe(frame);
  return ()=>{observer.disconnect();cancelAnimationFrame(ticket);};
}

export function offlinePage(title,project,page,kind) {
  const format=project.files?'game-files':kind==='3d' && project.mode==='html'?'scene-html':project.mode;
  const embedded=encodeURIComponent(project.files?JSON.stringify(checkFreeProject('game',project)):sourceOf(project));
  const delayed=format==='scene-html';
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<title>'+escape(title)+'</title><style>body{margin:0;background:#0b1422}iframe{display:block;border:0;width:100vw;height:100dvh}</style></head>'+
    '<body><iframe title="'+escape(title)+'" sandbox="'+frameSandbox+'" allow="'+framePermissions+'" referrerpolicy="no-referrer" '+
    (delayed?'data-page':'srcdoc')+'="'+escape(page)+'"></iframe>'+
    (delayed?'<script>('+loadSizedFrame.toString()+')(document.querySelector("iframe"),document.querySelector("iframe").dataset.page)</script>':'')+
    '<template data-posterflow="'+format+'">'+embedded+'</template></body></html>';
}

export function restoreProject(text,kind) {
  const match=text.match(/<template data-posterflow="(three|html|scene-html|game-files)">([^<]*)<\/template><\/body><\/html>\s*$/);
  if(!match)return kind==='3d' && isHtmlScene(text)?{mode:'html',version:1,html:text.trimStart()}:sourceProject(kind,text);
  if(match[1]==='scene-html' && kind==='3d')return {mode:'html',version:1,html:decodeURIComponent(match[2])};
  if(match[1]==='game-files' && kind==='game') {
    try{return checkFreeProject(kind,JSON.parse(decodeURIComponent(match[2])));}
    catch{throw new Error('网页中保存的游戏工程不完整，请导入原始工程。');}
  }
  if(match[1] !== (kind==='3d'?'three':'html'))throw new Error('该文件属于另一个创作版块。');
  return sourceProject(kind,decodeURIComponent(match[2]));
}

export function isHtmlScene(text) {
  return /^\s*(?:<!doctype\s+html\s*>|<html(?=[\s>]))/i.test(text);
}

// Pasting and importing use the same format detection. Detect our own
// standalone exports first, so the sandbox wrapper is never nested.
export async function prepareSceneSource(text) {
  const fenced=text.trim().match(/^\x60{3}(?:html|js|javascript)?[ \t]*\r?\n([\s\S]*?)\r?\n\x60{3}$/i);
  const project=restoreProject(fenced?.[1] ?? text,'3d');
  if(project.mode==='html') {
    if(new TextEncoder().encode(project.html).length>sourceLimit)throw new Error('请将场景网页精简到 1 MiB 以内。');
    const {normalizeSceneHtml}=await import('./sceneHtml.js');
    project.html=await normalizeSceneHtml(project.html);
  }
  return checkFreeProject('3d',project);
}

export function restoreSource(text,kind) {
  const project=restoreProject(text,kind);
  return project.files?bundleGame(project).html:sourceOf(project);
}
