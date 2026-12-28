import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Box, Check, Pencil, FolderOpen, ImagePlus, Layers, LayoutGrid, Link2, List, Mountain, Plus, Search, Trash2, UserRound, X } from "lucide-react";
import {
  bindProjectLibraryAsset, getProjectLibrary, libraryShotUsage, removeProjectLibraryAsset,
  renameProjectLibraryAsset, saveProjectLibraryImage, setProjectLibraryPrimary,
} from "../lib/canvasProjectLibrary.js";
import {CATEGORY_LIMIT,libraryCategory,projectCategories,removeCategory,saveCategory} from "../lib/libraryCategories.js";
import FeatureGuide from "./FeatureGuide.jsx";
import { canvasBatchDownloads, readCanvasDownload } from "../lib/creationCanvasDownloads.js";
import { prepareReferenceImage, REFERENCE_FILE_ACCEPT } from "../lib/referenceImage.js";
import { getStoryboard } from "../lib/creationCanvasStoryboard.js";
import useCanvasAssetUrl from "./useCanvasAssetUrl.js";
import "./creationCanvasFinish.css";
import "./creationCanvasLibrary.css";
import {AssetDrawer} from "./AssetShelf";
import {promoteAsset} from "../lib/personalAssets.js";

const categoryIcons = { style: Layers, all: FolderOpen, character: UserRound, scene: Mountain, prop: Box, reference: ImagePlus };

function CategoryEditor({id,name,count,onSave,onClose,busy}) {
  const [value,setValue]=useState(name||"");
  const [confirm,setConfirm]=useState(false);
  const [error,report]=useState("");
  const input=useRef(null);
  useEffect(()=>{input.current?.focus();input.current?.select();},[]);
  return <form className="cl-category-editor" aria-label={id?"管理分类":"新建分类"} onKeyDown={event=>{
    if(event.key==="Escape"&&!busy&&!event.nativeEvent.isComposing){event.stopPropagation();onClose();}
  }} onSubmit={event=>{
    event.preventDefault();
    if(!confirm&&!busy)onSave(value,false,report);
  }}>
    {confirm?<div className="cl-category-note">
      <p>移除「{name}」？{count?"其中 "+count+" 项素材将移到「参考素材」，图片版本和镜头绑定都会保留。":"这个分类里没有素材。"}</p>
      <button type="button" disabled={busy} onClick={()=>setConfirm(false)}>返回</button>
      <button type="button" className="cl-danger" disabled={busy} onClick={()=>onSave("",true,report)}>确认移除分类</button>
    </div>:<>
      <label>分类名称<input ref={input} value={value} maxLength={CATEGORY_LIMIT} required disabled={busy}
        placeholder="例如，服装、品牌标识" onChange={e=>{setValue(e.target.value);report("");}}/></label>
      <div>
        <button type="submit" className="cf-primary" disabled={busy||!value.trim()||value.trim()===name}>
          <Check size={15}/>{id?"保存分类名称":"创建分类"}</button>
        <button type="button" disabled={busy} onClick={onClose}>取消</button>
        {id&&<button type="button" className="cl-danger" disabled={busy} onClick={()=>{report("");setConfirm(true);}}>移除分类</button>}
      </div>
    </>}
    {error&&<p role="alert">{error}</p>}
  </form>;
}

function LibraryCard({entry,scope,active,onSelect,types}) {
  const version=entry.versions.find(row=>row.id===entry.primaryId);
  const url=useCanvasAssetUrl(scope.owner,scope.projectId,version?.assetId);
  return <button type="button" className="cl-card" aria-pressed={active} aria-controls="canvas-asset-detail" onClick={onSelect}>
    {url?<img src={url} alt="" loading="lazy"/>:<div className="cl-placeholder"><Layers size={25}/></div>}
    <span><strong>{entry.title}</strong><small>{types[libraryCategory(entry)]} · {entry.versions.length} 版</small></span>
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

function LibraryDetail({entry,project,scope,context,images,busy,run,onEdit,saveImage,types,onMove}) {
  const [saved,setSaved]=useState("");
  const [renaming,setRenaming]=useState(false);
  const [destination,move]=useState(libraryCategory(entry));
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
    <header className="cl-detail-head"><div><h3>{entry.title}</h3><span>{types[libraryCategory(entry)]} · {entry.versions.length} 版</span></div>
      {version?.id === entry.primaryId && <span className="cl-primary-mark">主图</span>}
      <button type="button" aria-label="修改素材名称" title="修改素材名称" aria-expanded={renaming} disabled={busy}
        onClick={()=>{setTitle(entry.title);move(libraryCategory(entry));setRenaming(!renaming);}}><Pencil size={15}/></button></header>
    {renaming&&<form className="cl-name" onSubmit={e=>{e.preventDefault();void run(async()=>{
      await onEdit(p=>renameProjectLibraryAsset(p,entry.id,title,destination));setRenaming(false);
      if(destination!==libraryCategory(entry))onMove(destination);
    });}}>
      <label>素材名称<input value={title} required maxLength={64} disabled={busy} onChange={event=>setTitle(event.target.value)}/></label>
      <label>分类<select value={destination} aria-label="修改素材分类" disabled={busy} onChange={e=>move(e.target.value)}>
        {Object.entries(types).map(([value,label])=><option key={value} value={value}>{label}</option>)}
      </select></label>
      <button type="submit" disabled={busy||!title.trim()||(title.trim()===entry.title&&destination===libraryCategory(entry))}>
        {destination===libraryCategory(entry)?"保存名称":"保存修改"}</button>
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
    <div className="pf-tools">
      <button disabled={busy || !version} onClick={()=>run(async()=>{
        const row=await promoteAsset(scope,entry,version,project);
        setSaved("已保存到我的资产 · "+row.title+"（共 "+row.versions.length+" 版）");
      })}>保存当前版本到我的资产</button>
      {saved&&<small role="status">{saved}</small>}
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
  const [editor,setEditor]=useState(null);
  const collection=useRef(null),folders=useRef(null);
  const types=projectCategories(project),categoryLabels={all:"全部素材",...types};
  const custom=project.libraryCategories?.find(c=>c.id===category);
  const counts=new Map();
  for(const entry of assets){
    const id=libraryCategory(entry);counts.set(id,(counts.get(id)||0)+1);
  }
  const term=search.trim().toLocaleLowerCase();
  const rows=assets.filter(item=>(category==="all"||libraryCategory(item)===category)&&
    (!term||item.title.toLocaleLowerCase().includes(term)||types[libraryCategory(item)]?.toLocaleLowerCase().includes(term)||item.versions.some(version=>version.filename?.toLocaleLowerCase().includes(term))));
  if(order==="name") rows.sort((a,b)=>a.title.localeCompare(b.title,"zh-CN"));
  else rows.sort((a,b)=>(b.versions.at(-1)?.createdAt||0)-(a.versions.at(-1)?.createdAt||0));
  const active=rows.find(item=>item.id===choice)||rows[0];

  async function run(callback,onError=setNotice) {
    if (lock.current) return;
    lock.current=true;setBusy(true);setNotice("");
    try {await callback();}
    catch(error){onError(error.message||"操作未完成，请重试。");}
    finally{lock.current=false;setBusy(false);}
  }
  function beginCategory(id=""){
    setEditor({id});setNotice("");
    if(collection.current)collection.current.scrollTop=0;
  }
  function chooseCategory(value){
    setCategory(value);setChoice("");setEditor(null);
    if(value!=="all")setDraftCategory(value);
  }
  function saveFolder(name,drop,report){
    const id=editor.id;
    void run(async()=>{
      const updated=await onEdit(p=>drop?removeCategory(p,id):saveCategory(p,name,id));
      const target=drop?"reference":id||updated.libraryCategories.at(-1).id;
      setCategory(target);setDraftCategory(target);setEditor(null);setSearch("");
      if(!id){setMaking(true);setChoice("");}
      requestAnimationFrame(()=>{
        folders.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({block:"nearest",inline:"nearest"});
        if(!id)collection.current?.querySelector(".cl-new [aria-label='素材名称']")?.focus();
      });
    },report);
  }
  function saveImage({entry,file,item}) {
    void run(async()=>{
      const selected=file||await readCanvasDownload(item,scope);
      const candidateName=file?.name||item.name||"参考图";
      const image=await prepareReferenceImage(selected,{name:candidateName});
      const name=entry?.title||title.trim()||item?.title||candidateName.replace(/\.[^.]+$/,"");
      const updated=await onEdit((latest,[assetId])=>saveProjectLibraryImage(latest,assetId,{
        id:entry?.id,name:name.slice(0,64),category:entry?libraryCategory(entry):draftCategory,filename:image.name||candidateName,
      }),[image.blob||image]);
      if (!entry) {
        setChoice(updated?.projectLibrary.at(-1)?.id||"");setMaking(false);setTitle("");setSearch("");
        if(category!=="all")setCategory(draftCategory);
      }
      else setNotice("已添加参考图版本。");
    });
  }
  function showCreation() {
    setEditor(null);
    setDraftCategory(category==="all"?"character":category);
    setMaking(open=>!open);
  }

  return <section className="cf-workbench cl-workbench" aria-label="项目素材库">
    <header className="cf-top cl-top"><div><h2><FolderOpen size={21}/>项目素材库</h2><FeatureGuide name="library" title="项目素材库" compact/><span>{assets.length} 项 · 本机项目</span></div>
      <div>{onStoryboard && <button type="button" onClick={onStoryboard}><ArrowLeft size={15}/>返回分镜</button>}
        <button className="cf-primary" type="button" data-library="create" disabled={busy} aria-expanded={making} onClick={showCreation}><Plus size={16}/>新建素材</button></div></header>
    <AssetDrawer label="从我的资产引用" scope={scope} owner={scope.owner} onEdit={onEdit} onCopied={id=>{setSearch("");setCategory("all");setEditor(null);setChoice(id);}}/>
    {project.voiceAssets?.length>0&&<div className="pf-tools"><details><summary>本项目音色 · {project.voiceAssets.length}</summary>
      {project.voiceAssets.map(v=><div className="pf-row" key={v.id}>{v.title} · {v.voiceId}
        <button disabled={busy} onClick={()=>run(()=>onEdit(p=>({...p,voiceAssets:p.voiceAssets.filter(i=>i.id!==v.id)})))}>移除引用</button></div>)}</details></div>}
    <div className="cl-grid cl-browser">
      <nav className="cl-folders" ref={folders} aria-label="项目素材分类">
        <div className="cl-folder-heading"><span>本项目</span>
          <button type="button" disabled={busy} data-library="category" aria-label="新建分类" aria-expanded={editor?.id===""}
            onClick={()=>beginCategory()}><Plus size={15}/>新建分类</button>
        </div>
        {Object.entries(categoryLabels).map(([value,label])=>{
          const Icon=categoryIcons[value]||FolderOpen;
          const count=value==="all"?assets.length:counts.get(value)||0;
          return <button key={value} type="button" aria-pressed={category===value} disabled={busy} title={label} onClick={()=>chooseCategory(value)}><Icon size={16}/><span>{label}</span><small>{count}</small></button>;
        })}
      </nav>
      <div className="cl-collection" ref={collection}>
        <div className="cl-search-toolbar">
          <div className="cl-search"><Search size={16}/><input type="search" aria-label="搜索项目素材" placeholder="搜名称、分类或文件名"
            value={search} onChange={event=>setSearch(event.target.value)}/>
            {search&&<button type="button" aria-label="清空素材搜索" onClick={()=>setSearch("")}><X size={15}/></button>}</div>
          <div className="cl-view-controls"><select aria-label="素材排序" value={order} onChange={event=>setOrder(event.target.value)}>
            <option value="recent">最近更新</option><option value="name">按名称</option>
          </select><div role="group" aria-label="素材显示方式">
            <button type="button" aria-label="网格视图" aria-pressed={layout==="grid"} onClick={()=>setLayout("grid")}><LayoutGrid size={16}/></button>
            <button type="button" aria-label="列表视图" aria-pressed={layout==="list"} onClick={()=>setLayout("list")}><List size={17}/></button>
          </div></div>
        </div>
        {editor&&<CategoryEditor key={editor.id||"create"} id={editor.id} name={categoryLabels[editor.id]}
          count={counts.get(editor.id)||0} busy={busy} onClose={()=>setEditor(null)} onSave={saveFolder}/>}
        {making&&<div className="cl-new"><div className="cl-new-fields">
          <label>分类<select aria-label="新素材分类" value={editor?.id===""?"new":draftCategory} disabled={busy}
            onChange={event=>{
              if(event.target.value==="new")beginCategory();
              else{setEditor(null);setDraftCategory(event.target.value);}
            }}>
            {Object.entries(types).map(([value,label])=><option key={value} value={value}>{label}</option>)}
            <option value="new">＋ 自定义分类</option>
          </select></label><label>素材名称（选填）<input aria-label="素材名称" value={title} maxLength={64} disabled={busy}
            placeholder="例如，主角雨衣" onChange={event=>setTitle(event.target.value)}/></label></div>
          <ImagePicker label="从画布保存图片" items={images} disabled={busy||!!editor} onPick={item=>saveImage({item})} onFile={file=>saveImage({file})}/></div>}
        <div className="cl-collection-heading"><h3>{categoryLabels[category]}</h3>
          {custom&&<button type="button" disabled={busy} onClick={()=>beginCategory(category)} aria-expanded={editor?.id===category}><Pencil size={13}/>管理分类</button>}
          <span role="status">{rows.length} 项</span></div>
        {rows.length?<div className={layout==="list"?"cl-cards cl-cards-list":"cl-cards"}>{rows.map(item=><LibraryCard key={item.id} types={types}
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
        busy={busy} run={run} onEdit={onEdit} saveImage={saveImage} types={types}
        onMove={value=>{if(category!=="all")chooseCategory(value);setSearch("");setChoice(active.id);}}/>}
    </div>
    {busy&&<p className="cf-feedback" role="status">正在保存项目素材…</p>}
    {notice&&<p className="cf-feedback" role="status">{notice}</p>}
  </section>;
}
