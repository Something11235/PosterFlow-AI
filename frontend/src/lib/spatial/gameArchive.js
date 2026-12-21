import {strToU8,unzipSync,zipSync} from 'fflate';
import {checkFreeProject} from './free.js';
import {entryName,maxGameFiles,projectZipLimit,sourceCapacity,sourceLimit,sourceProject,validFileName} from './source.js';
import {gameSources} from './gameFiles.js';

export function gameArchive(project) {
  const files=gameSources(checkFreeProject('game',project));
  const entries=Object.fromEntries(files.map(({name,content})=>[name,strToU8(content)]));
  return new Blob([zipSync(entries,{level:0})],{type:'application/zip'});
}

export async function importGameSources(entries) {
  let size=0;
  const names=new Set();
  function accept(name,length) {
    if(name!==entryName && !validFileName(name))
      throw new Error('请选择同一目录的 index.html、.js 和 .css 文件，不含子文件夹。');
    if(names.has(name.toLowerCase()))throw new Error('文件名重复，请检查 '+name+'。');
    names.add(name.toLowerCase());
    if(names.size>maxGameFiles || !Number.isSafeInteger(length) || length<0 || (size+=length)>sourceLimit)
      throw new Error('工程最多 '+maxGameFiles+' 个文件，源码合计不超过 '+sourceCapacity+'。');
  }
  let sources;
  if(entries.length===1 && /\.zip$/i.test(entries[0].name)) {
    if(entries[0].size>projectZipLimit)throw new Error('源码 ZIP 文件不能超过 2 MiB。');
    try {
      sources=unzipSync(new Uint8Array(await entries[0].arrayBuffer()),{filter:file=>{
        if(file.compression===0 && file.size!==file.originalSize)throw new Error('压缩包中的文件长度无效。');
        accept(file.name,file.originalSize);
        return true;
      }});
    } catch(e) {
      if(e.code!=null)throw new Error('无法读取源码压缩包，请选择完整的 ZIP 文件。');
      throw e;
    }
  } else {
    for(const file of entries)accept(file.name,file.size);
    sources=Object.fromEntries(await Promise.all(entries.map(async file=>[file.name,new Uint8Array(await file.arrayBuffer())])));
  }
  if(!sources[entryName])throw new Error('请一并选择入口文件 index.html。');
  const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
  function read(name) {
    try{return decoder.decode(sources[name]);}
    catch{throw new Error(name+' 不是有效的 UTF-8 文本。');}
  }
  const project=sourceProject('game',read(entryName));
  const files=Object.keys(sources).filter(name=>name!==entryName).map(name=>({name,content:read(name)}));
  return checkFreeProject('game',files.length?{...project,files}:project);
}
