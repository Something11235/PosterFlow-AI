import {useEffect,useRef,useState} from "react";
import {ArrowRight,ImagePlus,Monitor,Smartphone,Square,X} from "lucide-react";
import {CINEMATIC_PRESET} from "../../lib/cinematicPreset.js";
import {chatImageTypes,isChatImage,pastedChatImages} from "../../lib/chatImages.js";
import {picture} from "../../lib/codeVideo/project.js";
import {durationSeconds} from "../../lib/productionInstructions.js";
import {DEMO_BRIEF,planMotion} from "../../lib/motion/plan.js";
import {motionRenderer} from "../../lib/motion/render.js";
import {evenCuts,manualTiming,requestedShots,sourceCuts} from "../../lib/motion/sequence.js";
import {MAX_SHOTS} from "../../lib/motion/document.js";
import {ManualShot,ShotCounter,SourceShot} from "./ShotSetup.jsx";
import "./motionStart.css";

const shapes=[["16:9","横屏",Monitor],["9:16","竖屏",Smartphone],["1:1","方形",Square]];

// Show a real frame of the example without creating or saving a project.
function ShotExample({owner,open,busy}){
  const [doc]=useState(()=>planMotion({prompt:DEMO_BRIEF}));
  const [i,select]=useState(0),[failed,fail]=useState(false);
  const canvas=useRef(null);
  const shot=doc.shots[doc.order[i]];
  useEffect(()=>{
    const abort=new AbortController(),{signal}=abort;
    const player=motionRenderer(owner,doc,252,{signal});
    const clip=player.tl.clips[i];
    player.frame(Math.round(clip.start+shot.frames*.52),{isolated:true}).then(view=>{
      if(signal.aborted)return;
      const surface=canvas.current;
      surface.width=player.width;surface.height=player.height;
      surface.getContext("2d").drawImage(view.canvas,0,0);
      fail(false);
    }).catch(()=>{if(!signal.aborted)fail(true);}).finally(player.destroy);
    return ()=>{abort.abort();player.destroy();};
  },[doc,owner,shot,i]);
  return <section className="mv-example" aria-label="六镜示例">
    <div className="mv-example-top"><h3>耳机宣传片</h3><span>同一支样片 · 30 秒 · 6 镜</span></div>
    <div className="mv-example-frame">
      <canvas ref={canvas} width="448" height="252" role="img" aria-label={"第 "+(i+1)+" 镜 · "+shot.title}/>
      {failed&&<span>当前设备无法预览这一镜</span>}
    </div>
    <div role="group" aria-label="切换示例镜头" className="mv-example-cuts">
      {doc.order.map((key,n)=><button type="button" key={key} aria-label={"示例镜头 "+(n+1)} title={doc.shots[key].title}
        aria-pressed={n===i} onClick={()=>select(n)}>第 {n+1} 镜</button>)}
    </div>
    <div className="mv-example-end">
      <span aria-live="polite">{i*5}–{i*5+5} 秒 · {shot.title}</span>
      <button type="button" disabled={busy} onClick={()=>open(i)}>打开六镜样例<ArrowRight size={14}/></button>
    </div>
  </section>;
}

function setup({manual,original,project,count,seconds,fps,shots,markers}){
  if(!Number.isInteger(count)||count<1||count>MAX_SHOTS)return {error:"请填写 1 到 "+MAX_SHOTS+" 之间的整数。"};
  if(!Number.isFinite(seconds)||seconds<5||seconds>120)return {error:"请把时长设在 5 到 120 秒之间。"};
  const base=evenCuts(count,seconds,fps);
  try{
    if(original){
      const frames=base.slice(1,-1).map((f,i)=>markers[i]==null?f:Math.round(Number(markers[i])*fps));
      return {cuts:sourceCuts(count,project.duration,fps,frames),frames};
    }
    if(manual){
      const timing=manualTiming(count,seconds,fps,shots);
      return {...timing,error:timing.total>=5&&timing.total<=120?"":"各镜合计时长须在 5 到 120 秒之间。"};
    }
    return {};
  }catch(e){return {error:e.message,cuts:base};}
}

export default function MotionStart({owner,project,busy,onCreate,onSample,mode,setMode}){
  const prompt=project?.prompt?.replace(CINEMATIC_PRESET.text,"").trim()||"";
  const hasSource=Boolean(project?.source?.trim());
  const [text,write]=useState(prompt),[images,update]=useState(project?.images||[]);
  const [title,name]=useState(""),[shots,edit]=useState(()=>Array.from({length:MAX_SHOTS},(_,i)=>({image:project?.images?.[i]})));
  const [ratio,shape]=useState(""),[duration,setDuration]=useState(null);
  const [amount,setCount]=useState(null),[selected,select]=useState(0);
  const [markers,mark]=useState({});
  const [error,report]=useState(""),[reading,wait]=useState(false);
  const files=useRef(null),input=useRef(null),inFlight=useRef(false);
  const original=mode==="original",manual=mode==="manual";
  const blocked=busy||reading;
  const value=amount??requestedShots(text);
  const count=Number(value),validCount=Number.isInteger(count)&&count>=1&&count<=MAX_SHOTS;
  const size=validCount?count:1,index=Math.min(selected,size-1);
  const aspect=original?project.ratio:ratio||(/竖屏|竖版|9:16/.test(text)?"9:16":/方形|方版|1:1/.test(text)?"1:1":"16:9");
  const seconds=original?project.duration:duration?Number(duration):durationSeconds(text);
  const fps=original?project.fps:/30\s*(?:帧|fps)/i.test(text)?30:60;
  const timing=setup({manual,original,project,count,seconds,fps,shots,markers});
  const modes=[...(hasSource?[["original","保留原画面"]]:[]),["topic","按主题新建"],["manual","逐镜自定义"]];
  function changeAmount(next){
    if(Object.keys(markers).length&&!window.confirm("改变镜头数量会重新均分原片，继续吗？"))return;
    mark({});setCount(next);report("");
  }
  function editShot(patch){
    edit(prev=>prev.map((item,i)=>i===index?{...item,...patch}:item));
    report("");
  }
  async function add(items,single=false){
    if(!items.length||blocked||inFlight.current)return;
    report("");inFlight.current=true;wait(true);
    try{
      if(!single&&images.length+items.length>4)throw new Error("最多选择 4 张图片。请先移除一张，或减少本次选择。");
      if(!items.every(isChatImage))throw new Error("请选择支持的图片格式。");
      const pictures=[];
      for(const item of items)pictures.push({...await picture(item),name:item.name});
      if(single)editShot({image:pictures[0]});
      else update(prev=>[...prev,...pictures]);
    }catch(e){report(e.message||"图片无法读取，请换一张。");}
    finally{wait(false);inFlight.current=false;}
  }
  function create(event){
    event.preventDefault();
    if(blocked||inFlight.current||timing.error)return;
    if(mode==="topic"&&!text.trim()&&!images.length&&!project?.scripts?.length){
      input.current?.focus();report("先写一个主题，或添加一张图片。");return;
    }
    if(manual&&shots.slice(count).some(shot=>Object.values(shot).some(Boolean))&&
      !window.confirm("还有镜头在所选数量之外。只使用前 "+count+" 镜创建工程吗？"))return;
    const draft=original?project:{...project,images,prompt:manual?title.trim():text.trim()};
    onCreate(draft,{ratio:aspect,seconds,fps,shotCount:count,retainSource:original,
      ...(manual&&{customShots:shots.slice(0,count)}),...(original&&{markers:timing.frames})});
  }
  const selector=<ShotCounter value={value} onChange={changeAmount} busy={blocked}/>;
  return <div className={"mv-start mv-mode-"+mode}>
    <form onSubmit={create} className="mv-create" onDragOver={e=>e.preventDefault()} onDrop={e=>{
      e.preventDefault();if(mode==="topic")void add(Array.from(e.dataTransfer.files));
    }}>
      <div className="mv-modes" role="group" aria-label="分镜创建方式">
        {modes.map(([key,label])=><button key={key} type="button" disabled={blocked} aria-pressed={mode===key}
          onClick={()=>{setMode(key);report("");}}>{label}</button>)}
      </div>
      <h2>{original?"剪辑当前视频":manual?"自己安排每一镜":"想拍点什么？"}</h2>
      <p>{original?"按时间均分，可手动改切点。另存副本，原视频保持不变。":
        manual?"先定数量，再逐镜写标题、配图和字幕。":"输入主题或添加图片，先在本机生成可编辑的分镜草稿。"}</p>
      {original?<div className="mv-idea mv-original-info">
        <span>当前代码视频</span>
        <strong>{seconds} 秒 · {aspect} · {fps} fps</strong>
      </div>:manual?<label className="mv-idea"><span>片名</span>
        <input type="text" placeholder="我的分镜" value={title} maxLength={60} onChange={e=>name(e.target.value)} disabled={blocked}/>
      </label>:<>
        <label className="mv-idea"><span>视频主题或产品名</span>
          <textarea ref={input} rows={2} value={text} disabled={blocked} placeholder="例如，给山岚冷萃咖啡拍一条夏日短片"
            onChange={e=>{write(e.target.value);report("");}}
            onPaste={e=>{const items=pastedChatImages(e.clipboardData);if(items.length){e.preventDefault();void add(items);}}}/>
        </label>
        <div className="mv-pictures">
          <input hidden type="file" multiple accept={chatImageTypes} ref={files} aria-label="分镜图片" disabled={blocked}
            onChange={e=>{const items=Array.from(e.target.files);e.target.value="";void add(items);}}/>
          {images.map((image,n)=><button key={n} type="button" disabled={blocked} aria-label={"移除分镜图片 "+(n+1)}
            onClick={()=>{report("");update(images.filter((_,i)=>i!==n));}}><img alt="" src={image.jpeg}/><X size={13}/></button>)}
          {images.length<4&&<button type="button" disabled={blocked} onClick={()=>files.current?.click()}>
            <ImagePlus size={16}/>{reading?"读取中…":"添加图片"} {images.length>0&&images.length+"/4"}</button>}
        </div>
      </>}
      <div className="mv-start-options">
        {selector}
        {!original&&<div className="mv-sizing">
          <div role="group" aria-label="成片画幅">
            {shapes.map(([key,label,Icon])=><button key={key} type="button" aria-pressed={aspect===key} title={key} disabled={blocked}
              onClick={()=>shape(key)}><Icon size={15}/>{label}</button>)}
          </div>
          <label>{manual?"初始时长":""}<input type="number" aria-label="成片秒数" value={duration??seconds} min="5" max="120" step="any" disabled={blocked}
            onFocus={e=>e.target.select()} onChange={e=>setDuration(e.target.value)}
            onBlur={e=>{if(!e.target.value)setDuration(null);}}/>秒</label>
        </div>}
      </div>
      {manual&&timing.total!=null&&<small>每镜默认均分，可单独改时长。当前合计 {Number(timing.total.toFixed(3))} 秒。</small>}
      <div className="mv-commit">
        {(error||timing.error)&&<p role="alert">{error||timing.error}</p>}
        <button type="submit" className="pf-primary" disabled={blocked||!!timing.error}>
          {original?"另存为":"创建"} {validCount?count:"–"} 个镜头<ArrowRight size={16}/></button>
      </div>
    </form>
    {original?timing.cuts&&<SourceShot project={project} count={size} index={index} select={select} busy={blocked} cuts={timing.cuts}
      markers={markers} move={v=>mark(prev=>({...prev,[index]:v}))} reset={()=>mark({})}/>:
      manual?<ManualShot index={index} select={select} count={size} fps={fps} average={timing.defaults?.[index]??0} busy={blocked}
        shot={shots[index]} edit={editShot} upload={file=>add([file],true)}/>:
      <ShotExample owner={owner} busy={blocked} open={onSample}/>}
  </div>;
}
