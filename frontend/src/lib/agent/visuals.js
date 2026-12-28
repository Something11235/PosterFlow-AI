import {product} from "../motion/artwork.js";
import {readGridImage} from "../imageGridSplitter.js";
import {jsonFile} from "./content.js";

export function surface(width,height){
  const c=document.createElement("canvas");c.width=width;c.height=height;
  return c;
}
export const png=c=>new Promise((ok,no)=>c.toBlob(b=>b?ok(b):no(new Error("浏览器无法保存画面。")),"image/png"));
const font=(g,n,weight)=>{g.font=weight+" "+n+"px 'Microsoft YaHei','PingFang SC',sans-serif";};
export function line(g,value,x,y,max,size,weight=500,color="#f7f9fc"){
  g.fillStyle=color;g.textBaseline="alphabetic";
  const content=String(value).trim();
  font(g,size,weight);
  if(g.measureText(content).width>max)font(g,Math.max(15,Math.floor(max*size/g.measureText(content).width)),weight);
  g.fillText(content,x,y,max);
}
function tint(g,w,h,from,to){
  const grad=g.createLinearGradient(0,0,w,h);grad.addColorStop(0,from);grad.addColorStop(1,to);
  g.fillStyle=grad;g.fillRect(0,0,w,h);
}
export async function illustration(info,file,size=1000,angle=.3){
  const canvas=surface(size,size),g=canvas.getContext("2d");
  if(file){
    const image=await readGridImage(file);
    try{
      const ratio=Math.min(size/image.width,size/image.height),w=image.width*ratio,h=image.height*ratio;
      g.drawImage(image,(size-w)/2,(size-h)/2,w,h);
    }finally{image.close?.();}
  }else{
    product(g,{x:size/2,y:size/2,angle,tilt:-.12,scale:size*.94},{subject:info.subject,color:info.color},
      {brief:info,brand:info.color},{bass:.2,attack:.1});
  }
  return canvas;
}
function orbits(g,x,y,size,color){
  g.save();g.translate(x,y);g.rotate(-.45);g.lineWidth=1.4;
  for(let i=0;i<18;i++){
    g.strokeStyle=color;g.globalAlpha=.62-i*.029;
    g.beginPath();g.ellipse(0,0,size*(.62+.032*i),size*(.25+.042*i),.025*i,0,Math.PI*2);g.stroke();
  }
  g.restore();
}
function halo(g,x,y,r,color){
  const l=g.createRadialGradient(x,y,0,x,y,r);l.addColorStop(0,color);l.addColorStop(1,color+"00");
  g.fillStyle=l;g.fillRect(x-r,y-r,2*r,2*r);
}
export function planPoster(info,n,note=""){
  const primary=info.color;
  return {format:"posterflow-layout-v1",width:1200,height:1500,variant:n%4,
    title:info.product,headline:note||info.claim,brand:primary,
    credit:info.price!=null?"￥"+info.price.toFixed(2):info.audience,product:info.subject};
}
export function drawPoster(layout,image){
  const {variant:n,width:w,height:h,title,headline,brand,credit}=layout;
  const canvas=surface(w,h),g=canvas.getContext("2d");
  const light=n%2===1,ink=light?"#111b2f":"#f1f6ff",minor=light?"#385378":"#afcde8";
  const x=light?550:600,y=light?730:800;
  if(light){
    tint(g,w,h,"#f6f5f2","#c9dce8");
    g.fillStyle=brand;g.beginPath();g.moveTo(0,840);g.lineTo(w,404);g.lineTo(w,812);g.lineTo(0,1205);g.fill();
    halo(g,650,736,550,"#bedfed");
  }else{
    tint(g,w,h,"#0b182c","#081122");
    halo(g,675,790,760,brand);
    orbits(g,x,y,600,"#96d3fc");
    if(n===2){
      for(let j=0;j<70;j++){
        const a=Math.sin(j*.4),b=Math.cos(j*.71),size=(Math.abs(a*b)*167+22);
        g.fillStyle="#8ee3e98c";g.fillRect(j*18-6,800-size,3,size*2);
      }
    }
  }
  g.fillStyle=light?brand:"#8cdedc";
  g.fillRect(76,78,62,6);
  if(light)line(g,title,76,148,900,36,650,ink);
  if(light){line(g,headline,76,297,w-150,103,750,ink);}
  else line(g,title,76,360,w-150,161,700,ink);
  g.save();g.translate(x,y);
  if(n===1)g.rotate(.17);
  if(n===3)g.rotate(-.12);
  g.shadowBlur=72;g.shadowColor="#07102177";g.shadowOffsetY=48;
  const size=n>=2?840:800;g.drawImage(image,-size/2,-size/2,size,size);g.restore();
  g.fillStyle=light?"#8da4b6":"#5b80a2";g.fillRect(76,1244,w-152,2);
  line(g,light?title:headline,76,1368,w-152,91,650,ink);
  line(g,credit,78,1440,w-156,35,500,minor);
  return canvas;
}
export function quoteChart(info){
  const rows=info.rows.filter(([,unit])=>unit!=null).slice(0,12);
  if(!rows.length)throw new Error("表内没有可比较的单价，请提供名称、单价和数量。");
  const c=surface(1440,300+rows.length*88),g=c.getContext("2d");
  g.fillStyle="#f5f8fb";g.fillRect(0,0,c.width,c.height);
  line(g,info.product+" · 单价对比",70,104,1260,51,650,"#122a47");
  line(g,"单位为人民币元",70,164,1200,26,500,"#40576e");
  const max=Math.max(1,...rows.map(row=>row[1]));
  rows.forEach(([name,value],i)=>{
    const y=i*88+225;
    line(g,name,70,y+37,320,31,600,"#203554");
    g.fillStyle="#d9e4ec";g.fillRect(420,y,740,48);
    g.fillStyle=info.color;g.fillRect(420,y,740*value/max,48);
    line(g,value.toFixed(2),1190,y+38,210,31,600,"#152743");
  });
  return c;
}
export async function visualTool(ctx){
  const {info,step}=ctx;
  if(step.tool==="chart")return [{name:info.product+"-单价对比.png",kind:"image",blob:await png(quoteChart(info))}];
  const n=step.params.n||0,files=await ctx.files("image");
  const image=await illustration(info,files[n%files.length],1050,.24+(n%3)*.22);
  const layout=planPoster(info,n,step.note),name=info.product+"-海报"+(n+1);
  const blob=await png(drawPoster(layout,image));
  return [{name:name+".png",kind:"image",blob,note:files.length?"1200 × 1500 · 原图排版":"1200 × 1500 · 概念插图"},
    jsonFile(name+".json","layout",layout,{internal:true})];
}
