import {AssetDrawer} from "./AssetShelf.jsx";
import {assetFile,assetLink} from "../lib/personalAssets.js";
import FeatureGuide from "./FeatureGuide.jsx";
import {useEffect, useRef, useState} from "react";
import {ArrowLeftRight, Lock, LockOpen, Undo2, Upload, Download} from "lucide-react";
import {getCanvasAsset} from "../lib/creationCanvasProject.js";
import {getShotNodes} from "../lib/creationCanvasStoryboard.js";
import {canvasModelOptions} from "../lib/creationCanvasGeneration.js";
import {saveBrowserFile} from "../lib/browserSave.js";
import {displayCredits} from "../lib/credits.js";
import {draftGrid, frameBasis, frameIssues, framePlan, initialGrid, bindFrames, undoFrames, exportShotList, addFrameDraft, connectFrameForVideo} from "../lib/storyboardFrames.js";
import {exportSlices, readGridImage} from "../lib/imageGridSplitter.js";
import useCanvasAssetUrl from "./useCanvasAssetUrl.js";
import "./production.css";

function Still({owner, project, shot}) {
  const image=getShotNodes(project,shot).image;
  const url=useCanvasAssetUrl(owner,project.id,shot.frame?.assetId || image?.run?.assetId);
  return url ? <img alt={shot.title} src={url}/> : <span>{shot.frame?"原件缺失":shot.camera || "未绑定"}</span>;
}

function Tile({source,cell}) {
  const ref=useRef(null);
  useEffect(()=>{
    const canvas=ref.current, scale=Math.min(1,500/Math.max(cell.width,cell.height));
    canvas.width=Math.max(1,Math.round(cell.width*scale));
    canvas.height=Math.max(1,Math.round(cell.height*scale));
    canvas.getContext("2d").drawImage(source,cell.x,cell.y,cell.width,cell.height,0,0,canvas.width,canvas.height);
  },[source,cell.x,cell.y,cell.width,cell.height]);
  return <canvas ref={ref}/>;
}

export default function StoryboardFrames({project,owner,active,context,onEdit,onRun,onSelect}) {
  const shots=project.storyboard.shots;
  const [ratio,setRatio]=useState(project.workflowTemplate?.ratio || "16:9");
  const [grid,setGrid]=useState(()=>initialGrid(shots.length,ratio));
  const [inset,setInset]=useState(0);
  const [source,setSource]=useState(null), [ids,setIds]=useState([]);
  const [target,setTarget]=useState("");
  const [personal,setPersonal]=useState(null);
  const [model,setModel]=useState(""), [note,setNote]=useState("");
  const [review,setReview]=useState(null);
  const [status,setStatus]=useState(""), [busy,setBusy]=useState(false);
  const input=useRef(null), guard=useRef(null);
  useEffect(()=>()=>source?.close?.(),[source]);
  useEffect(()=>()=>guard.current?.abort(),[]);
  const size=target?[1,1]:grid;
  const drafts=project.nodes.filter(n=>n.frameDraft).reverse();
  const pending=drafts.find(n=>n.run?.status==="pending");
  const stored=project.nodes.filter(n=>(n.run?.assetId || n.assetId) && (n.type==="image"||n.type==="reference"&&(!n.assetKind||n.assetKind==="image")));
  let cells=[], problems=[];
  if(source){
    try {cells=draftGrid(source.width,source.height,size,inset);problems=frameIssues(project,ids,cells.length,target);}
    catch(error){problems=[error.message];}
  }
  function reset(){setSource(null);setPersonal(null);setReview(null);setInset(0);setStatus("");}
  async function work(fn){
    if(guard.current)return;
    const controller=new AbortController();
    guard.current=controller;setBusy(true);setStatus("");
    try{await fn(controller.signal);}
    catch(error){if(!controller.signal.aborted)setStatus(error.message);}
    finally{guard.current=null;setBusy(false);}
  }
  function open(file,recipe,link){
    return work(async signal=>{
      const data=await file;
      if(!data)throw new Error("原图缺失，请在此设备重新选择。");
      const image=await readGridImage(data);
      if(signal.aborted){image.close?.();return;}
      const one=recipe?.shotId ?? target;
      reset();setSource(image);setTarget(one);setPersonal(link);
      if(recipe){setRatio(recipe.ratio);if(!one)setGrid(recipe.grid);}
      setIds(recipe?.ids || (one?[one]:shots.map(s=>s.id)));
    });
  }
  function apply(){
    return work(async signal=>{
      const files=await exportSlices(source,cells,{signal,archive:false,onProgress:i=>setStatus("正在切分第 "+i+" 格")});
      signal.throwIfAborted();
      await onEdit((p,assets)=>{
        if(frameBasis(p)!==frameBasis(project))throw new Error("镜头已变化，请再次核对。");
        return bindFrames(p,ids,assets,ratio,target,personal);
      },files);
      reset();setStatus("已绑定 "+files.length+" 幅画面。原视频未更改。");
    });
  }
  function generate(){
    return work(async ()=>{
      const saved=await onEdit(p=>addFrameDraft(p,review));
      if(!saved)return;
      setReview(null);
      await onRun(review.nodeId,null,review.quote);
    });
  }
  function pick(index,id){
    const next=ids.slice(0,cells.length), other=next.indexOf(id);
    if(other>=0)next[other]=next[index];
    next[index]=id;setIds(next);
  }
  const selected=shots.find(s=>s.id===target);
  const options=canvasModelOptions("image",context);
  const plan=()=>framePlan(project,context,{shotId:target,ratio,grid:size,model,note});
  const fixed=busy||!!review;
  return <div className="pf-tools pf-frames">
    <div className="pf-row">
      <select aria-label="分镜预览画幅" value={ratio} disabled={fixed} onChange={e=>{
        setRatio(e.target.value);if(!source)setGrid(initialGrid(shots.length,e.target.value));
      }}><option value="16:9">横版 16:9</option><option value="9:16">竖版 9:16</option></select>
      <select aria-label="绑定范围" value={target} disabled={fixed} onChange={e=>{reset();setModel("");setTarget(e.target.value);}}>
        <option value="">整张组合图</option>
        {shots.map((s,i)=><option key={s.id} value={s.id}>仅第 {i+1} 镜 · {s.title}</option>)}
      </select>
      {!target && ["列","行"].map((unit,i)=><label key={unit}><select aria-label={"网格"+unit} value={grid[i]} disabled={fixed}
        onChange={e=>setGrid(grid.map((v,j)=>i===j?Number(e.target.value):v))}>{Array.from({length:8},(_,n)=><option key={n} value={n+1}>{n+1} {unit}</option>)}</select></label>)}
      <input hidden type="file" accept="image/jpeg,image/webp,image/png" ref={input} onChange={e=>{if(e.target.files[0])void open(e.target.files[0]);e.target.value="";}}/>
      <button disabled={fixed} onClick={()=>input.current.click()}><Upload size={15}/>选择本机图片</button><FeatureGuide name="frames" title="分镜预览" active={active}/>
      {stored.length>0&&<select value="" aria-label="从画布选图" disabled={fixed} onChange={e=>{
        const n=stored.find(n=>n.id===e.target.value);
        if(n)void open(getCanvasAsset(owner,project.id,n.run?.assetId || n.assetId),n.frameDraft);
      }}><option value="">从画布选图…</option>{stored.map((n,i)=><option key={n.id} value={n.id}>{i+1} · {n.title}</option>)}</select>}
    </div>
    {target&&!source&&!fixed&&<AssetDrawer owner={owner} imagesOnly label={"@ 引用资产 · 第 "+(shots.findIndex(s=>s.id===target)+1)+" 镜"}
      onPick={(item,version)=>open(assetFile(item,version),null,assetLink(item,version))}/>}
    {personal&&<small>本镜将使用「{personal.title}」V{personal.number}，确认后保存独立画面。</small>}
    <div className="pf-strip" style={{"--pf-ratio":ratio.replace(":","/"),"--pf-columns":Math.min(6,source?size[0]:ratio==="16:9"?3:6)}}>
      {source?cells.map((c,i)=><div key={i}><div className="pf-still"><Tile source={source} cell={c}/></div>
        <label>{i+1} <ArrowLeftRight size={13}/><select aria-label={"第 "+(i+1)+" 格绑定"} value={ids[i]||""} disabled={fixed||!!target} onChange={e=>pick(i,e.target.value)}>
          <option value="" disabled>请选择</option>{shots.map((s,j)=><option key={s.id} value={s.id}>{j+1} · {s.title}</option>)}
        </select></label></div>):shots.map((s,i)=><button key={s.id} aria-pressed={active.id===s.id} onClick={()=>onSelect(s.id)}>
          <div className="pf-still"><Still owner={owner} project={project} shot={s}/></div>
          <span>{String(i+1).padStart(2,"0")}　{s.title} {s.frame && " · v"+s.frame.version}{s.frame?.locked&&"　锁定"}</span>
        </button>)}
    </div>
    {source?<><div className="pf-row">
      <label>裁去边缘 <input type="range" min="0" max={Math.floor(Math.min(source.width/size[0],source.height/size[1])/4)}
        value={inset} disabled={busy} onChange={e=>setInset(+e.target.value)}/> {inset} px</label>
      <small>更换镜头会交换两格。本机切分不扣积分，保留原图比例。</small>
      <button onClick={()=>{guard.current?.abort();reset();}}>取消切分</button>
      <button className="pf-primary" onClick={apply} disabled={busy||!!problems.length}>确认绑定</button>
    </div>{problems.length>0&&<p role="alert">{problems.join("，")}</p>}</>:<>
    <div className="pf-row">
      <button onClick={()=>{setTarget(active.id);setModel("");setReview(null);}} disabled={fixed||active.frame?.locked}>只重绘第 {shots.indexOf(active)+1} 镜</button>
      {active.frame&&<>
        <button disabled={fixed} onClick={()=>work(()=>onEdit(p=>({...p,storyboard:{...p.storyboard,shots:p.storyboard.shots.map(s=>s.id===active.id&&s.frame?{...s,frame:{...s.frame,locked:!s.frame.locked}}:s)}})))}>
          {active.frame.locked?<><LockOpen size={14}/>解锁画面</>:<><Lock size={14}/>锁定画面</>}</button>
        <button disabled={fixed} onClick={()=>work(async()=>{await onEdit(p=>connectFrameForVideo(p,active.id,context));setStatus("已连接本镜视频参考，未提交生成。");})}>用作本镜视频参考</button>
      </>}
      {project.storyboard.previous?.length>0&&<button disabled={fixed} onClick={()=>work(()=>onEdit(undoFrames))}><Undo2 size={14}/>撤销绑定</button>}
      <button disabled={fixed} onClick={()=>work(async()=>{
        const {createMotion,fromCanvas,openMotion}=await import("../lib/motion/store.js");
        const row=await createMotion(owner,await fromCanvas(owner,project));
        openMotion(row.id);
      })}>转入代码视频</button>
      <button onClick={()=>work(()=>saveBrowserFile("分镜清单.json",()=>new Blob([JSON.stringify(exportShotList(project),null,2)],{type:"application/json"})))}><Download size={14}/>导出镜头清单</button>
    </div>
    {pending?<button disabled={busy} onClick={()=>work(()=>onRun(pending.id,pending.run.requestId,{}))}>查询原任务 · {pending.title}</button>:<details key={target} open={!!target||undefined}>
      <summary>{target?"重绘「"+(selected?.title || "已移除")+"」":"生成一张组合预览图"}</summary>
      <div className="pf-row">
        <select aria-label="预览模型" value={model} disabled={fixed} onChange={e=>setModel(e.target.value)}>
          <option value="">{target?"沿用本镜模型":"当前生图模型"}</option>{options.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        <input value={note} maxLength={1200} disabled={fixed} onChange={e=>setNote(e.target.value)} placeholder="补充构图或修改要求" aria-label="补充预览要求"/>
        {!review&&<button onClick={()=>setReview(plan())} disabled={busy}>查看本次报价</button>}
      </div>
      {review&&<div className="pf-callout">
        {review.error?<p role="alert">{review.error}</p>:<>
          <p>{review.model} · 1 张 · {review.quote.billingMode==="own_key"?"自带 Key，供应商计费":displayCredits(review.quote.credits)+" 积分"}{target?"，沿用本镜参考":"，仅用剧本和镜头文字"}。只提交草稿，不改原图和视频。</p>
          <details><summary>查看发送内容</summary><p>{review.prompt}</p></details>
          <button className="pf-primary" disabled={busy} onClick={generate}>确认生成草稿</button>
        </>}
        <button disabled={busy} onClick={()=>setReview(null)}>取消报价</button>
      </div>}
    </details>}
    {drafts[0]&&!pending&&<div className="pf-row"><span>{drafts[0].title} · {drafts[0].run?.message||"尚未提交或等待取回"}</span>
      {drafts[0].run?.assetId&&<button className="pf-primary" disabled={fixed} onClick={()=>open(getCanvasAsset(owner,project.id,drafts[0].run.assetId),drafts[0].frameDraft)}>打开最新草稿</button>}
      {drafts[0].run?.status==="failed"&&<button disabled={fixed} onClick={()=>{const n=drafts[0];setTarget(n.frameDraft.shotId||"");setGrid(n.frameDraft.grid);setRatio(n.frameDraft.ratio);setModel(n.model);setStatus("已选失败范围，请重新核价。");}}>选回失败镜头</button>}
    </div>}</>}
    {status&&<p role="status">{status}</p>}
  </div>;
}
