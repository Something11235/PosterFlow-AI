import {openCreativeProject} from "../../lib/creativeProjects.js";
import FeatureGuide from "../FeatureGuide.jsx";
import {useContext, useEffect, useState, useSyncExternalStore} from "react";
import {ArrowUpRight,AudioLines,Box,Clapperboard,Eye,EyeOff,Gamepad2,History,Image as ImageIcon,Layers,MessageCircle,MessagesSquare,Music2,Presentation,Sparkles,Video,Workflow} from "lucide-react";
import {TaskCenterContext,taskNames} from "../../lib/taskCenter.js";
import {recentRows,recentState,saveRecent} from "../../lib/recentCreations.js";
import "./recentCreations.css";

const icons={motion:Clapperboard,agent:Sparkles,canvas:Workflow,ppt:Presentation,"3d":Box,game:Gamepad2,
  image:ImageIcon,video:Video,music:Music2,audio:AudioLines,chat:MessageCircle,tavern:MessagesSquare,community:Layers,materials:Layers};
function LastOpened({time}) {
  if (!time) return "本机工程";
  const date=new Date(time);
  const label=date.toLocaleDateString("zh-CN",{month:"numeric",day:"numeric",...(date.getFullYear()!==new Date().getFullYear()?{year:"numeric"}:{})});
  const clock=date.toLocaleTimeString("zh-CN",{hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
  return <time dateTime={date.toISOString()} title={"上次打开 "+date.toLocaleString("zh-CN")}>
    {date.toDateString()===new Date().toDateString()?"今天":label} {clock}
  </time>;
}
function ProjectMark({type}) {
  const Icon=icons[type]||Layers;
  return <span className="pf-project-mark" aria-hidden="true">
    {type==="canvas"?<svg viewBox="0 0 60 56" fill="none" stroke="currentColor" strokeWidth="1.55">
      <path d="M13 17H21Q27 17 27 23V34Q27 40 34 40H47M27 29Q27 17 37 17H45"/>
      <rect x="6" y="10" width="16" height="14" rx="3" fill="#74b9ff"/>
      <rect x="36" y="10" width="16" height="14" rx="3" fill="#184a8a"/>
      <rect x="36" y="33" width="16" height="14" rx="3" fill="#7edcea"/>
    </svg>:<Icon size={26} strokeWidth={1.5}/>}
  </span>;
}
const labels={...taskNames,chat:"AI 对话",community:"作品广场",tavern:"AI 酒馆",materials:"创作素材",agent:"Agent"};
const states={running:"正在处理",unknown:"待确认",failed:"待处理"};
const noop=()=>()=>{}, empty=()=>null;
export default function RecentCreations({owner,navigate}){
  const center=useContext(TaskCenterContext);
  const tasks=useSyncExternalStore(center?.subscribe||noop,center?.getSnapshot||empty);
  const [state,setState]=useState(()=>recentState(owner));
  const [items,setItems]=useState([]);
  useEffect(()=>{
    let live=true;
    const reload=()=>setState(recentState(owner));
    recentRows(owner,state).then(list=>{if(live)setItems(list);}).catch(()=>{if(live)setItems([]);});
    window.addEventListener("focus",reload);window.addEventListener("storage",reload);
    return ()=>{live=false;window.removeEventListener("focus",reload);window.removeEventListener("storage",reload);};
  },[state,owner]);
  function toggle(){
    const value={...state,hidden:!state.hidden};
    saveRecent(owner,value);setState(value);
  }
  if(state.hidden)return <button className="pf-recent-restore" onClick={toggle}><Eye size={15}/>显示最近创作</button>;
  const frequent=Object.keys(state.visits).filter(k=>Object.hasOwn(labels,k)&&state.visits[k]>1&&k!=="agent"&&k!=="canvas")
    .sort((a,b)=>state.visits[b]-state.visits[a]).slice(0,3);
  if(!center||(!items.length&&!frequent.length))return null;
  return <section className="pf-recent" aria-label="最近创作">
    <header>
      <h2><History aria-hidden="true" size={18}/>最近创作</h2>
      <FeatureGuide name="recent" title="最近创作" compact/>
      {frequent.length>0&&<nav aria-label="常用工作区"><span>常用</span>
        {frequent.map(k=>{
          const Icon=icons[k];
          return <button type="button" key={k} aria-label={"打开"+labels[k]} onClick={()=>navigate(k)}><Icon size={14}/>{labels[k]}</button>;
        })}
      </nav>}
      <button type="button" data-recent-hide="" onClick={toggle} aria-label="隐藏最近创作" title="隐藏，并暂停记录本账号的最近创作">
        <EyeOff size={15}/>隐藏<span>最近创作</span>
      </button>
    </header>
    {items.length>0&&<div className="pf-projects" data-count={items.length}>{items.map(item=>{
      const id=item.draft.id;
      const active=tasks?.rows.find(row=>row.source===item.type&&row.projectId===id&&states[row.status]);
      return <button type="button" key={item.id} className="pf-continue" data-kind={item.type} title={item.title} onClick={async()=>{
        const [available]=await recentRows(owner,{entries:[item.draft]});
        if(!available){setItems(list=>list.filter(i=>i.id!==item.id));return;}
        if(openCreativeProject(item.type,id))return;
        center.openProject(item.type,id);navigate(item.type);
      }}>
        <ProjectMark type={item.type}/>
        <span className="pf-continue-details">
          <b>{item.title}</b>
          <small>{labels[item.type]}<i/>{active?<span className="pf-continue-status">{states[active.status]}</span>:<LastOpened time={item.time}/>}</small>
        </span>
        <ArrowUpRight size={17} aria-hidden="true"/>
      </button>;
    })}</div>}
  </section>;
}
