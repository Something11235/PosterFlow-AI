import {useEffect,useState} from "react";
import {Download} from "lucide-react";
import {probeMotion} from "../../lib/motion/encode.js";
import {clearMotionCache,exportMotion,sendToFilm,outputInfo,exportReceipt} from "../../lib/motion/delivery.js";
import {reviewMotion,localRepair,checkRepair} from "../../lib/motion/review.js";
import {updateMotion} from "../../lib/motion/store.js";
import {motionArchive,subtitles} from "../../lib/motion/archive.js";
import {safeCanvasName} from "../../lib/creationCanvasDownloads.js";
import {saveBrowserFile} from "../../lib/browserSave.js";

export default function FinishPanel({owner,row,act,stage,change,accept,select,setTab}){
  const {doc,report}=row;
  const [short,choose]=useState(1080),[spec,ready]=useState(null);
  const [last,setLast]=useState(null),[status,record]=useState(null);
  const [retry,recheck]=useState(0);
  useEffect(()=>{
    let active=true;
    Promise.all([outputInfo(owner,doc.id),exportReceipt(owner,doc.id)]).then(([output,state])=>{
      if(active){setLast(output);record(state);if(state?.version===doc.version&&state?.status!=="complete")choose(state.short);}
    }).catch(()=>{});
    return ()=>{active=false;};
  },[owner,doc.id,doc.version,retry]);
  const basename=safeCanvasName(doc.brief.name)+"-v"+doc.version;
  async function check(signal,progress){
    const result=await reviewMotion(owner,doc,{signal,progress});
    const saved=await updateMotion(owner,row,current=>({...current,report:result}));
    accept(saved);return result;
  }
  function probe(){
    act("正在试编码",async signal=>{
      ready(null);
      ready(await probeMotion(doc.ratio,doc.fps,short,Object.values(doc.tracks).some(t=>t.enabled&&t.gain),signal));
    });
  }
  function deliver(){
    act("导出视频",async(signal,progress)=>{
      try{
        const checked=report||await check(signal,progress);
        if(checked.blocking)throw new Error("检查发现会影响成片的问题，请先处理下方标注。");
        const result=await exportMotion(owner,doc,spec,{signal,progress});
        record({status:"complete",version:doc.version});setLast(result);
      }finally{recheck(n=>n+1);}
    });
  }
  function toFilm(){
    act("准备成片时间线",async()=>{
      const project=await sendToFilm(owner,doc,last);
      window.dispatchEvent(new CustomEvent("posterflow:canvas-project",{detail:{owner,id:project.id}}));
    });
  }
  const same=last?.version===doc.version;
  const resume=status&&status.version===doc.version&&status.status!=="complete";
  return <>
    <header><h3>检查与导出</h3><small>浏览器本机完成</small></header>
    <div className="mv-pair">
      <label>输出分辨率<select value={short} onChange={e=>{choose(+e.target.value);ready(null);}}>
        <option value={720}>720p</option><option value={1080}>1080p</option>
        {doc.ratio!=="1:1"&&<option value={2160}>试用 4K</option>}
      </select></label>
      <label>输出帧率<select value={doc.fps} onChange={e=>change({settings:{fps:+e.target.value}})}>
        <option value={30}>30 fps</option><option value={60}>60 fps</option>
      </select></label>
    </div>
    <div className="pf-row">
      <button onClick={()=>act("逐镜检查",check)}>逐镜检查</button>
      <button className={spec?"":"pf-primary"} onClick={probe}>测试导出能力</button>
    </div>
    {spec&&<small>{spec.width} × {spec.height} · {spec.fps} fps · {spec.type==="video/mp4"?"MP4":"WebM"} · 试编 {spec.trialMs} 毫秒</small>}
    {resume&&<p>上次已保留 {status.completed} / {status.total} 镜。选择相同规格可复用已完成片段。</p>}
    <button type="button" className={spec?"pf-primary":""} disabled={!spec||report?.blocking||short!==spec.short} onClick={deliver}>
      {resume?"继续导出":"检查并导出成片"}
    </button>
    <small>请保持页面打开。中断后会保留已完成片段。内存或设备不足可改用 720p、30 帧，或下载工程后在更高配置的设备继续。</small>
    {last&&<section className="mv-receipt">
      <strong>{same?"成片已就绪":"保留的成片"} · v{last.version}</strong>
      <p>{last.width} × {last.height} · {last.check.frames} 帧 · {last.check.seconds.toFixed(2)} 秒</p>
      <small>音画首尾最大偏差 {last.check.driftMs} 毫秒 · 复用 {last.hits.length} 镜 · 新绘 {last.encoded.length} 镜</small>
      <div className="pf-row">
        <button className="pf-primary" onClick={()=>act("保存成片",()=>saveBrowserFile(safeCanvasName(last.name)+"-v"+last.version+"-"+last.short+"p."+(last.blob.type==="video/mp4"?"mp4":"webm"),()=>last.blob))}>
          <Download size={15}/>下载成片</button>
        {same&&<button onClick={toFilm}>送至成片工作台</button>}
      </div>
      {same&&<small>新建独立画布，每镜一个片段，附混音。{doc.ratio==="1:1"?"方版放在横版中完整显示。":""}</small>}
    </section>}
    {report&&<section className="mv-receipt">
      <strong>{report.issues.length?"检查结果":"抽检通过"} · {report.frames.length} 帧</strong>
      <small>含首、中、尾帧、转场与字幕关键时间。混音峰值 {Math.round(report.peak*100)}%。仍需人工核对文案和构图。</small>
      {report.issues.map(issue=><div key={(issue.id||"")+issue.code}>
        <p>{issue.id&&"第 "+(issue.index+1)+" 镜 · "}{issue.at} {issue.message}</p>
        {issue.id&&<div className="pf-row">
          <button onClick={()=>{select(issue.id,issue.frame);setTab("shot");}}>定位镜头</button>
          {["draw","black","reading","overflow"].includes(issue.code)&&
            <button onClick={()=>act("复检修改方案",async(signal,progress)=>{
              const next=localRepair(doc,issue);
              const result=await checkRepair(owner,doc,next,issue.id,{signal,progress});
              select(issue.id,issue.frame);stage(()=>result.doc,"本机修复副本");
            })}>尝试本机修复</button>}
          {["still","black","silence"].includes(issue.code)&&
            <button onClick={()=>change({id:issue.id,patch:{[{still:"allowStill",black:"allowBlack",silence:"allowSilence"}[issue.code]]:true}})}>标记为有意</button>}
        </div>}
      </div>)}
    </section>}
    <details><summary>工程包、字幕与缓存</summary>
      <p>工程包包括可编辑脚本、引用的本机文件和检查报告，请妥善保存。</p>
      <div className="pf-row">
        <button onClick={()=>act("打包工程",()=>saveBrowserFile(basename+".pfmotion.zip",()=>motionArchive(owner,doc,report)))}>下载分镜工程</button>
        <button onClick={()=>act("保存字幕",()=>saveBrowserFile(basename+".srt",()=>new Blob([subtitles(doc)],{type:"application/x-subrip"})))}>另存字幕</button>
        <button onClick={()=>{if(confirm("清除此工程的渲染缓存？保留工程和成片，分段导入需重新渲染。"))act("清理本机缓存",()=>clearMotionCache(owner,doc.id));}}>清除分段缓存</button>
      </div>
    </details>
  </>;
}
