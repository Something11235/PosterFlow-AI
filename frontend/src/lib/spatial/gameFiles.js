import {parse} from 'parse5';
import {entryName,maxGameFiles,sourceCapacity,sourceLimit,sourceProject,validFileName} from './source.js';

export const gameSources=project=>[{name:entryName,content:project.html},...(project.files||[])];
export const gameFile=(project,name)=>name===entryName?project.html:project.files?.find(f=>f.name===name)?.content;
const bytes=value=>new TextEncoder().encode(value).length;
const plain=text=>text.replace(/\r\n?/g,'\n');
const jsType=/^(?:(?:text|application)\/(?:java|ecma)script)?$/i;

export function gameSize(project) {
  return gameSources(project).reduce((n,f)=>n+bytes(f.content),0);
}

function validateFiles(project) {
  const {files}=project;
  if(!Array.isArray(files) || !files.length || files.length>=maxGameFiles)
    throw new Error('包含 index.html 在内，工程最多支持 '+maxGameFiles+' 个文件。');
  const seen=new Set();
  for(const file of files) {
    if(!validFileName(file?.name) || Object.keys(file).length!==2 || typeof file.content!=='string')
      throw new Error('请使用同一目录下的 .js 和 .css 源文件。');
    const {name,content}=file;
    if(seen.has(name.toLowerCase()))throw new Error('文件名重复，请检查 '+name+'。');
    seen.add(name.toLowerCase());
    if(/[\p{Cc}]/u.test(content.replace(/[\r\n\t\u007f-\u009f]/g,'')))throw new Error(name+' 包含无效字符。');
    if((name.endsWith('.js')?/<\/script/i:/<\/style/i).test(content))
      throw new Error(name+' 含有会截断页面的结束标签，请转义其中的斜杠。');
  }
  if(gameSize(project)>sourceLimit)throw new Error('所有文件合计不能超过 '+sourceCapacity+'，请精简源码。');
}

// Parse as inert data, never as DOM in the host. Only replace real tags, not
// script literals, comments or a string that happens to look like a filename.
function documentParts(html) {
  if(bytes(html)>sourceLimit)throw new Error('index.html 超过 '+sourceCapacity+'。');
  const stack=[parse(html,{sourceCodeLocationInfo:true})],tags=[],ends={};
  while(stack.length) {
    const node=stack.pop(),loc=node.sourceCodeLocation,tag=node.tagName;
    if(node.childNodes)for(const child of node.childNodes)stack.push(child);
    if(!loc?.startTag)continue;
    if(['html','head','body'].includes(tag) && loc.endTag)ends[tag]=loc.endTag.startOffset;
    if(!['script','style','link'].includes(tag))continue;
    const attrs=Object.fromEntries(node.attrs.map(a=>[a.name,a.value]));
    const script=tag==='script',style=tag==='style';
    if(!script&&!style&&!attrs.rel?.toLowerCase().split(/\s+/).includes('stylesheet'))continue;
    if((script||style) && !loc.endTag)throw new Error('index.html 中的 '+tag+' 标签缺少结尾。');
    const body=loc.endTag?html.slice(loc.startTag.endOffset,loc.endTag.startOffset):'';
    const ref=script?attrs.src:style?undefined:attrs.href;
    const type=(attrs.type||'').trim().toLowerCase();
    tags.push({tag,attrs,type,body,ref:ref?.replace(/^\.\//,''),start:loc.startOffset,end:loc.endOffset});
  }
  return {tags:tags.sort((a,b)=>a.start-b.start),ends};
}

function reference(name) {
  return name.endsWith('.js')?'<script src="'+name+'"></script>':'<link rel="stylesheet" href="'+name+'">';
}

function rewrite(html,edits) {
  for(const {start,end,text} of edits.slice().reverse())html=html.slice(0,start)+text+html.slice(end);
  return html;
}

export function writeGameFile(project,name,content) {
  return name===entryName?{...project,html:content}:
    {...project,files:project.files.map(f=>f.name===name?{name,content}:f)};
}

// Keep file order and execution order independent. The entry document is the
// single authority for where each resource belongs, also in an exported ZIP.
export function changeGameFile(project,previous,next) {
  const files=project.files||[];
  if(previous && !files.some(f=>f.name===previous))throw new Error('入口文件必须保留。');
  if(next) {
    if(!validFileName(next))throw new Error('请用中英文、数字、点、横线或下划线命名，以 .js 或 .css 结尾，最多 64 个字符。');
    if(previous && previous.split('.').at(-1)!==next.split('.').at(-1))throw new Error('重命名时请保留扩展名。');
    if(files.some(f=>f.name!==previous && f.name.toLowerCase()===next.toLowerCase()))throw new Error('此文件名已存在。');
  }
  const {tags,ends}=documentParts(project.html);
  if(!previous) {
    if(!next || files.length+1>=maxGameFiles)throw new Error('工程最多支持 '+maxGameFiles+' 个文件。');
    const css=next.endsWith('.css');
    const pos=(css?ends.head:ends.body)??ends.body??ends.head;
    if(pos==null)throw new Error('请先在 index.html 中填写完整的页面结构。');
    const added=tags.some(t=>t.ref===next)?'':'\n'+reference(next)+'\n';
    return {...project,html:project.html.slice(0,pos)+added+project.html.slice(pos),files:[...files,{name:next,content:''}]};
  }
  const html=rewrite(project.html,tags.filter(t=>t.ref===previous).map(t=>({...t,text:next?reference(next):''})));
  const updated=next?files.map(f=>f.name===previous?{...f,name:next}:f):files.filter(f=>f.name!==previous);
  return updated.length?{...project,html,files:updated}:sourceProject('game',html);
}

export function splitGame(project) {
  if(project.files)throw new Error('这已经是多文件工程。');
  const files=[],edits=[],counts={js:0,css:0};
  for(const t of documentParts(project.html).tags) {
    if(t.ref!==undefined || !t.body.trim() || Object.keys(t.attrs).some(k=>k!=='type'&&k!=='data-pf-file'))continue;
    const js=t.tag==='script';
    if(js?!jsType.test(t.type):t.tag!=='style' || (t.type && t.type!=='text/css'))continue;
    const ext=js?'js':'css',n=++counts[ext];
    const name=t.attrs['data-pf-file'] || (js?'main':'style')+(n>1?'-'+n:'')+'.'+ext;
    if(!validFileName(name) || !name.endsWith('.'+ext))throw new Error('脚本或样式的文件名无效。');
    files.push({name,content:t.body});
    edits.push({...t,text:reference(name)});
  }
  if(!files.length)throw new Error('未找到可直接拆分的普通内嵌脚本或样式。你可以手动添加文件。');
  const result={...project,html:rewrite(project.html,edits),files};
  bundleGame(result);
  return result;
}

export function bundleGame(project) {
  if(!project.files && !Object.hasOwn(project,'files'))return {html:project.html};
  validateFiles(project);
  const index=plain(project.html);
  const {tags,ends}=documentParts(index);
  if(ends.html==null || (ends.head==null && ends.body==null))throw new Error('请补全 index.html 的页面标签。');
  const sources=new Map(project.files.map(f=>[f.name,plain(f.content)]));
  const used=new Set(),spans=[];
  let html='',cursor=0,executable=false;
  function append(name,source,start=0,end=source.length) {
    spans.push({name,start,offset:html.length,length:end-start,source});
    html+=source.slice(start,end);
  }
  for(const {tag,attrs,ref,type,start,end,body} of tags) {
    const js=tag==='script';
    if(ref===undefined && tag!=='link') {
      if(js && (jsType.test(type) || type==='module') && body.trim())executable=true;
      continue;
    }
    if(!ref || !sources.has(ref) || !ref.endsWith(js?'.js':'.css'))
      throw new Error('index.html 引用的文件不存在或类型不匹配。请检查 '+(ref||tag)+'。');
    if(used.has(ref))throw new Error('index.html 重复引用了 '+ref+'。');
    if(js ? body.trim() || !jsType.test(type) || Object.keys(attrs).some(k=>!['src','type'].includes(k)) :
      attrs.rel.toLowerCase()!=='stylesheet' || (type && type!=='text/css') || Object.keys(attrs).some(k=>!['href','rel','type'].includes(k)))
      throw new Error('请使用普通本地引用，例如 '+reference(ref)+'。');
    used.add(ref);
    const source=sources.get(ref);
    if(js && source.trim())executable=true;
    append(entryName,index,cursor,start);
    html+=js?'<script>\n':'<style>\n';
    append(ref,source);
    html+=js?'\n</script>':'\n</style>';
    cursor=end;
  }
  append(entryName,index,cursor);
  for(const name of sources.keys())if(!used.has(name))throw new Error('请在 index.html 引用 '+name+'，或移除这个文件。');
  if(!executable)throw new Error('请至少保留一段可执行的 JavaScript。');
  // The sandbox reports coordinates in the packed document. Resolve them here
  // using host-owned offsets, never a filename supplied by the running game.
  function locate(line,column) {
    if(!Number.isSafeInteger(line)||line<=0)return null;
    const rows=html.split('\n'),row=rows[line-1];
    if(row==null)return null;
    const hasColumn=Number.isSafeInteger(column)&&column>0&&column<=row.length+1;
    const offset=rows.slice(0,line-1).reduce((n,r)=>n+r.length+1,0)+(hasColumn?column-1:0);
    const span=spans.find(s=>offset>=s.offset && offset<=s.offset+s.length);
    if(!span)return null;
    const before=span.source.slice(0,span.start+offset-span.offset).split('\n');
    return {file:span.name,line:before.length,column:hasColumn?before.at(-1).length+1:0};
  }
  return {html,locate};
}
