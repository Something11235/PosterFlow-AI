import {checkpointLimit,entryName,maxGameFiles,validFileName} from './source.js';
import {complexity,MAX_COMPLEXITY,MAX_PARTS,object3d,SHAPES,validName,validPart} from './scene.js';
import {gameModes,heroes,themes} from './game.js';

// This is a reader for an incomplete, untrusted stream. Only literal data ever
// reaches a renderer. Never load documents or run the generated drawing code.
const maxMarks=48;
const colorPattern=/^#[a-f\d]{6}$/i;
const label={box:'方块',plane:'平面',sphere:'球体',cone:'圆锥',cylinder:'圆柱',torus:'圆环',
  rect:'矩形',circle:'圆形',triangle:'三角形',line:'线条'};
const number=/^[+-]?(?:\d{1,6}(?:\.\d{0,12})?|\.\d{1,12})(?:e[+-]?\d{1,2})?$/i;
const numeric=text=>number.test(text.trim())?Number(text):NaN;
const within=v=>Number.isFinite(v) && Math.abs(v)<=10000;

function mark(is3d,kind,coords,color,name) {
  const n=is3d?3:2;
  if(!Object.hasOwn(label,kind) || is3d!==(kind==='plane' || Object.hasOwn(SHAPES,kind)) || !colorPattern.test(color) ||
    coords.length!==2*n || !coords.every(within))return;
  const scale=coords.slice(n);
  if((kind==='plane' || kind==='line') && scale.filter(v=>v===0).length===1)scale[scale.indexOf(0)]=is3d?.01:1;
  if(scale.some(v=>v<.001))return;
  if(!is3d && (Math.abs(coords[0]-480)>480+scale[0]/2 || Math.abs(coords[1]-270)>270+scale[1]/2))return;
  return {kind,name:name?.slice(0,32)||label[kind],color,position:coords.slice(0,n),scale};
}

function annotations(text,is3d) {
  const parts=[];
  for(const row of text.matchAll(/(?:\/\/|<!--)\s*@preview[ \t]+([^\r\n]{1,220})/g)) {
    const [kind,...fields]=row[1].split('-->')[0].trim().split(/\s+/);
    const coords=fields.splice(0,is3d?6:4).map(numeric);
    const part=mark(is3d,kind.toLowerCase(),coords,fields.shift(),fields.join(' '));
    if(part)parts.push(part);
    if(parts.length===maxMarks)break;
  }
  return parts;
}

// Read only replacement values, including an unfinished JSON string. Old text
// in a "before" field can itself contain preview instructions for removed art.
function replacements(text,files) {
  const fields=/"(file|after|new)"\s*:\s*"/g;
  const chunks=[];
  for(let m; chunks.length<12 && (m=fields.exec(text));) {
    const start=fields.lastIndex;
    let end=start;
    for(;end<text.length && text[end]!=='"';end++)if(text[end]==='\\')end++;
    fields.lastIndex=end+1;
    const raw=text.slice(start,end).replace(/\\(?:u[\da-f]{0,3})?$/i,'');
    try {
      const value=JSON.parse('"'+raw+'"');
      if(m[1]==='file') {
        if(value===entryName || validFileName(value))files.push(value);
      } else chunks.push(value);
    } catch { /* Incomplete escape. Retry on the next chunk. */ }
  }
  return chunks.join('\n');
}

// Recognize complete rows without closing or guessing the rest of the JSON.
function rows(text,key,limit) {
  const opening=key.exec(text);
  if(!opening)return [];
  const result=[];
  let start=opening.index+opening[0].length,depth=0,quoted=false;
  for(let i=start;i<text.length && result.length<limit;i++) {
    const c=text[i];
    if(quoted && c==='\\'){i++;continue;}
    if(c==='"')quoted=!quoted;
    if(quoted)continue;
    if(!depth && (c===',' || c===']')) {
      if(i-start>4096)break;
      try { result.push(JSON.parse(text.slice(start,i))); } catch { break; }
      start=i+1;
      if(c===']')break;
    } else if(c==='[' || c==='{')depth++;
    else if(c===']' || c==='}')depth--;
    if(depth>5 || depth<0)break;
  }
  return result;
}

function sceneParts(text,base) {
  const parts=[];
  let cost=0;
  for(const row of rows(text,/"objects"\s*:\s*\[/,MAX_PARTS)) {
    let part=row;
    if(Array.isArray(row)){
      const [kind,name,color,pos,scale,rotation,material,,points]=row;
      if(row.length<5 || row.length>9 || typeof kind!=='string')continue;
      part=object3d(kind,color,pos,scale,rotation??0,name,material??'matte');
      if(points)part.points=points;
    } else if(Number.isInteger(row))part=base?.[row];
    else if(Number.isInteger(row?.copy)) {
      const {copy,...changes}=row;
      part={...base?.[copy],...changes};
    }
    if(!part || typeof part.kind!=='string' || part.hidden || !validPart(part))continue;
    cost+=complexity([part]);
    if(cost>MAX_COMPLEXITY)break;
    parts.push(part);
  }
  return parts;
}

function gameBoard(text) {
  const map=rows(text,/"map"\s*:\s*\[/,12);
  if(!map.length || !map.every(row=>typeof row==='string' && /^[.#*PE^1-4]{20}$/.test(row)))return;
  const fields={mode:'platform',hero:'fox',theme:'aurora',accent:'#ffc161'};
  const allowed={mode:gameModes,hero:heroes,theme:themes};
  for(const [,key,value] of text.matchAll(/"(mode|theme|hero|accent)"\s*:\s*"([a-z\d#]{1,16})"/gi)) {
    if(key==='accent'?colorPattern.test(value):allowed[key] && Object.hasOwn(allowed[key],value))fields[key]=value;
  }
  return {...fields,map};
}

const shade=raw=>raw?'#'+(raw.length===3?raw.split('').map(c=>c+c).join(''):raw):'#8bc6ff';

// Literal geometry and native Canvas calls are useful for older prompts and
// providers that omit comments. Expressions and arbitrary functions are skipped.
function geometries(text) {
  const parts=[];
  const geometry=/\b(Box|Sphere|Cylinder|Cone|Torus|Plane)Geometry\s*\(([^()]{0,100})\)/g;
  for(const m of text.matchAll(geometry)) {
    const kind=m[1].toLowerCase();
    const [a=1,b=1,c=1]=m[2].trim()?m[2].split(',').map(numeric):[];
    let scale=[a,b,c];
    if(kind==='sphere')scale=[2*a,2*a,2*a];
    if(kind==='cylinder')scale=[2*Math.max(a,b),c,2*Math.max(a,b)];
    if(kind==='cone')scale=[2*a,b,2*a];
    if(kind==='torus')scale=[2*(a+b),2*(a+b),2*b];
    if(kind==='plane')scale=[a,b,0.01];
    if(!scale.every(v=>within(v) && v>0))continue;
    const tail=text.slice(m.index+m[0].length,m.index+m[0].length+360).split(/\b(?:\w{1,20})Geometry\s*\(/)[0];
    const pos=/\.position\.set\s*\(([^()]{1,80})\)/.exec(tail);
    const color=shade(/\bcolor\s*:\s*['"]?(?:#|0x)([\da-f]{6}|[\da-f]{3})\b/i.exec(tail)?.[1]);
    const position=pos?pos[1].split(',').map(numeric):[0,0,0];
    const part=mark(true,kind,[...position,...scale],color);
    if(part)parts.push(part);
    if(parts.length===maxMarks)break;
  }
  return parts;
}

function canvasParts(text) {
  const parts=[];
  const tag=/<canvas\b[^>]{0,240}>/i.exec(text)?.[0]||'';
  const sx=960/(Number(/\bwidth\s*=\s*["']?(\d{1,4})\b/i.exec(tag)?.[1])||960);
  const sy=540/(Number(/\bheight\s*=\s*["']?(\d{1,4})\b/i.exec(tag)?.[1])||540);
  let color=shade();
  for(const [,hex,fn,args] of text.matchAll(/\.fillStyle\s*=\s*["']#([\da-f]{3}|[\da-f]{6})["']|\.(fillRect|roundRect|arc|ellipse)\s*\(([^()]{1,140})\)/gi)) {
    if(hex){color=shade(hex);continue;}
    const [x,y,w,h]=args.split(',').map(numeric);
    const circle=fn==='arc' || fn==='ellipse';
    const dims=circle?[x*sx,y*sy,2*w*sx,2*(fn==='arc'?w:h)*sy]:[(x+w/2)*sx,(y+h/2)*sy,Math.abs(w)*sx,Math.abs(h)*sy];
    const part=mark(false,circle?'circle':'rect',dims,color);
    if(part)parts.push(part);
    if(parts.length===maxMarks)break;
  }
  return parts;
}

export function readSketch(kind,source='',project) {
  const is3d=kind==='3d', files=[];
  const text=source.slice(0,checkpointLimit);
  const patch=/^\s*\{\s*"edits"\s*:\s*\[/.test(text);
  const structured=!patch && /^\s*\{/.test(text);
  const code=patch?replacements(text,files):text;
  if(!patch && !is3d) {
    for(const [,name] of text.matchAll(/^[ \t]*<<<FILE[ \t]+([^<>\s]{1,64})>>>[ \t]*\r?$/gm)){
      if(name===entryName || validFileName(name))files.push(name);
      if(files.length>=maxGameFiles)break;
    }
  }
  const board=structured && !is3d?gameBoard(code):undefined;
  let parts=structured && is3d?sceneParts(code,project?.objects):annotations(code,is3d);
  if(!parts.length && !structured)parts=is3d?geometries(code):canvasParts(code);
  const name=files.at(-1) || (structured?'':is3d?'scene.js':entryName);
  const header=code.slice(0,5000);
  const title=(structured?/"title"\s*:\s*"([^"\n]{1,36})"/:is3d?/\/\/\s*标题\s*[:：]\s*([^\r\n]{1,36})/:/<title>([^<\n]{1,36})<\/title>/i)
    .exec(header)?.[1]?.trim();
  const lines=(code || text).slice(-2400).trimEnd().split(/\r?\n/).filter(line=>line.trim()).slice(-7)
    .flatMap(line=>line.match(/.{1,112}/gu)||[]).slice(-7);
  return {parts,board,name,title:validName(title)?title:'',fileCount:new Set(files).size,lines};
}
