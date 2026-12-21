import {freeFormat,isFree,sourceCapacity,sourceLimit,sourceOf} from './source.js';
import {bundleGame} from './gameFiles.js';

export {freeFormat,isFree,sourceLimit,sourceOf,sourceProject} from './source.js';

function hasInlineScript(html) {
  let executable=false;
  for (const [,attrs,body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (/(?:^|\s)src(?:\s|=|$)/i.test(attrs))return false;
    const type=attrs.match(/(?:^|\s)type\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s]+))/i);
    if (body.trim() && (!type || /^(?:module|(?:text|application)\/(?:java|ecma)script)?$/i.test((type[1]??type[2]??type[3]).split(';')[0].trim()))) executable=true;
  }
  return executable;
}

// Keep this structural check in sync with backend.spatial_projects.
function usesThree(source) {
  if(/\bTHREE\s*\./.test(source))return true;
  const aliases=new Set();
  for(const [,name] of source.matchAll(/(?:^|[;{}])[ \t]*(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*THREE(?=[ \t]*(?:[,;]|\r?$))/gm))aliases.add(name);
  if(aliases.size) {
    for(const [,name] of source.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*\.\s*(?=[A-Za-z_$])/g))if(aliases.has(name))return true;
  }
  return false;
}

// These checks catch incomplete documents. Only the sandbox may execute a project.
export function checkFreeProject(kind,project,editing=false) {
  const files=kind==='game' && Object.hasOwn(project??{},'files');
  const htmlScene=kind==='3d' && project?.mode==='html';
  if (!isFree(project) || (!htmlScene && project.mode!==freeFormat[kind]) || project.version!==1 || Object.keys(project).length!==(files?4:3) ||
    typeof sourceOf(project)!=='string') throw new Error('无法识别这份自由创作工程。');
  const source=sourceOf(project);
  if (editing && source==='' && !files)return project;
  if (!source.trim())throw new Error('请先生成作品或导入源码。');
  if (new TextEncoder().encode(source).length>sourceLimit)
    throw new Error('源码过长，请精简到 '+sourceCapacity+' 以内。');
  if (/[\p{Cc}]/u.test(source.replace(/[\r\n\t\u007f-\u009f]/g,''))) throw new Error('源码含有无法读取的字符。');
  if (project.mode==='html') {
    if (!/^(?:<!doctype\s+html\s*>\s*)?<html\b[^>]*>[\s\S]*<\/html\s*>$/i.test(source.trim()) ||
      !/<(body|head)\b[^>]*>[\s\S]*<\/\1\s*>/i.test(source))
      throw new Error('请补全 index.html 的页面结构，保留 html、head 和 body 标签。');
    if(!files && !hasInlineScript(source))
      throw new Error(htmlScene?'请把场景的 JavaScript 放进 HTML 的 <script> 标签中。':'请内嵌 JavaScript，或同时选择 index.html 和它引用的本地脚本、样式。');
    if(files)bundleGame(project);
  } else if (!usesThree(source) || !/\bscene\s*\.\s*add\s*\(/.test(source) ||
    /<\/?(?:html|script)\b/i.test(source) || /^\s*(?:import|export)\b/m.test(source)) {
    throw new Error('请输入 Three.js 场景代码，使用 THREE 和 scene.add()，无需 HTML 标签或模块导入。');
  }
  return project;
}
