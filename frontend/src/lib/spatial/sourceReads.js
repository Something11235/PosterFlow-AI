import {entryName} from './source.js';

// The complete project stays intact for validating and merging edits. Only
// these byte ranges appear in the model prompt. Keep identical selections
// across retries and continuations, regardless of any new output or search.
const maxRead=96*1024;
const chunkSize=8*1024;
const tailBytes=48*1024;
const encoder=new TextEncoder();
const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
const cache=new WeakMap();
const topics=[
  [/关卡|波次|第.{1,10}关|地图|迷宫/,'level stage wave map maze'],
  [/音效|音乐|配乐|声音|静音/,'sound audio music sfx'],
  [/主角|玩家|角色|人物/,'player hero character'],
  [/操作|按钮|按键|控制|键盘|触屏/,'input control key touch button'],
  [/敌人|怪物|首领/,'enemy enemies boss monster'],
  [/碰撞|重力|物理/,'physics collision gravity'],
  [/颜色|样式|界面|字体/,'style css color font ui'],
  [/光照|光线|灯光|阴影/,'light shadow'],
  [/镜头|视角|相机/,'camera view'],
  [/渲染|绘制|画面/,'render draw'],
  [/材质|纹理|贴图/,'material texture'],
];

function indexSources(base) {
  if(cache.has(base))return cache.get(base);
  const sources=base.mode==='three'?[{name:'scene.js',content:base.code}]:
    [{name:entryName,content:base.html},...(base.files||[])];
  const chunks=[];
  let size=0;
  for(const {name,content} of sources) {
    const bytes=encoder.encode(content);
    size+=bytes.length;
    for(let start=0;start<bytes.length;) {
      let end=Math.min(start+chunkSize,bytes.length);
      if(end<bytes.length) {
        // Prefer a complete line. Never split UTF-8, even in minified code.
        const from=start+chunkSize*0.75;
        const newline=bytes.subarray(from,end).lastIndexOf(10);
        if(newline!==-1)end=from+newline+1;
        else while((bytes[end]&192)===128)end--;
      }
      const text=decoder.decode(bytes.subarray(start,end));
      chunks.push({file:name,start,end,text,lower:text.toLowerCase(),last:end===bytes.length});
      start=end;
    }
  }
  const index={sources,chunks,size};
  cache.set(base,index);
  return index;
}

function lineOffset(text,match) {
  const line=Number(match[1]),column=Number(match[2])||1;
  let start=0;
  for(let i=1;i<line;i++) {
    start=text.indexOf('\n',start)+1;
    if(!start)return -1;
  }
  return encoder.encode(text.slice(0,start+column-1)).length;
}

function relevance(text,terms) {
  let n=0;
  for(const word of terms)if(text.includes(word))n++;
  return n;
}

export function sourceReads(base,target,prompt) {
  const {sources,chunks,size}=indexSources(base);
  if(target && sources.some(s=>s.name===target && !s.content))
    return {files:sources.map(s=>s.name),reads:[{file:target,start:0,end:0,text:''}]};
  if(!target && sources.length===1 && size<=maxRead)return null;
  const query=(prompt.length>8192?prompt.slice(0,4096)+'\n'+prompt.slice(-4096):prompt).toLowerCase();
  const line=query.match(/(?:第\s*(?=\d+\s*行)|line\s*|:)(\d{1,7})(?:\s*行)?(?:(?:\s*第\s*|:)(\d{1,7}))?/);
  const terms=new Set(query.match(/[a-z_$][a-z0-9_$]{2,63}|[\u4e00-\u9fff]{2,12}/g)?.slice(0,32));
  for(const [test,keys] of topics)if(test.test(query))for(const key of keys.split(' '))terms.add(key);

  const info=new Map();
  for(const {name,content} of sources) {
    const lower=name.toLowerCase(),named=query.includes(lower);
    const priority=name===target?1000:named?500:target?0:relevance(lower,terms)*25;
    info.set(name,{priority,offset:line && (priority || sources.length===1)?lineOffset(content,line):-1});
  }
  const ranked=chunks.map(chunk=>{
    const {priority,offset}=info.get(chunk.file);
    const nearby=offset>=0 && offset>=chunk.start-chunkSize/2 && offset<chunk.end+chunkSize/2;
    const hit=offset>=chunk.start && offset<chunk.end;
    const matchContent=priority || (!target && chunk.file!==entryName) || sources.length===1;
    const score=priority+(hit?300:nearby?80:0)+(matchContent?relevance(chunk.lower,terms)*4:0);
    return {chunk,score};
  });
  // Generic, project-wide changes to small projects keep the normal protocol,
  // including the option to add files. Focused edits also read definitions
  // referenced from the chosen code but never grant extra write access.
  const focused=ranked.some(r=>r.score>0);
  if(!focused && size<=maxRead)return null;
  const symbols=new Set();
  for(const {chunk,score} of ranked)if(score>0) {
    for(const match of chunk.text.matchAll(/[a-zA-Z_$][\w$]{2,63}/g))symbols.add(match[0]);
  }
  const relevant=ranked.map(r=>r.score>0);
  for(const [i,item] of ranked.entries()) {
    const {chunk}=item;
    if(!item.score && ((relevant[i-1] && ranked[i-1].chunk.file===chunk.file) ||
       (relevant[i+1] && ranked[i+1].chunk.file===chunk.file)))item.score=3;
    if(focused && !item.score && chunk.file!==entryName) {
      for(const match of chunk.text.matchAll(/\b(?:function|class|const|let|var)\s+([\w$]{3,64})\b/g)) {
        if(symbols.has(match[1])) {item.score=2;break;}
      }
    }
    if(!focused || item.score || sources.length===1)item.score+=!chunk.start?1:chunk.last?0.5:0;
  }

  const selected=new Set();
  let left=maxRead;
  for(const {chunk,score} of ranked.sort((a,b)=>b.score-a.score)) {
    if(focused && !score)break;
    if(chunk.end-chunk.start<=left) {
      selected.add(chunk);
      left-=chunk.end-chunk.start;
    }
  }
  const reads=[];
  for(const chunk of chunks) {
    if(!selected.has(chunk))continue;
    const {file,start,end,text}=chunk;
    const previous=reads.at(-1);
    if(previous?.file===file && previous.end===start) {
      previous.end=end;
      previous.text+=text;
    } else reads.push({file,start,end,text});
  }
  if(!reads.length)return null;
  const files=sources.map(s=>s.name);
  return {files,reads};
}

export function continuationTail(prefix) {
  const bytes=encoder.encode(prefix);
  if(bytes.length<=tailBytes)return null;
  let start=bytes.length-tailBytes;
  while((bytes[start]&192)===128)start++;
  return {start,text:decoder.decode(bytes.subarray(start))};
}
