import {Clapperboard,Sparkles} from "lucide-react";
import {creativeTasks,projectSources} from "../lib/creativeProjects.js";
import { recentAudio } from "../lib/audioLibrary";
import { loadPersonalProjects, projectTasks } from "../lib/spatial/records";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowUpRight, AudioLines, Box, Gamepad2, Bell, BellOff, ChevronRight, CircleAlert, CircleCheck, CircleHelp, Clock3,
  History, Image, ListChecks, Music2, Presentation, Video, Workflow, X } from "lucide-react";
import "./taskDrawer.css";
import { taskNames } from "../lib/taskCenter";

const icons = { motion:Clapperboard, agent:Sparkles, image:Image, music:Music2, video:Video, audio:AudioLines, "3d":Box, game:Gamepad2, ppt:Presentation, canvas:Workflow };
const filters = { all:"全部", running:"进行中", unknown:"待确认", failed:"失败", completed:"已完成" };
const statusIcons = { running:Clock3, unknown:CircleHelp, failed:CircleAlert, completed:CircleCheck };
const billing = { platform:"平台积分", custom:"自带 Key", free:"本地免费" };
const clock = new Intl.DateTimeFormat("zh-CN", { month:"2-digit", day:"2-digit", hour:"2-digit", minute:"2-digit", hour12:false });

function Entry({ item, act }) {
  const Icon = icons[item.type];
  const Status = statusIcons[item.status];
  const origin = item.source === "canvas" || item.fromCanvas;
  const kind = (origin && item.type !== "canvas" ? "画布 · " : "") + taskNames[item.type];
  const label = item.title || (item.model || kind + "任务") + " · " + item.id.slice(-6);
  const textTask = ["ppt", "canvas", "3d", "game", "agent"].includes(item.type);
  const payment = item.billing === "platform" && item.status === "failed" && (!textTask || item.refund)
    ? (item.refund === "refunded" ? (item.type === "ppt" ? "失败步骤预留已退回" : "预留积分已退回") : item.refund === "pending" ? "退款处理中" : "退款状态未确认")
    : billing[item.billing];
  const canAct = item.canRetry || item.canQuery;
  return <li className="tc-entry" data-status={item.status}>
    <div className="tc-kind"><Icon size={16}/>{kind}<time dateTime={new Date(item.createdAt).toISOString()}>{clock.format(item.createdAt)}</time>
      <span><Status size={14}/>{filters[item.status]}</span>
    </div>
    <h3 title={label}>{label}</h3>
    {item.error && ["failed","unknown"].includes(item.status) && <p>{item.refund === "refunded" ? item.error.replace(/，预留积分已退回。$/, "。").replace(/ 预留积分已退回$/, "") : item.error}</p>}
    {item.hint && item.hint !== item.error && <p>{item.hint}</p>}
    <footer>
      <div><span>{payment}</span>{item.title && item.model && <small title={item.model}>{item.model}</small>}</div>
      {item.agentProject&&item.source!=="agent"&&<button type="button" onClick={()=>act("open",{...item,source:"agent",projectId:item.agentProject})}>总任务</button>}
      {canAct && <button type="button" onClick={() => act("open",item)}>查看</button>}
      <button type="button" className="tc-action" onClick={() => act(item.canQuery ? "query" : item.canRetry ? "retry" : "open", item)}>
        {item.canQuery ? "查询原任务" : item.canRetry ? "恢复重试" : item.status === "completed" ? "查看作品" : "打开任务"}
        <ChevronRight size={14}/>
      </button>
    </footer>
  </li>;
}

export default function TaskDrawer({ hub, owner, authHeaders, state, act, onHistory, onImages }) {
  const modal = useRef(null);
  const [filter,setFilter] = useState("all");
  const [kind,setKind] = useState("all");
  const { rows, enabled } = state;
  const [loading, setLoading] = useState(true);
  const [missing, setMissing] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const sources = ["3d", "game", "audio",...projectSources];
    Promise.allSettled(sources.map(source => hub.hydrate(source, async () => {
      const result = projectSources.includes(source)? await creativeTasks(owner,source,authHeaders) : source === "audio" ? await recentAudio(owner, authHeaders, signal)
        : projectTasks(await loadPersonalProjects(owner, source));
      return signal.aborted ? null : result;
    }))).then(results => {
      if (signal.aborted) return;
      setMissing(sources.filter((_,i) => results[i].status === "rejected").map(id => taskNames[id]).join("、"));
      setLoading(false);
    });
    return () => controller.abort();
  }, [hub, owner, authHeaders]);
  const tasks = kind === "all" ? rows : rows.filter(row => kind === "canvas" ? row.source === "canvas" || row.fromCanvas : kind==="agent" ? row.source==="agent"||row.agentProject : row.type === kind);
  const match = key => key === "all" ? tasks : tasks.filter(row => row.status === key);
  const list = match(filter);
  const toggleLabel = enabled ? "关闭任务通知" : "开启任务通知";

  useLayoutEffect(() => {
    const node = modal.current;
    const trigger = document.activeElement;
    node.showModal();
    return () => {
      node.close();
      if (trigger?.isConnected) trigger.focus({preventScroll:true});
    };
  }, []);
  return <dialog ref={modal} className="tc-drawer" aria-labelledby="tc-title"
    onKeyDown={event => event.stopPropagation()}
    onCancel={event => { event.preventDefault(); hub.close(); }}
    onClick={event => { if (event.target === modal.current) hub.close(); }}>
    <section>
      <header>
        <div className="tc-heading">
          <ListChecks size={22}/><h2 id="tc-title">任务中心</h2>
          <button type="button" title={toggleLabel} aria-label={toggleLabel} aria-pressed={enabled} onClick={hub.toggle}>
            {enabled ? <Bell size={16}/> : <BellOff size={16}/>}{enabled ? "站内通知" : "通知已关"}
          </button>
          <button type="button" aria-label="关闭任务中心" onClick={hub.close}><X size={19}/></button>
        </div>
        <div className="tc-scopes">
          <span aria-live="polite">{tasks.length} 项近期任务</span>
          <select aria-label="任务类型" value={kind} onChange={e => { setKind(e.target.value); setFilter("all"); }}>
            <option value="all">全部类型</option>
            {Object.entries(taskNames).map(([id,name]) => <option value={id} key={id}>{name}</option>)}
          </select>
        </div>
        <div role="group" aria-label="任务状态" className="tc-filters">
          {Object.entries(filters).map(([id,name]) => <button type="button" aria-pressed={filter===id} key={id} onClick={() => setFilter(id)}>
            {name}{id !== "all" && <span>{match(id).length}</span>}
          </button>)}
        </div>
      </header>
      {list.length ? <ul className="tc-feed" key={filter+kind}>
        {list.map(item => <Entry key={item.type+":"+item.id} item={item} act={act}/>)}
      </ul> : <div className="tc-empty"><ListChecks size={32}/>
        <strong>{loading ? "正在读取任务…" : !rows.length ? "还没有任务" : "暂无符合条件的任务"}</strong>
        <p>{loading ? "" : !rows.length ? "创作后可在这里跟进进度。打开原工作区可读取已有记录。" : "试试其他状态或任务类型。"}</p>
      </div>}
      <footer className="tc-bottom">
        <p role="status">{missing ? missing + "记录暂时无法读取，请重新打开重试。" : loading ? "正在读取近期任务…" : "3D 和游戏任务自动更新，作品保存在当前浏览器。"}</p>
        <div>
          <button type="button" onClick={() => { hub.close(); onHistory(); }}><History size={15}/>我的作品<ArrowUpRight size={14}/></button>
          <button type="button" onClick={() => { hub.close(); onImages(); }}><Image size={15}/>找回生图任务<ArrowUpRight size={14}/></button>
        </div>
      </footer>
    </section>
  </dialog>;
}
