import {isPlatformClaude, TEXT_BODY_LIMIT} from '../contextTokens.js';

const documents = ['docx','pdf','pptx','xlsx'];
const plain = 'txt md markdown srt vtt ass ssa lrc fountain csv tsv json jsonl yaml yml xml html htm css svg js mjs cjs jsx ts tsx py gd lua glsl vert frag shader'.split(' ');
const extensions = [...plain, ...documents];
export const scriptAccept = extensions.map(ext=>'.'+ext).join(',');
const maxMB = 24;
const scriptLimit = service => isPlatformClaude(service) ? TEXT_BODY_LIMIT : 120000;
const tooLong = limit => new Error('当前模型的脚本合计最多 '+limit/10000+' 万字符，请精简后再添加。');

function extension(name) {
  if (typeof name!=='string' || !name.trim() || name.length>255 || /[\p{Cc}/\\]/u.test(name))
    throw new Error('脚本文件名无效，请重命名后再试。');
  const ext = name.slice(name.lastIndexOf('.')+1).toLowerCase();
  if (!name.includes('.') || !extensions.includes(ext))
    throw new Error('请选择文本、字幕、源码、PDF 或 Office 文档。');
  return ext;
}

// Apply the same limits to imported projects and picked files. Keep only inert text.
export function validateScripts(scripts=[], service) {
  if (!Array.isArray(scripts) || scripts.length>4) throw new Error('最多添加 4 份脚本。');
  const maxChars = scriptLimit(service);
  let remaining = maxChars;
  return Array.from(scripts,item=>{
    const {name,text}=item || {};
    extension(name);
    if (typeof text!=='string' || !text.trim() || /[^\P{Cc}\n\r\t]/u.test(text))
      throw new Error('脚本中没有有效文本或包含二进制数据。');
    const normalized = text.replace(/\r\n?/g,'\n');
    remaining -= normalized.length;
    if (remaining<0) throw tooLong(maxChars);
    return {name,text:normalized};
  });
}

export async function readScript(file, service) {
  const maxChars=scriptLimit(service);
  const ext=extension(file?.name);
  if (!file.size || file.size>maxMB*1024*1024) throw new Error('请选择 24 MB 以内的非空脚本文件。');
  let text;
  if (documents.includes(ext)) {
    try {
      const {importPptFile}=await import('../pptFiles.js');
      const {source}=await importPptFile(file,'chat',{limit:maxChars+1,maxMB,pages:Infinity});
      if (source.partial) throw tooLong(maxChars);
      text=source.text;
    } catch (error) {
      if (/\p{Script=Han}/u.test(error.message)) throw error;
      throw new Error('文档读取失败，请检查文件是否损坏或加密。');
    }
  } else {
    if (file.size>4*maxChars+4) throw tooLong(maxChars);
    let bytes;
    try { bytes=new Uint8Array(await file.arrayBuffer()); }
    catch { throw new Error('脚本读取失败，请重新选择文件。'); }
    const encoding=bytes[0]===255 && bytes[1]===254 ? 'utf-16le'
      : bytes[0]===254 && bytes[1]===255 ? 'utf-16be' : 'utf-8';
    try { text=new TextDecoder(encoding,{fatal:true}).decode(bytes); }
    catch { throw new Error('无法识别脚本编码，请另存为 UTF-8 文本。'); }
  }
  return validateScripts([{name:file.name,text}],service)[0];
}
