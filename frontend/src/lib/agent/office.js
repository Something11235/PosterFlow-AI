import {readOffice,pptSlideOrder,importPptFile} from "../pptFiles.js";
import {outlineText,tableData} from "./content.js";

export async function verifyOffice(out){
  const file=new File([out.blob],out.name,{type:out.blob.type});
  const {source}=await importPptFile(file,"chat",{limit:80000,maxMB:60,pages:120});
  if(!source.text.trim())throw new Error("文档无法读回文字。");
  const compact=v=>v.replace(/\s+/g,"");
  if(out.expectedText&&!compact(source.text).includes(compact(out.expectedText)))
    throw new Error("回读文件未找到预期文字，请重新检查。");
  if(out.expectedPages){
    const ordered=pptSlideOrder(readOffice(new Uint8Array(await file.arrayBuffer())),true);
    if(ordered.length!==out.expectedPages)throw new Error("导出的页数与方案不匹配。");
  }
  return source.text;
}

// Replace visible runs without changing formulas, hyperlinks, instructions or layout.
export function replaceRuns(nodes,from,to){
  const values=nodes.map(n=>n.textContent||"");
  const text=values.join("");
  const matches=[];
  if(!from)throw new Error("请填写要替换的原文。");
  for(let p=text.indexOf(from);p>=0;p=text.indexOf(from,p+from.length))matches.push(p);
  if(!matches.length)return 0;
  if(matches.length>10000||text.length+(to.length-from.length)*matches.length>250000)
    throw new Error("替换后的内容过长，请缩小范围。");
  const next=values.map(()=>"");
  let pos=0,until=0,at=0;
  for(const [i,s] of values.entries()){
    for(const ch of s.split("")){
      if(pos===matches[at]){next[i]+=to;until=pos+from.length;at++;}
      if(pos>=until)next[i]+=ch;
      pos++;
    }
  }
  nodes.forEach((n,i)=>{if(values[i]!==next[i]){n.textContent=next[i];n.setAttributeNS("http://www.w3.org/XML/1998/namespace","xml:space","preserve");}});
  return matches.length;
}

const tags=(n,name)=>Array.from(n.getElementsByTagNameNS("*",name));
export async function reviseFile(file,from,to){
  if(!file||!/\.(docx|xlsx|pptx)$/i.test(file.name))throw new Error("请选择无宏的 DOCX、XLSX 或 PPTX 文件。");
  if(!from||from===to)throw new Error("请在步骤内填写不同的原文和替换内容。");
  if(file.size>24*1024*1024)throw new Error("请先把原文件精简到 24 MB 以内。");
  const bytes=new Uint8Array(await file.arrayBuffer());
  const office=readOffice(bytes,{original:true});
  const {unzipSync,zipSync,strToU8}=await import("fflate");
  let total=0;
  const archive=unzipSync(bytes,{filter:entry=>{
    total+=entry.originalSize;
    if(total>64*1024*1024||/vbaProject|(?:embeddings|activeX)\/.+|\.exe$|\.js$/i.test(entry.name))
      throw new Error("文件包含嵌入对象或解压后过大，请使用无宏的精简文件。");
    return true;
  }});
  let changed=0;
  for(const path of office.names){
    if(!/^(word\/document\.xml|ppt\/slides\/slide\d+\.xml|xl\/(?:sharedStrings|worksheets\/sheet\d+)\.xml)$/.test(path))continue;
    const xml=office.xml(path);
    if(!xml)continue;
    const parts=path.startsWith("xl/")?[...tags(xml,"si"),...tags(xml,"is")]:tags(xml,"p");
    let count=0;
    for(const paragraph of parts)count+=replaceRuns(tags(paragraph,"t"),from,to);
    if(path.startsWith("xl/worksheets/")&&/^-?\d+(\.\d+)?$/.test(to)){
      for(const cell of tags(xml,"c")){
        if(![null,"n"].includes(cell.getAttribute("t"))||tags(cell,"f").length)continue;
        const value=tags(cell,"v")[0];
        if(value&&value.textContent===from){value.textContent=to;count++;}
      }
    }
    if(count){
      archive[path]=strToU8(new XMLSerializer().serializeToString(xml));
      changed+=count;
    }
  }
  if(!changed)throw new Error("未在文档正文或表格值中找到这段原文，原文件未变。");
  const name=file.name.replace(/(\.\w+)$/,"-修订$1");
  const out={name,kind:"download",blob:new Blob([zipSync(archive,{level:3})],{type:file.type}),
    note:"保留原件 · 修订 "+changed+" 处"};
  await verifyOffice(out);
  return out;
}
export async function officeTool(ctx){
  const {step,info}=ctx;
  if(step.tool==="revise"){
    const match=(step.note||ctx.task.goal).match(/(?:将|把|替换)[「“"]?([^「」“”"]+?)[」”"]?(?:替换为|改为|换成|改成)[「“"]?([^」”"。，\n]+)/);
    const outputs=[];
    for(const file of await ctx.files("document"))outputs.push(await reviseFile(file,step.params.p0||match?.[1],step.params.p1??match?.[2]??""));
    return outputs;
  }
  if(step.tool==="slides"){
    const {presentation}=await import("./presentation.js");
    const outputs=await presentation(ctx);
    for(const file of outputs)await verifyOffice({...file,expectedText:info.product});
    return outputs;
  }
  const kind={table:"xlsx",document:"docx",pdf:"pdf"}[step.tool];
  if(step.params.article){
    const {documentSource}=await import("./workDocuments.js");
    const source=await documentSource(step,await ctx.readText());
    const name=step.params.title+"."+kind;
    const {buildChatFile}=await import("../aiChat.js");
    const blob=await buildChatFile({name,ext:kind,source});
    const out={name,kind,blob};
    const read=await verifyOffice(out);
    if(kind!=="xlsx"){
      const plain=s=>s.replace(/[^\p{L}\p{N}]/gu,"");
      const expected=plain(source).slice(0,22);
      if(expected&&!plain(read).includes(expected))throw new Error("生成文件的内容未通过回读校验。");
    }
    return [out];
  }
  const name=info.product+(kind==="xlsx"?"-报价表":"-文稿")+"."+kind;
  const text=await ctx.readText();
  const source=kind==="xlsx"?JSON.stringify(tableData(info)):((text.trim()||outlineText(info))+"\n\n"+step.note).trim();
  const {buildChatFile}=await import("../aiChat.js");
  const blob=await buildChatFile({name,ext:kind,source});
  const out={name,kind,blob,expectedText:kind==="xlsx"?info.rows[0][0]:info.product};
  await verifyOffice(out);
  return [out];
}
