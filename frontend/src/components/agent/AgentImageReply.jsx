import {useEffect,useEffectEvent,useLayoutEffect,useRef,useState,useSyncExternalStore} from "react";
import {observePictures,pictureProgress} from "../../lib/agent/pictureActivity.js";
import {Settings2,ImageIcon,ImagePlus,ArrowUpRight,Download,Expand,X,Check} from "lucide-react";
import {createPortal} from "react-dom";
import {unitLabel} from "../../lib/agent/catalog.js";
import {productionModelLabel} from "../../lib/agent/modelIntent.js";
import {readOutput} from "../../lib/agent/store.js";
import "./agentImageReply.css";

export function OrderChoices({choice,disabled,select,switchModel}){
  if(!choice?.values?.length)return null;
  return <div className="pa-response-choices" role="group" aria-label="选择后继续">
    {choice.values.map(item=>{
      const id=item.value||item;
      return <button key={id} type="button" disabled={disabled} onClick={()=>select(id,item.label||id)}>
        {item.label||id}
      </button>;
    })}
    {switchModel&&!["image","reference"].includes(choice.kind)&&<button type="button" disabled={disabled} onClick={switchModel}>换个模型</button>}
  </div>;
}
function Viewer({item,close}){
  const ref=useRef(null);
  useEffect(()=>{const dialog=ref.current;dialog.showModal();return ()=>dialog.close();},[]);
  return createPortal(<dialog className="pa-art-view" ref={ref} aria-label="查看生成的图片"
    onClick={e=>{if(e.target===e.currentTarget)close();}} onCancel={e=>{e.preventDefault();close();}}>
    <img alt="生成图片原图" src={item.url}/>
    <div><a href={item.url} download={item.name}><Download size={16}/>下载原图</a>
      <button type="button" aria-label="关闭预览" onClick={close}><X size={20}/></button></div>
  </dialog>,document.body);
}

function Artwork({owner,taskId,label,notice,connection,refresh,open,edit,disabled}){
  const progress=useSyncExternalStore(observePictures,()=>pictureProgress(owner,taskId),()=>"");
  const busy=!!progress;
  const checked=useRef(busy);
  const [problem,showProblem]=useState("");
  async function recover(rid){
    checked.current=true;
    showProblem("");
    try{
      const {lookupPicture}=await import("../../lib/agent/pictureDelivery.js");
      await lookupPicture(connection,taskId,rid);
      void refresh?.();
    }catch(e){showProblem(e.message||"请稍后再查询原任务。");}
  }
  const resume=useEffectEvent(rid=>void recover(rid));
  const [result,set]=useState(null),[view,show]=useState(null);
  useEffect(()=>{
    if(busy){checked.current=true;return;}
    let live=true;
    const urls=[];
    async function load(){
      const {currentPicture}=await import("../../lib/agent/pictureDelivery.js");
      const row=await currentPicture(owner,taskId);
      if(!row)throw new Error("本机没有这条任务的图片。请在原设备的「我的任务」里查看。");
      if(!live)return;
      if(!checked.current&&row.recoverable&&row.status==="running")resume(row.rid);
      const files=[];
      for(const out of row.outputs){
        const blob=await readOutput(owner,out,true);
        if(!live)return;
        if(!/^image\/(?:png|jpeg|webp|gif|avif)$/i.test(blob.type))throw new Error("请从原任务查看这个图片格式。");
        const url=URL.createObjectURL(blob);
        urls.push(url);files.push({url,name:out.name,blob});
      }
      if(live)set({...row,files});
    }
    load().catch(e=>{if(live)set({error:e.message});});
    return ()=>{live=false;urls.forEach(url=>URL.revokeObjectURL(url));};
  },[busy,owner,taskId]);
  const outputs=result?.files;
  return <section className="pa-art-result" aria-label="对话生图">
    {busy||!result?<div className="pa-art-wait" role="status">
      <ImageIcon size={20}/><span>{busy?progress||"正在生成图片…":"正在读取原图…"}</span>
    </div>:outputs?.length?<div className="pa-art-files">
      {outputs.map((item,index)=><figure key={item.url}>
        <button type="button" aria-label={"放大第 "+(index+1)+" 张图片"} onClick={()=>show(item)}>
          <img src={item.url} loading="lazy" alt={"生成的图片 "+(index+1)}/><Expand size={17}/>
        </button>
        <button type="button" className="pa-art-edit" disabled={disabled} aria-label={"用第 "+(index+1)+" 张做参考图"}
          title="把这张图加入制作附件，再说说你想怎么改" onClick={()=>edit(new File([item.blob],item.name,{type:item.blob.type}))}>
          <ImagePlus size={16}/>继续修改</button>
        <a download={item.name} href={item.url} aria-label={"下载第 "+(index+1)+" 张原图"}><Download size={16}/>下载原图</a>
      </figure>)}
    </div>:<div className="pa-art-wait"><p role="status">{problem||notice||(result.recoverable?"已停止等待。原单可能已受理，仍可能扣费，请查询原图。":result.cancelled&&!result.submitted?"已停止，未提交给生图服务。":result.error)||"图片还未保存，可以查看原任务。"}</p>
        {result.recoverable&&<button type="button" disabled={disabled} onClick={()=>recover(result.rid)}>查询原图</button>}
      </div>}
    <footer><span>{result?.model?productionModelLabel(result.model):label}
      {!!outputs?.length&&" · 已结算 "+unitLabel(result.spent)+" 积分"}</span>
      <button type="button" disabled={disabled||busy} onClick={()=>open(taskId)}>查看原任务<ArrowUpRight size={14}/></button></footer>
    {view&&<Viewer item={view} close={()=>show(null)}/>}
  </section>;
}

export function TunePicture({fields,onChange,disabled,title="调整生图设置"}){
  const [expanded,toggle]=useState(false);
  const settings=useRef(null);
  // Opening the current offer is an explicit request to reveal its controls.
  // Scroll this log once, without moving focus or locking future reading.
  useLayoutEffect(()=>{
    if(!expanded)return;
    const log=settings.current?.closest(".chat-log");
    if(log)log.scrollTop=log.scrollHeight;
  },[expanded]);
  return <>
    <button type="button" className="pa-art-tune" aria-expanded={expanded} disabled={disabled}
      onClick={()=>toggle(!expanded)}><Settings2 size={15}/>调整</button>
    {expanded&&<fieldset ref={settings} className="pa-art-options" aria-label={title} disabled={disabled}>
      {fields.map(field=><label key={field.kind}>{field.title}
        <select aria-label={field.title} value={field.current||""} onChange={e=>onChange(field,e.target.value)}>
          {!field.current&&<option value="" disabled>由提示词决定</option>}
          {field.values.map(v=><option key={v.value??v} value={v.value??v}>{v.label??v}</option>)}
        </select>
      </label>)}
    </fieldset>}
  </>;
}

export default function AgentImageReply({owner,turn,latest,disabled,connection,refresh,choose,confirm,open,edit,resolve,live,tuning,tune}){
  const card=turn.agentCard;
  if(card.taskId)return <Artwork owner={owner} taskId={card.taskId} label={card.label} notice={card.notice}
    disabled={disabled} connection={connection} refresh={refresh} open={open} edit={edit}/>;
  if(!latest)return null;
  if(!live&&card.goal)return <button type="button" className="pa-use-answer" disabled={disabled} onClick={()=>choose(card.goal)}>恢复生图要求</button>;
  if(card.choice)return <>{card.question&&<p role="status" className="pa-art-error">{card.question}</p>}<OrderChoices choice={card.choice} disabled={disabled} switchModel={()=>resolve("换个模型")} select={(value,label)=>live?resolve(label):choose(label)}/></>;
  if(card.question)return <p className="pa-art-error" role="status">{card.question}</p>;
  if(!card.offer)return null;
  const {label,ratio,resolution,count,units,goal,quantity,previous}=card.offer;
  return <section className="pa-art-offer" aria-label="确认生图">
    {card.notice&&<small role="status">{card.notice}</small>}
    <div><ImageIcon size={18}/><span>{[label,ratio,resolution,quantity+" 张",previous&&count===1?"沿用上图":count?count+" 张参考图":"",unitLabel(units)+" 积分"].filter(Boolean).join(" · ")}</span></div>
    {live&&!!tuning?.length&&<TunePicture fields={tuning} onChange={tune} disabled={disabled}/>}
    {live?<button type="button" disabled={disabled} onClick={confirm}><Check size={16}/>确认生成</button>:
      <button type="button" disabled={disabled} onClick={()=>choose(goal)}>恢复要求</button>}
  </section>;
}
