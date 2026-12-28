import FeatureGuide from "./FeatureGuide.jsx";
import {useEffect, useMemo, useRef, useState} from "react";
import {Download, FilePlus2, X} from "lucide-react";
import {composeImages, imageFormats, localName, localProcess, TOOL_NAMES} from "../lib/localTools.js";
import {saveBrowserFile} from "../lib/browserSave.js";
import ImageGridSplitter from "./ImageGridSplitter";
import "./production.css";
import "./assetShelf.css";

const defaults={maximum:4096,quality:88,format:"png",left:0,right:0,top:0,bottom:0,seconds:0,rate:48000,watermark:"",prefix:"创作"};
const rowFor=file=>({file,id:crypto.randomUUID(),state:"待处理"});
const kb=blob=>Math.ceil(blob.size/1024).toLocaleString()+" KB";

function Output({row,save}){
  const [url,setUrl]=useState("");
  useEffect(()=>{
    if(!row.blob||!/^image\/(?:jpeg|webp|png)$/.test(row.blob.type))return;
    const path=URL.createObjectURL(row.blob);setUrl(path);return ()=>URL.revokeObjectURL(path);
  },[row.blob]);
  return <>
    {url&&row.blob&&<img alt={row.name} src={url} style={{width:68,maxHeight:66,objectFit:"contain"}}/>}
    <div style={{flex:"1 1 110px"}}><b>{row.name||row.file.name}</b>
      <small style={{display:"block"}}>{row.file.name} · {kb(row.file)} {row.blob&&" → "+kb(row.blob)}</small>
      {row.error?<span role="alert">{row.error}</span>:<small>{row.state} {row.info}</small>}
    </div>
    {row.blob&&<button type="button" onClick={()=>save(row)}><Download size={15}/>下载</button>}
  </>;
}

export default function LocalTools({initialFile,onBack,onSendToCanvas}){
  const [rows,setRows]=useState(()=>initialFile?[rowFor(initialFile)]:[]);
  const [op,setOp]=useState(initialFile?"image":"info"),[opts,setOpts]=useState(defaults);
  const [running,setRunning]=useState(false),[status,setStatus]=useState(""),[split,setSplit]=useState(false);
  const control=useRef(null), formats=useMemo(imageFormats,[]);
  useEffect(()=>()=>control.current?.abort(),[]);
  const patch=(id,next)=>setRows(old=>old.map(r=>r.id===id?{...r,...next}:r));
  const option=(k,v)=>setOpts(current=>({...current,[k]:v}));
  async function start(only) {
    if(control.current)return;
    const files=rows.map(r=>r.file);
    if(op==="join"&&files.length<2){setStatus("请选择至少两张图片。");return;}
    const controller=new AbortController(),signal=controller.signal;
    control.current=controller;setRunning(true);setStatus("");
    const options={...opts,operation:op};
    const work=only?[only]:op==="join"?rows.slice(0,1):rows;
    const used=new Set([...rows.map(r=>r.file.name.toLowerCase()),...rows.filter(r=>!work.includes(r)&&r.name).map(r=>r.name.toLowerCase())]);
    let done=0,failed=0;
    try{
      for(const row of work){
        if(signal.aborted)break;
        patch(row.id,{state:"正在处理",error:""});
        try {
          await new Promise(resolve=>setTimeout(resolve,15));
          signal.throwIfAborted();
          const result=op==="join"?await composeImages(files,options,signal):await localProcess(row.file,options,signal);
          signal.throwIfAborted();
          const base=op==="rename"?((opts.prefix.trim()||"文件")+"-"+String(rows.indexOf(row)+1).padStart(3,"0")):op==="join"?"拼接":row.file.name;
          patch(row.id,{...result,state:"已完成",name:localName(base,result.ext,used)});
          done++;
        }catch(e){
          if(signal.aborted){patch(row.id,{state:"已停止"});break;}
          patch(row.id,{state:"失败",error:e.message});failed++;
        }
      }
    }finally{
      control.current=null;setRunning(false);
      setStatus((signal.aborted?"已停止，":"")+"本次完成 "+done+" 项，失败 "+failed+" 项。");
    }
  }
  async function save(row){
    try{await saveBrowserFile(row.name,()=>row.blob);}catch(e){setStatus(e.message);}
  }
  const number=(label,k,min,max,step=1)=><label key={k}>{label} <input aria-label={label} style={{width:86}} type="number" min={min} max={max} step={step} value={opts[k]} onChange={e=>option(k,+e.target.value)}/></label>;
  if(split&&rows[0])return <ImageGridSplitter file={rows[0].file} onBack={()=>setSplit(false)} onSendToCanvas={onSendToCanvas}/>;
  return <section className="pf-tools pf-local" aria-label="本机文件工具" style={{padding:onBack?"14px":"4px 0 12px"}}>
    <div className="pf-row">
      {onBack&&<button disabled={running} onClick={onBack}>返回图片工具</button>}
      <select aria-label="处理方式" value={op} disabled={running} onChange={e=>{setOp(e.target.value);setStatus("");}}>
        {Object.entries(TOOL_NAMES).filter(([k])=>k!=="sound"||globalThis.OfflineAudioContext).map(([k,v])=><option key={k} value={k}>{v}</option>)}
      </select>
      <label className="pf-file"><FilePlus2 size={16}/>选择文件<input multiple aria-label="选择本机文件" disabled={running} type="file" onChange={e=>{
        const next=Array.from(e.target.files,rowFor);e.target.value="";
        if(rows.length+next.length>60){setStatus("每次最多 60 个文件。");return;}
        setRows(list=>[...list,...next]);setStatus("");
      }}/></label>
      {rows[0]?.file.type.startsWith("image/")&&<button disabled={running} onClick={()=>setSplit(true)}>切分首图</button>}<FeatureGuide name="utilities" title="本机工具" />
    </div>
    <small>只在本机处理，不上传、不扣积分。另存副本，原件不变。AI 重绘需在创作区另行确认。</small>
    <fieldset disabled={running} className="pf-row">
      {["image","join","mark"].includes(op)&&<>
        <select aria-label="图片输出格式" value={opts.format} onChange={e=>option("format",e.target.value)}>{formats.map(f=><option key={f} value={f}>{f}</option>)}</select>
        {number("最长边 px","maximum",1,16384)}
        {opts.format!=="png"&&number("质量 %","quality",5,100)}
        {op==="image"&&Object.entries({left:"裁左 %",top:"裁上 %",right:"裁右 %",bottom:"裁下 %"}).map(([k,v])=>number(v,k,0,99))}
        {op==="join"&&<select aria-label="拼接方向" value={opts.vertical?"v":"h"} onChange={e=>option("vertical",e.target.value==="v")}><option value="h">横向拼接</option><option value="v">纵向拼接</option></select>}
        {op==="mark"&&<input aria-label="水印文字" maxLength={120} placeholder="右下角水印文字" value={opts.watermark} onChange={e=>option("watermark",e.target.value)}/>}
      </>}
      {op==="still"&&<>{!opts.tail&&number("时间（秒）","seconds",0,99999,.01)}<label><input type="checkbox" checked={!!opts.tail} onChange={e=>option("tail",e.target.checked)}/> 取尾帧</label></>}
      {op==="sound"&&<select aria-label="WAV 采样率" value={opts.rate} onChange={e=>option("rate",+e.target.value)}>{[16000,24000,44100,48000].map(n=><option key={n} value={n}>PCM 16 · {n} Hz</option>)}</select>}
      {op==="rename"&&<input aria-label="文件名前缀" value={opts.prefix} maxLength={44} onChange={e=>option("prefix",e.target.value)}/>}
    </fieldset>
    {rows.length>0&&<div className="pf-row">
      {running?<button onClick={()=>control.current?.abort()}>停止处理</button>:<button className="pf-primary" onClick={()=>start()}>开始处理 · {rows.length} 个文件</button>}
      <button disabled={running} onClick={()=>{setRows([]);setStatus("");}}>清空列表</button>
    </div>}
    {status&&<p role="status">{status}</p>}
    <div className="pf-asset-list">{rows.map(row=><div key={row.id} className="pf-asset">
      <Output row={row} save={save}/>
      {row.error&&<button disabled={running} onClick={()=>start(row)}>重试此项</button>}
      <button disabled={running} aria-label={"移除 "+row.file.name} onClick={()=>setRows(rows.filter(r=>r!==row))}><X size={14}/></button>
    </div>)}</div>
  </section>;
}
