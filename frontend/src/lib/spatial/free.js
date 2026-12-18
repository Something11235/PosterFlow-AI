export const freeFormat = {game:'html','3d':'three'};
export const isFree = project => project?.mode==='html' || project?.mode==='three';
export const sourceOf = project => project.mode==='html' ? project.html : project.code;
export const sourceProject = (kind,source='') => ({
  version:1,mode:freeFormat[kind],[kind==='game'?'html':'code']:source,
});
export const sourceLimit = 96 * 1024;

function hasInlineScript(html) {
  let executable=false;
  for (const [,attrs,body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (/(?:^|\s)src(?:\s|=|$)/i.test(attrs))return false;
    const type=attrs.match(/(?:^|\s)type\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s]+))/i);
    if (body.trim() && (!type || /^(?:module|(?:text|application)\/(?:java|ecma)script)?$/i.test((type[1]??type[2]??type[3]).split(';')[0].trim()))) executable=true;
  }
  return executable;
}

// These checks catch incomplete documents. Only the sandbox may execute a project.
export function checkFreeProject(kind,project,editing=false) {
  if (!isFree(project) || project.mode!==freeFormat[kind] || project.version!==1 || Object.keys(project).length!==3 ||
    typeof sourceOf(project)!=='string') throw new Error('无法识别这份自由创作工程。');
  const source=sourceOf(project);
  if (editing && source==='')return project;
  if (!source.trim())throw new Error('请先生成作品或导入源码。');
  if (new TextEncoder().encode(source).length>sourceLimit)
    throw new Error('源码过长，请精简到 96 KB 以内。');
  if (/[\p{Cc}]/u.test(source.replace(/[\r\n\t\u007f-\u009f]/g,''))) throw new Error('源码含有无法读取的字符。');
  if (kind==='game') {
    if (!/^(?:<!doctype\s+html\s*>\s*)?<html\b[^>]*>[\s\S]*<\/html\s*>$/i.test(source.trim()) ||
      !/<(body|head)\b[^>]*>[\s\S]*<\/\1\s*>/i.test(source) || !hasInlineScript(source))
      throw new Error('请使用完整的 HTML 文件，包含内嵌 JavaScript，不引用外部脚本。');
  } else if (!/\bTHREE\s*\./.test(source) || !/\bscene\s*\.\s*add\s*\(/.test(source) ||
    /<\/?(?:html|script)\b/i.test(source) || /^\s*(?:import|export)\b/m.test(source)) {
    throw new Error('请输入 Three.js 场景代码，使用 THREE 和 scene.add()，无需 HTML 标签或模块导入。');
  }
  return project;
}
