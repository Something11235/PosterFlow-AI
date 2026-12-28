import {jsonFile} from "./content.js";
import {illustration} from "./visuals.js";
import {createPptPresentation,accessPptProject} from "../pptProject.js";
import {exportPptFile} from "../pptFiles.js";

const id=()=>crypto.randomUUID();
const text=(value,x,y,w,h,size,color,bold=false,align="left")=>({
  id:id(),type:"text",text:value,x,y,w,h,color,bold,align,fontSize:size,
});
const box=(x,y,w,h,fill)=>({id:id(),type:"rect",x,y,w,h,fill});
const pic=(src,x,y,w)=>({id:id(),type:"image",x,y,w,h:w,src});
function fit(str,maxSize,width){
  const units=Array.from(str).reduce((n,c)=>n+(/[ -~]/.test(c)?.61:1),0);
  return Math.max(16,Math.min(maxSize,Math.floor(width/units)));
}
function pagesOf(info,count){
  const pages=info.pages.slice();
  if(count===1)return pages.slice(0,1);
  if(count===2)return [pages[0],pages[3]];
  if(count===3)return [pages[0],pages[2],pages[3]];
  if(count===4)return pages.slice(0,4);
  const end=pages.pop();
  const extra=[...info.facts,...info.sources.map(s=>"资料来源　"+s)];
  for(let n=0;pages.length<count-1;n++){
    const line=extra[n];
    if(!line)throw new Error("当前资料不足以支撑 "+count+" 页。请补充页面内容，或把页数调整到 "+(pages.length+1)+" 页。");
    pages.push([line.slice(0,19),[line.slice(19)||info.claim]]);
  }
  return [...pages,end];
}

export function createDeck(info,count,images,note=""){
  const pages=pagesOf(info,count),ink="#14253c",navy="#0b192b",white="#f6faff";
  const slides=pages.map(([title,body],i)=>{
    const isCover=i===0,isEnd=i===pages.length-1&&count>=5;
    const dark=isCover||isEnd||i===2;
    const primary=dark?white:ink,secondary=dark?"#c5d9ef":"#425d7c",accent=dark?"#91e5e4":info.color;
    const items=[box(66,53,39,5,accent),text(info.product,119,38,700,46,fit(info.product,21,680),secondary,true),
      text(String(i+1).padStart(2,"0")+"   /   "+String(count).padStart(2,"0"),1040,38,168,40,19,secondary,false,"right")];
    const visual=images[i%images.length];
    if(isCover||isEnd){
      items.push(box(744,114,461,522,isEnd?"#162f4a":"#122d4c"),pic(visual,682,93,527));
      const main=isEnd?info.claim:info.product;
      items.push(text(main,66,245,610,155,fit(main,89,590),white,true));
      const subtitle=isEnd?info.product:note||body[0];
      items.push(text(subtitle.slice(0,70),70,415,571,170,fit(subtitle.slice(0,34),36,1070),accent));
    }else if(i===3&&info.price!=null){
      items.push(text(title,67,145,1085,96,58,primary,true));
      const cols=[["单价",info.price.toFixed(2)+" 元"],["数量",info.quantity==null?"待确认":String(info.quantity)],
        ["合计",info.quantity==null?"待确认":(info.price*info.quantity).toFixed(2)+" 元"]];
      cols.forEach(([k,v],n)=>{
        const x=71+n*385;
        items.push(box(x,318,349,4,accent),text(k,x,348,340,52,28,secondary),text(v,x,421,350,87,fit(v,52,340),primary,true));
      });
      items.push(text(info.product,70,605,1080,63,fit(info.product,28,1020),secondary));
    }else{
      const reversed=i%2===0;
      const x=reversed?632:69,art=reversed?51:677;
      items.push(box(art,130,530,501,dark?"#213e60":"#e0ecf7"),pic(visual,art+34,142,462));
      items.push(text(title,x,162,564,104,fit(title,57,550),primary,true));
      const lines=body.slice(0,3);
      const step=lines.length===3?116:161;
      lines.forEach((line,j)=>{
        const y=290+j*step;
        items.push(box(x,y+13,8,8,accent),text(line,x+25,y,532,step-7,fit(line.slice(0,62),28,1350),secondary));
      });
    }
    return {id:id(),title,background:dark?navy:"#f5f8fc",elements:items,notes:body.join("\n")};
  });
  return {title:info.product+" · 产品提案",slides};
}

export async function presentation(ctx){
  const {info,step,owner}=ctx;
  const count=step.params.pages||5;
  if(!Number.isInteger(count)||count<1||count>30)throw new Error("演示页数须在 1 至 30 页之间。");
  const files=await ctx.files("image");
  const images=[];
  for(let i=0;i<Math.min(count,Math.max(1,Math.min(6,files.length)));i++){
    const canvas=await illustration(info,files[i],780,.28+i*.19);
    images.push(canvas.toDataURL("image/png"));
  }
  const deck=createDeck(info,count,images,step.note);
  const data=await exportPptFile(deck);
  ctx.signal.throwIfAborted();
  const entry=await createPptPresentation(owner,deck.title,{deck});
  const row=await accessPptProject(owner,prev=>({...prev,topic:info.product,pageCount:count,view:"preview"}),entry.activeId);
  const project={type:"ppt",id:entry.activeId,version:row.revision};
  return [{name:info.product+"-提案.pptx",kind:"pptx",blob:new Blob([data],{type:"application/vnd.openxmlformats-officedocument.presentationml.presentation"}),
    note:count+" 页 · 可编辑文字与插图",expectedPages:count,project},jsonFile(info.product+"-提案.json","deck",deck,{internal:true,project})];
}
