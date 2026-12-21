import {parse} from 'parse5';

// Only replace known distribution paths. This is a local translation, never
// a request to the named provider. The sandbox supplies both globals.
function library(specifier) {
  let path=specifier.trim().split(/[?#]/,1)[0];
  const url=/^(?:https?:)?\/\/([^/]+)\/(.+)$/i.exec(path);
  if(url) {
    const host=url[1].toLowerCase(),file=url[2];
    if(host==='unpkg.com' || host==='esm.sh')path=file;
    else if(host==='cdn.jsdelivr.net' && file.startsWith('npm/'))path=file.slice(4).replace(/\/\+esm$/,'');
    else if(host==='cdn.jsdelivr.net' && /^gh\/mrdoob\/three\.js@r\d+\//.test(file))path='three/'+file.split('/').slice(3).join('/');
    else if(host==='cdnjs.cloudflare.com' && /^ajax\/libs\/three\.js\/r?\d+(?:\.\d+){0,2}\//.test(file))path='three/'+file.split('/').slice(4).join('/');
    else if(host==='threejs.org')path='three/'+file;
    else return;
  }
  const pkg=/^three(?:@(?:latest|r?\d+(?:\.\d+){0,2}))?(?:\/(.*))?$/.exec(path);
  if(!pkg)return;
  const file=pkg[1]||'';
  if(!file || file==='+esm' || /^(?:build\/)?three(?:\.module)?(?:\.min)?\.js$/.test(file))return 'three';
  if(/^(?:(?:examples\/jsm?|addons)\/controls\/)?OrbitControls(?:\.min)?\.js$/.test(file))return 'orbit';
}

function unsupported(specifier='') {
  const name=specifier.split(/[?#]/,1)[0].split('/').at(-1);
  const label=/^[\w.-]{1,60}$/.test(name)?'「'+name+'」':'';
  return new Error('3D 网页离线运行，仅内置 Three.js 和 OrbitControls。请将其他外部脚本'+label+'改成内联代码。');
}

function readMap(body,imports) {
  let map;
  try { map=JSON.parse(body); } catch { throw new Error('请检查 importmap 的 JSON 格式。'); }
  if(!map?.imports || typeof map.imports!=='object' || Array.isArray(map.imports) ||
    Object.keys(map).some(key=>key!=='imports'))throw new Error('仅支持用 importmap 的 imports 字段指定 Three.js 和 OrbitControls。');
  for(const [name,target] of Object.entries(map.imports)) {
    if(!name || typeof target!=='string' || imports.has(name) || (name.endsWith('/') && !target.endsWith('/')))throw unsupported();
    imports.set(name,target);
  }
}

function resolveImport(name,imports) {
  if(imports.has(name))return library(imports.get(name));
  let prefix='';
  for(const key of imports.keys())if(key.endsWith('/') && key.length>prefix.length && name.startsWith(key))prefix=key;
  return library(prefix?imports.get(prefix)+name.slice(prefix.length):name);
}

function binding(spec,lib) {
  const local=spec.local.name;
  if(local==='window')throw new Error('请将导入名称 window 改成其他名称，避免覆盖网页自带的 window。');
  const name=spec.imported?.name ?? spec.imported?.value;
  let value;
  if(lib==='three') {
    if(name!=null && !/^[a-z_$][\w$]*$/i.test(name))throw unsupported();
    value=name==null || name==='default'?'window.THREE':'window.THREE.'+name;
  } else {
    if(name && name!=='OrbitControls' && name!=='default')throw unsupported();
    value=spec.type==='ImportNamespaceSpecifier'?'{OrbitControls:window.OrbitControls}':'window.OrbitControls';
  }
  return 'const '+local+'='+value+';';
}

async function localModule(body,imports) {
  if(!/\b(?:import|export)\b/.test(body))return body;
  const {parse:parseJs}=await import('acorn');
  let program;
  try { program=parseJs(body,{ecmaVersion:'latest',sourceType:'module'}); }
  catch(error) {
    throw new Error('请检查内联模块'+(error.loc?'第 '+error.loc.line+' 行':'')+'附近的 JavaScript 语法。');
  }
  if(body.includes('import')) {
    const stack=[program];
    while(stack.length) {
      const node=stack.pop();
      if(node.type==='ImportExpression')throw new Error('3D 网页离线运行，请将 import() 动态加载改成模块开头的静态导入。');
      for(const child of Object.values(node)) {
        if(Array.isArray(child)) {
          for(const part of child)if(part?.type)stack.push(part);
        } else if(child?.type)stack.push(child);
      }
    }
  }
  const hoisted=[],segments=[];
  let cursor=0,started=false;
  for(const node of program.body) {
    if(node.type!=='ImportDeclaration') {
      if(node.source)throw unsupported(); // Re-export from another module.
      started=true;
      continue;
    }
    const lib=resolveImport(node.source.value,imports);
    if(!lib || node.attributes?.length)throw unsupported(node.source.value);
    const code=node.specifiers.map(spec=>binding(spec,lib)).join(' ');
    // Keep ordinary imports on the original line. Only hoist late imports
    // so earlier statements can still use them; keep the statement boundary.
    if(started)hoisted.push(code);
    segments.push(body.slice(cursor,node.start),started?';':code,body.slice(node.start,node.end).replace(/[^\r\n]/g,''));
    cursor=node.end;
  }
  if(!cursor)return body;
  const first=body.startsWith('#!')?body.search(/[\r\n]/)+1:0;
  return body.slice(0,first)+hoisted.join(' ')+segments.join('').slice(first)+body.slice(cursor);
}

export async function normalizeSceneHtml(text) {
  const root=parse(text,{sourceCodeLocationInfo:true});
  const stack=[root],scripts=[];
  while(stack.length) {
    const node=stack.pop();
    if(node.tagName==='script' && node.sourceCodeLocation?.startTag)scripts.push(node);
    if(node.childNodes)for(const child of node.childNodes)stack.push(child);
  }
  const imports=new Map(),out=[];
  let cursor=0;
  for(const node of scripts.sort((a,b)=>a.sourceCodeLocation.startOffset-b.sourceCodeLocation.startOffset)) {
    const {startTag,endTag,startOffset,endOffset}=node.sourceCodeLocation;
    const attrs=Object.fromEntries(node.attrs.map(a=>[a.name,a.value]));
    const type=(attrs.type||'').trim().toLowerCase();
    if(node.namespaceURI==='http://www.w3.org/2000/svg' && attrs.href!==undefined)throw unsupported(attrs.href);
    if(attrs.src===undefined && !['module','importmap'].includes(type))continue;
    if(!endTag)throw new Error('请补全网页中 script 标签的结尾。');
    const body=text.slice(startTag.endOffset,endTag.startOffset);
    if(attrs.src!==undefined) {
      if(!library(attrs.src) || type==='importmap')throw unsupported(attrs.src);
    } else if(type==='importmap')readMap(body,imports);
    else {
      const code=await localModule(body,imports);
      if(code===body)continue;
      out.push(text.slice(cursor,startTag.endOffset),code);
      cursor=endTag.startOffset;
      continue;
    }
    // Remove the entire external tag. Dropping just src could accidentally
    // activate the previously ignored contents of a script element.
    out.push(text.slice(cursor,startOffset),text.slice(startOffset,endOffset).replace(/[^\r\n]/g,''));
    cursor=endOffset;
  }
  return out.join('')+text.slice(cursor);
}
