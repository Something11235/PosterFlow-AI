import {useEffect,useRef,useState} from "react";
import {ArrowLeft,ArrowRight,LockKeyhole,LockKeyholeOpen,Upload} from "lucide-react";
import {BRIEF_FIELDS,SHOT_FIELDS,TRANSITIONS,ENGINES,SUBJECTS,TRACKS,RATIOS,patchMotion,explainMotionEdit} from "../../lib/motion/document.js";
import {timeline} from "../../lib/motion/clock.js";
import {storeMedia} from "../../lib/motion/store.js";
import {decodeMotionAudio,mixMotion} from "../../lib/motion/audio.js";
import {wavBlob} from "../../lib/localTools.js";

function Options({items}){
  return Object.entries(items).map(([key,name])=><option key={key} value={key}>{name}</option>);
}
function Toggle({label,locked,onChange}){
  return <button type="button" aria-pressed={locked} aria-label={label} onClick={()=>onChange(!locked)}>
    {locked?<LockKeyhole size={14}/>:<LockKeyholeOpen size={14}/>}{label}
  </button>;
}
function TextField({label,name,value,wide,limit,readOnly=false}){
  const props={defaultValue:value,name,maxLength:limit||2000,readOnly};
  return <label>{label}{wide?<textarea rows="2" {...props}/>:<input {...props}/>}</label>;
}

export function DirectorBrief({doc,stage,change}){
  const tl=timeline(doc);
  return <>
    <header><h3>导演方案</h3><small>共 {tl.frames} 帧 · {tl.seconds.toFixed(2)} 秒</small></header>
    <div className="pf-row">
      <Toggle label="锁定品牌色" locked={doc.lockBrand} onChange={lockBrand=>change({settings:{lockBrand}})}/>
      <Toggle label="锁定台词" locked={doc.lockCopy} onChange={lockCopy=>change({settings:{lockCopy}})}/>
    </div>
    <form onSubmit={e=>{
      e.preventDefault();const fields=new FormData(e.target);
      const brief=Object.fromEntries(Object.keys(BRIEF_FIELDS).map(key=>[key,fields.get(key)]));
      stage(()=>patchMotion(doc,{brief,settings:{brand:fields.get("brand")||doc.brand,ratio:fields.get("ratio"),
        fps:+fields.get("fps"),bpm:+fields.get("bpm")}}),"导演方案与交付规格");
    }}>
      {Object.entries(BRIEF_FIELDS).map(([key,label])=><TextField key={key} label={label} name={key} value={doc.brief[key]}
        wide={key==="claim"} readOnly={key==="claim"&&doc.lockCopy}/>)}
      <div className="mv-pair">
        <label>画幅<select name="ratio" defaultValue={doc.ratio}>{RATIOS.map(r=><option key={r}>{r}</option>)}</select></label>
        <label>帧率<select name="fps" defaultValue={doc.fps}><option value="30">30 fps</option><option value="60">60 fps</option></select></label>
        <label>品牌色<input name="brand" type="color" defaultValue={doc.brand} disabled={doc.lockBrand}/></label>
        <label>程序配乐 BPM<input name="bpm" type="number" defaultValue={doc.bpm} min={60} max={180} required/></label>
      </div>
      <small>名称、画幅、色彩与节奏用于绘制。主张和受众供逐镜设计参考，不会自动覆盖已写好的文案。</small>
      <button className="pf-primary">预览方案修改</button>
    </form>
  </>;
}

export function ShotPanel({owner,doc,id,stage,change,act,ai}){
  const shot=doc.shots[id],index=doc.order.indexOf(id);
  const [direction,write]=useState(""),[engine,setEngine]=useState(shot.engine);
  const [asset,pick]=useState(null);
  const [frames,setFrames]=useState(shot.frames);
  const [seconds,setSeconds]=useState(Number((shot.frames/doc.fps).toFixed(4)));
  const move=offset=>{
    const order=[...doc.order];
    order.splice(index,1);order.splice(index+offset,0,id);
    change({order});
  };
  function apply(e){
    e.preventDefault();const fields=new FormData(e.target);
    const patch=Object.fromEntries(Object.keys(SHOT_FIELDS).map(key=>[key,fields.get(key)]));
    for(const key of ["engine","subject","transition","material","code","color"])if(fields.has(key))patch[key]=fields.get(key);
    for(const key of ["light","particles","depth","frames"])patch[key]=Number(fields.get(key));
    for(const key of ["allowStill","allowSilence","allowBlack"])patch[key]=fields.has(key);
    if(asset){patch.asset=asset.key;patch.origin=asset.assets[asset.key].name;}
    stage(()=>patchMotion(doc,{id,patch,assets:asset?.assets}),"第 "+(index+1)+" 镜");
  }
  return <>
    <header>
      <h3>镜头 {String(index+1).padStart(2,"0")}</h3>
      <div className="pf-row">
        <button aria-label="前移镜头" disabled={shot.locked||!index} onClick={()=>move(-1)}><ArrowLeft size={15}/></button>
        <button aria-label="后移镜头" disabled={shot.locked||index===doc.order.length-1} onClick={()=>move(1)}><ArrowRight size={15}/></button>
        <Toggle label="锁定镜头" locked={shot.locked} onChange={locked=>change({id,patch:{locked}})}/>
      </div>
    </header>
    {shot.locked?<p>本镜已锁定。解锁后才能调整内容、时长或顺序。</p>:<>
      <label>只改这一镜
        <input placeholder="例如，把产品颜色改成金色" value={direction} maxLength={1600} onChange={e=>write(e.target.value)}/>
      </label>
      <div className="pf-row">
        <button type="button" disabled={!direction.trim()} onClick={()=>stage(()=>explainMotionEdit(doc,direction,id),"第 "+(index+1)+" 镜局部修改")}>本机预览修改</button>
        {ai?.(direction)}
      </div>
    </>}
    <form onSubmit={apply}>
      <fieldset disabled={shot.locked}>
        <TextField name="title" label="主标题" limit={90} value={shot.title} readOnly={doc.lockCopy}/>
        <TextField name="caption" label="字幕" wide value={shot.caption} readOnly={doc.lockCopy}/>
        <TextField name="camera" label="景别与运镜" value={shot.camera}/>
        <div className="mv-pair">
          <label>镜头秒数<input type="number" aria-label="镜头秒数" required min="0.001" max="120" step="any" value={seconds}
            onChange={e=>{const value=e.target.value;setSeconds(value);setFrames(value===""?"":Math.round(Number(value)*doc.fps));}}/></label>
          <label>镜头帧数<input type="number" name="frames" required min="1" max={120*doc.fps} value={frames}
            onChange={e=>{const value=e.target.value;setFrames(value);setSeconds(value===""?"":Number((Number(value)/doc.fps).toFixed(4)));}}/></label>
          <label>入场转场<select name="transition" defaultValue={shot.transition}><Options items={TRANSITIONS}/></select></label>
          <label>绘制方式<select name="engine" value={engine} onChange={e=>setEngine(e.target.value)}><Options items={ENGINES}/></select></label>
          <label>产品颜色<input name="color" type="color" defaultValue={shot.color} disabled={doc.lockBrand}/></label>
        </div>
        {engine==="image"&&<label className="mv-file">
          <Upload size={15}/>{asset?asset.assets[asset.key].name:shot.asset?"替换本镜图片":"添加本镜图片"}
          <input type="file" aria-label="本镜图片" accept="image/jpeg,image/png,image/webp" onChange={e=>{
            const file=e.target.files[0];e.target.value="";
            if(file)act("读取图片",async()=>pick(await storeMedia(owner,file,"image",file.name)));
          }}/>
        </label>}
        {engine==="script"&&shot.sourceRange&&<small className="mv-original" role="note">
          原片 {Number((shot.sourceRange.start/doc.sourceFilm.fps).toFixed(3))}–{Number((shot.sourceRange.end/doc.sourceFilm.fps).toFixed(3))} 秒。
          改时长会改变播放速度，标题和字幕叠加在原画面上。切换绘制方式或重绘会替换这一镜。
        </small>}
        {engine==="script"&&!shot.sourceRange&&<>
          <label>单镜绘制代码<textarea name="code" rows={9} defaultValue={shot.code} readOnly={doc.lockCopy} required spellCheck={false}/></label>
          <small>只运行可信源码。隔离绘制使用 ctx、w、h、t、duration、fps、bpm、beat、progress、images、accents。文字与构图由脚本控制。</small>
        </>}
        <details open={engine==="spatial"||undefined}>
          <summary>场景、材质与景深</summary>
          <div className="mv-pair">
            <label>产品造型<select name="subject" defaultValue={shot.subject}><Options items={SUBJECTS}/></select></label>
            <label>材质<select name="material" defaultValue={shot.material}><option value="metal">金属</option><option value="matte">哑光</option><option value="glass">半透明</option></select></label>
            <label>灯光强度<input type="number" min={20} max={200} name="light" defaultValue={shot.light} required/></label>
            <label>景深光斑<input type="number" min={0} max={100} name="depth" defaultValue={shot.depth} required/></label>
            <label>粒子数<input type="number" min={0} max={160} name="particles" defaultValue={shot.particles} required/></label>
          </div>
          <small>材质与灯光用于立体场景，景深和粒子用于背景。</small>
        </details>
        <details><summary>镜头设计与验收条件</summary>
          {Object.entries(SHOT_FIELDS).filter(([k])=>!["title","caption","camera"].includes(k)).map(([k,label])=>
            <TextField key={k} name={k} label={label} value={shot[k]} wide={k==="picture"}/>)}
          {[["allowBlack","有意黑场"],["allowStill","有意静帧"],["allowSilence","有意静音"]].map(([key,label])=>
            <label className="mv-check" key={key}><input name={key} type="checkbox" defaultChecked={shot[key]}/>{label}</label>)}
        </details>
        <button className="pf-primary">预览本镜</button>
      </fieldset>
    </form>
  </>;
}

function SoundRow({owner,doc,role,stage,change,act,play}){
  const item=doc.tracks[role];
  const title=TRACKS[role];
  const [file,pick]=useState(null);
  function apply(e){
    e.preventDefault();
    const fields=new FormData(e.target);
    const patch={enabled:fields.has("enabled"),gain:Number(fields.get("gain")),
      offsetMs:Math.round(1000*Number(fields.get("offset"))),loop:fields.has("loop")};
    if(file)patch.asset=file.key;
    stage(()=>patchMotion(doc,{track:role,patch,assets:file?.assets}),title);
  }
  return <details className="mv-track"><summary>{title} · {item.locked?"已锁定":item.enabled?item.gain+"%":"关闭"}</summary>
    <div className="pf-row">
      <button onClick={()=>play(role)}>单独试听</button>
      <Toggle label={"锁定"+title} locked={item.locked} onChange={locked=>change({track:role,patch:{locked}})}/>
    </div>
    <form onSubmit={apply}>
      <fieldset disabled={item.locked}>
        <label className="mv-check"><input type="checkbox" key={file?.key||"enabled"} name="enabled" defaultChecked={!!file||item.enabled}/>启用音轨</label>
        <label>音量（%）<input name="gain" type="number" min={0} max={150} defaultValue={item.gain} required/></label>
        <label>开始位置（秒）<input name="offset" type="number" min="0" max="119.999" step=".001" defaultValue={item.offsetMs/1000} required/></label>
        <label className="mv-check"><input type="checkbox" name="loop" defaultChecked={item.loop}/>循环到片尾</label>
        <label className="mv-file">
          <Upload size={15}/>{file?file.assets[file.key].name:item.asset?doc.assets[item.asset]?.name:"选择本机音频"}
          <input aria-label={"替换"+title} type="file" accept="audio/*" onChange={e=>{
            const f=e.target.files[0];e.target.value="";
            if(f)act("核对音频",async()=>{
              if(f.size>30000000)throw new Error("音频文件请控制在 30 MB 以内。");
              await decodeMotionAudio(f);pick(await storeMedia(owner,f,"audio",f.name));
            });
          }}/>
        </label>
        <button>预览音轨调整</button>
      </fieldset>
    </form>
  </details>;
}

export function SoundPanel(props) {
  const {owner,doc,act}=props;
  const [url,set]=useState("");
  const audio=useRef(null);
  useEffect(()=>()=>{if(url)URL.revokeObjectURL(url);},[url]);
  function play(role){
    audio.current?.pause();
    act("准备试听",async signal=>{
      const mix=await mixMotion(owner,doc,{signal,solo:role});
      signal.throwIfAborted();
      set(URL.createObjectURL(wavBlob(mix.buffer)));
    });
  }
  return <>
    <header><h3>分轨混音</h3><small>48 kHz · 立体声</small></header>
    <small>旁白时自动压低背景。上传音乐后可关闭程序配乐，原件保留在本机。只使用有权使用的音频。</small>
    {url&&<audio src={url} ref={audio} controls autoPlay aria-label="独立音轨试听"/>}
    {Object.keys(TRACKS).map(role=><SoundRow key={role} role={role} play={play} {...props}/>)}
  </>;
}
