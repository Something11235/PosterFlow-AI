import { useRef, useState } from "react";
import { ArrowLeft, Box, Check, Pencil, FolderOpen, ImagePlus, Layers, LayoutGrid, Link2, List, Mountain, Plus, Search, Trash2, UserRound, X } from "lucide-react";
import {
  PROJECT_ASSET_TYPES, bindProjectLibraryAsset, getProjectLibrary, libraryShotUsage, removeProjectLibraryAsset,
  renameProjectLibraryAsset, saveProjectLibraryImage, setProjectLibraryPrimary,
} from "../lib/canvasProjectLibrary.js";
import { canvasBatchDownloads, readCanvasDownload } from "../lib/creationCanvasDownloads.js";
import { prepareReferenceImage, REFERENCE_FILE_ACCEPT } from "../lib/referenceImage.js";
import { getStoryboard } from "../lib/creationCanvasStoryboard.js";
import useCanvasAssetUrl from "./useCanvasAssetUrl.js";
import "./creationCanvasFinish.css";
import "./creationCanvasLibrary.css";

const categoryIcons = { all: FolderOpen, character: UserRound, scene: Mountain, prop: Box, reference: ImagePlus };
const categoryLabels = { all: "全部素材", ...PROJECT_ASSET_TYPES };

function LibraryCard({entry,scope,active,onSelect}) {
  const version=entry.versions.find(row=>row.id===entry.primaryId);
  const url=useCanvasAssetUrl(scope.owner,scope.projectId,version?.assetId);
  return <button type="button" className="cl-card" aria-pressed={active} aria-controls="canvas-asset-detail" onClick={onSelect}>
    {url?<img src={url} alt="" loading="lazy"/>:<div className="cl-placeholder"><Layers size={25}/></div>}
    <span><strong>{entry.title}</strong><small>{PROJECT_ASSET_TYPES[entry.category]} · {entry.versions.length} 版</small></span>
  </button>;
}

function VersionThumbnail({scope, version, number, primary, selected, disabled, onPick}) {
  const url=useCanvasAssetUrl(scope.owner,scope.projectId,version.assetId);
  const label="查看第 "+number+" 版"+(primary?"（主图）":"");
  return <button type="button" className="cl-version-thumb" aria-label={label} title={label}
    aria-pressed={selected} disabled={disabled} onClick={onPick}>
    {url?<img src={url} alt="" loading="lazy"/>:<Layers size={16}/>}
    <span>{primary&&<Check size={12}/>}V{number}</span>
  </button>;
}

function ImagePicker({label,items,disabled,onPick,onFile}) {
  return <div className="cf-media-pick">
    <select aria-label={label} value="" disabled={disabled||!items.length} onChange={event=>{
      const item=items.find(row=>row.id===event.target.value);
      if(item)onPick(item);
    }}>
      <option value="">{items.length?label:"画布暂无可选图片"}</option>
      {items.map(item=><option key={item.id} value={item.id}>{item.title}</option>)}
    </select>
    <label className="cf-upload"><ImagePlus size={15}/>上传图片<input aria-label={label+"（上传图片）"} type="file"
      accept={REFERENCE_FILE_ACCEPT} disabled={disabled} onChange={event=>{
        const [file]=event.target.files;event.target.value="";if(file)onFile(file);
      }}/></label>
  </div>;
}

function LibraryDetail({entry,project,scope,context,images,busy,run,onEdit,saveImage}) {
  const [renaming,setRenaming]=useState(false);
  const [title,setTitle]=useState(entry.title),[chosenVersion,setChosenVersion]=useState("");
  const [shotIds,setShotIds]=useState([]),[kind,setKind]=useState("image"),[remove,setRemove]=useState(false);
  const primary=entry.versions.find(row=>row.id===entry.primaryId);
  const version=entry.versions.find(row=>row.id===chosenVersion)||primary;
  const url=useCanvasAssetUrl(scope.owner,scope.projectId,version?.assetId);
  const shots=getStoryboard(project).shots;
  const usage=libraryShotUsage(project,entry.id);
  const selectedIds=shots.filter(shot=>shotIds.includes(shot.id)).map(shot=>shot.id);
  const usingVersion=usage.filter(row=>row.kind===kind&&row.versionId!==version?.id);
  function toggle(id) {setShotIds(ids=>ids.includes(id)?ids.filter(row=>row!==id):[...ids,id]);}

  return <aside className="cl-detail" id="canvas-asset-detail" aria-label="素材与镜头">
    <div className="cl-detail-image">{url?<img src={url} alt={entry.title}/>:<div className="cl-placeholder"><Layers size={25}/></div>}</div>
    <header className="cl-detail-head"><div><h3>{entry.title}</h3><span>{PROJECT_ASSET_TYPES[entry.category]} · {entry.versions.length} 版</span></div>
      {version?.id === entry.primaryId && <span className="cl-primary-mark">主图</span>}
      <button type="button" aria-label="修改素材名称" title="修改素材名称" aria-expanded={renaming} disabled={busy}
        onClick={()=>{setTitle(entry.title);setRenaming(!renaming);}}><Pencil size={15}/></button></header>
    {renaming&&<form className="cl-name" onSubmit={e=>{e.preventDefault();void run(async()=>{
      await onEdit(p=>renameProjectLibraryAsset(p,entry.id,title));setRenaming(false);
    });}}>
      <label>素材名称<input value={title} required maxLength={64} disabled={busy} onChange={event=>setTitle(event.target.value)}/></label>
      <button type="submit" disabled={busy||title.trim()===entry.title}>保存名称</button>
    </form>}
    <div className="cl-versions"><label>参考图版本
      <select aria-label="参考图版本" value={version?.id||""} onChange={event=>setChosenVersion(event.target.value)} disabled={busy}>
        {entry.versions.map((item,index)=><option key={item.id} value={item.id}>第 {index+1} 版{item.id===entry.primaryId?" · 主图":""}</option>)}
      </select></label>
      <button type="button" disabled={busy||!version||version.id===entry.primaryId}
        onClick={()=>void run(()=>onEdit(p=>setProjectLibraryPrimary(p,entry.id,version.id)))}>设为主图</button></div>
    <div className="cl-version-strip" role="group" aria-label="版本缩略图">
      {entry.versions.map((item,index)=><VersionThumbnail key={item.id} scope={scope} version={item} number={index+1}
        primary={entry.primaryId===item.id} selected={version?.id===item.id} disabled={busy} onPick={()=>setChosenVersion(item.id)}/>)}
    </div>
    <ImagePicker label="从画布添加版本" disabled={busy} items={images}
      onPick={item=>saveImage({entry,item})} onFile={file=>saveImage({entry,file})}/>
    <div className="cl-bind">
      <h3><Link2 size={16}/>绑定到分镜</h3>
      <label>生成用途<select aria-label="素材生成用途" value={kind} disabled={busy} onChange={event=>setKind(event.target.value)}>
        <option value="image">分镜图参考</option><option value="video">视频参考</option>
      </select></label>
      {shots.length?<div className="cl-shots">{shots.map((shot,index)=>{
        const used=usage.find(row=>row.kind===kind&&row.shotId===shot.id);
        return <label key={shot.id}><input type="checkbox" checked={shotIds.includes(shot.id)} disabled={busy} aria-label={"绑定镜头 "+(index+1)}
          onChange={()=>toggle(shot.id)}/><span>{String(index+1).padStart(2,"0")} {shot.title}</span>
          {used&&<small>{used.versionId===version?.id?"已引用此版本":"引用其他版本"}</small>}</label>;
      })}</div>:<p>添加分镜后，即可把同一参考图绑定到多个镜头。</p>}
      {usingVersion.length>0&&<button type="button" disabled={busy} onClick={()=>setShotIds([...new Set(usingVersion.map(row=>row.shotId))])}>选中使用旧版本的镜头</button>}
      <button type="button" className="cf-primary" disabled={busy||!version||!selectedIds.length} onClick={()=>void run(async()=>{
        await onEdit(p=>bindProjectLibraryAsset(p,entry.id,version.id,selectedIds,kind,context));
        setShotIds([]);
      })}>应用到 {selectedIds.length} 个镜头</button>
    </div>
    {remove?<div className="cl-remove"><span>移出素材库后，已有画布引用仍可使用。</span>
      <button type="button" disabled={busy} onClick={()=>void run(()=>onEdit(p=>removeProjectLibraryAsset(p,entry.id)))}>确认移出</button>
      <button type="button" onClick={()=>setRemove(false)}>取消</button></div>:
      <button type="button" className="cl-drop" disabled={busy} onClick={()=>setRemove(true)}><Trash2 size={15}/>移出素材库</button>}
  </aside>;
}

export default function CreationCanvasProjectLibrary({project,scope,context,onEdit,onStoryboard}) {
  const [category,setCategory]=useState("all"),[choice,setChoice]=useState("");
  const [draftCategory,setDraftCategory]=useState("character");
  const [making,setMaking]=useState(false),[title,setTitle]=useState("");
  const [search,setSearch]=useState(""),[layout,setLayout]=useState("grid");
  const [order,setOrder]=useState("recent");
  const [busy,setBusy]=useState(false),[notice,setNotice]=useState("");
  const lock=useRef(false);
  const images=canvasBatchDownloads(project).filter(item=>["image","frame"].includes(item.kind));
  const assets=getProjectLibrary(project);
  const term=search.trim().toLocaleLowerCase();
  const rows=assets.filter(item=>(category==="all"||item.category===category)&&
    (!term||item.title.toLocaleLowerCase().includes(term)||item.versions.some(version=>version.filename?.toLocaleLowerCase().includes(term))));
  if(order==="name") rows.sort((a,b)=>a.title.localeCompare(b.title,"zh-CN"));
  else rows.sort((a,b)=>(b.versions.at(-1)?.createdAt||0)-(a.versions.at(-1)?.createdAt||0));
  const active=rows.find(item=>item.id===choice)||rows[0];

  async function run(callback) {
    if (lock.current) return;
    lock.current=true;setBusy(true);setNotice("");
    try {await callback();}
    catch(error){setNotice(error.message||"操作未完成，请重试。");}
    finally{lock.current=false;setBusy(false);}
  }
  function saveImage({entry,file,item}) {
    void run(async()=>{
      const selected=file||await readCanvasDownload(item,scope);
      const candidateName=file?.name||item.name||"参考图";
      const image=await prepareReferenceImage(selected,{name:candidateName});
      const name=entry?.title||title.trim()||item?.title||candidateName.replace(/\.[^.]+$/,"");
      const updated=await onEdit((latest,[assetId])=>saveProjectLibraryImage(latest,assetId,{
        id:entry?.id,name:name.slice(0,64),category:entry?.category||draftCategory,filename:image.name||candidateName,
      }),[image.blob||image]);
      if (!entry) {
        setChoice(updated?.projectLibrary.at(-1)?.id||"");setMaking(false);setTitle("");setSearch("");
        if(category!=="all")setCategory(draftCategory);
      }
      else setNotice("已添加参考图版本。");
    });
  }
  function showCreation() {
    setDraftCategory(category==="all"?"character":category);
    setMaking(open=>!open);
  }

  return <section className="cf-workbench cl-workbench" aria-label="项目素材库">
    <header className="cf-top cl-top"><div><h2><FolderOpen size={21}/>项目素材库</h2><span>{assets.length} 项 · 本机项目</span></div>
      <div>{onStoryboard && <button type="button" onClick={onStoryboard}><ArrowLeft size={15}/>返回分镜</button>}
        <button className="cf-primary" type="button" disabled={busy} aria-expanded={making} onClick={showCreation}><Plus size={16}/>新建素材</button></div></header>
    <div className="cl-grid cl-browser">
      <nav className="cl-folders" aria-label="项目素材分类">
        <p>本项目</p>
        {Object.entries(categoryLabels).map(([value,label])=>{
          const Icon=categoryIcons[value];
          const count=value==="all"?assets.length:assets.filter(item=>item.category===value).length;
          return <button key={value} type="button" aria-pressed={category===value} disabled={busy} onClick={()=>{
            setCategory(value);setChoice("");if(value!=="all")setDraftCategory(value);
          }}><Icon size={16}/><span>{label}</span><small>{count}</small></button>;
        })}
      </nav>
      <div className="cl-collection">
        <div className="cl-search-toolbar">
          <div className="cl-search"><Search size={16}/><input type="search" aria-label="搜索项目素材" placeholder="搜名称或文件名"
            value={search} onChange={event=>setSearch(event.target.value)}/>
            {search&&<button type="button" aria-label="清空素材搜索" onClick={()=>setSearch("")}><X size={15}/></button>}</div>
          <div className="cl-view-controls"><select aria-label="素材排序" value={order} onChange={event=>setOrder(event.target.value)}>
            <option value="recent">最近更新</option><option value="name">按名称</option>
          </select><div role="group" aria-label="素材显示方式">
            <button type="button" aria-label="网格视图" aria-pressed={layout==="grid"} onClick={()=>setLayout("grid")}><LayoutGrid size={16}/></button>
            <button type="button" aria-label="列表视图" aria-pressed={layout==="list"} onClick={()=>setLayout("list")}><List size={17}/></button>
          </div></div>
        </div>
        {making&&<div className="cl-new"><div className="cl-new-fields">
          <label>分类<select aria-label="新素材分类" value={draftCategory} disabled={busy} onChange={event=>setDraftCategory(event.target.value)}>
            {Object.entries(PROJECT_ASSET_TYPES).map(([value,label])=><option key={value} value={value}>{label}</option>)}
          </select></label><label>素材名称 <small>选填</small><input value={title} maxLength={64} disabled={busy}
            placeholder="例如，主角雨衣" onChange={event=>setTitle(event.target.value)}/></label></div>
          <ImagePicker label="从画布保存图片" items={images} disabled={busy} onPick={item=>saveImage({item})} onFile={file=>saveImage({file})}/></div>}
        <div className="cl-collection-heading"><h3>{categoryLabels[category]}</h3><span role="status">{rows.length} 项</span></div>
        {rows.length?<div className={layout==="list"?"cl-cards cl-cards-list":"cl-cards"}>{rows.map(item=><LibraryCard key={item.id}
          entry={item} scope={scope} active={active?.id===item.id} onSelect={()=>{
            setChoice(item.id);setMaking(false);
            if(document.querySelector(".cl-workbench")?.clientWidth<=740) requestAnimationFrame(()=>document.getElementById("canvas-asset-detail")?.scrollIntoView({block:"start"}));
          }}/>)}</div>:<div className="cl-empty">
          {term?<Search size={23}/>:<FolderOpen size={23}/>}
          <strong>{term?"没有匹配的素材":"这里还没有素材"}</strong>
          <p>{term?"可按素材名称或上传时的文件名查找。":"上传参考图，或把画布中的图片存进这个项目。"}</p>
          {!making&&!term&&<button type="button" disabled={busy} onClick={showCreation}><Plus size={15}/>添加参考图</button>}
        </div>}
      </div>
      {active && <LibraryDetail key={active.id} entry={active} project={project} scope={scope} context={context} images={images}
        busy={busy} run={run} onEdit={onEdit} saveImage={saveImage}/>}
    </div>
    {busy&&<p className="cf-feedback" role="status">正在保存项目素材…</p>}
    {notice&&<p className="cf-feedback" role="status">{notice}</p>}
  </section>;
}
