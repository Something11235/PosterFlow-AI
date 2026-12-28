import {creativeTasks,openCreativeProject} from "../lib/creativeProjects.js";
import { lazy, Suspense, useContext, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { CircleCheck, CircleX, ListChecks, X } from "lucide-react";
import { TaskCenterContext, taskNames, useTaskSource } from "../lib/taskCenter";
import "./taskCenter.css";

const TaskDrawer = lazy(() => import("./TaskDrawer"));

function Launcher({ hub, variant }) {
  const { rows, open, unseen, unread } = useSyncExternalStore(hub.subscribe, hub.getSnapshot);
  const failed=rows.filter(row=>row.status==="failed" && unread.includes(row.type+":"+row.id)).length;
  const completed=unread.length-failed;
  const Icon=failed?CircleX:completed?CircleCheck:ListChecks;
  const count = rows.filter(row => row.status === "running").length;
  const attention = rows.some(row => row.status === "unknown");
  const name = variant === "phone" ? "任务" : "任务中心";
  const mark = count ? "running" : attention ? "pending" : unseen ? "new" : undefined;
  const status = [count && `${count} 项进行中`,completed && completed+" 项已完成",failed && failed+" 项失败",attention && "有待确认的任务"].filter(Boolean).join("，");
  const title = status ? "任务中心 · " + status : "任务中心";
  const badge = mark === "running" ? (count > 99 ? "99+" : count) : mark === "new" ? "NEW" : "!";
  return <button type="button" title={title} aria-label={name} aria-description={status || undefined} data-mark={mark} aria-haspopup="dialog" aria-expanded={open}
    className={"pf-task-launch pf-task-" + variant + (open ? " is-active" : "")} onClick={hub.open}>
    <span><Icon size={variant === "phone" ? 22 : 19} color={failed?"#ffa2af":completed?"#61e6bd":undefined} strokeWidth={2} aria-hidden="true" /></span>
    <strong>{name}</strong>
    {mark && <b aria-hidden="true">{badge}</b>}
  </button>;
}

export function TaskButton({ variant = "top" }) {
  const hub = useContext(TaskCenterContext);
  return hub && <Launcher hub={hub} variant={variant} />;
}

function ImageSource({ tasks, onView, onQuery, onRetry }) {
  const rows = useMemo(() => tasks.map(task => {
    const status = task.status === "pending"
      ? (["IMAGE_TASK_PENDING", "IMAGE_SAVE_PENDING"].includes(task.error?.code) ? "running" : "unknown") : task.status;
    return { id:task.id, status, model:task.model, createdAt:task.createdAt, title:task.prompt,
      billing:task.billingMode === "own_key" ? "custom" : "platform",
      canQuery:!task.active && task.status === "pending", canRetry:Boolean(task.prompt),
      error:task.error?.message, refund:task.error?.refunded === true ? "refunded" : undefined,
      hint:status === "failed" ? (task.parameters?.reference_count ? "需重新选择原参考图，核对后再生成。" :
        !task.prompt ? "没有保存原提示词，请回到图像创作手动填写。" : "") : "",
    };
  }), [tasks]);
  useTaskSource("image", rows, (action, row) => {
    const item = tasks.find(task => task.id === row.id);
    if (!item) return "本机已找不到这项任务，请在任务中心底部点击“找回生图任务”并刷新。";
    if (action === "retry" && item.status === "failed") return onRetry(item);
    onView(item);
    if (action === "query" && item.status === "pending") return onQuery(item);
  });
  return null;
}

export default function TaskCenter({ area, navigate, onHistory, onImages, onNotice, owner, authHeaders, ...imageProps }) {
  const hub = useContext(TaskCenterContext);
  const state = useSyncExternalStore(hub.subscribe, hub.getSnapshot);
  const { command, notice } = state;
  useEffect(()=>{
    const jobs=new Map();
    let closed=false;
    function changed({detail}){
      if(detail?.owner!==owner||!["motion","motion-export","agent"].includes(detail.kind))return;
      const source=detail.kind==="agent"?"agent":"motion";
      const token={};jobs.set(source,token);
      creativeTasks(owner,source).then(rows=>{
        if(!closed&&jobs.get(source)===token)hub.sync(source,rows);
      }).catch(()=>{});
    }
    window.addEventListener("posterflow:creative-change",changed);
    return ()=>{closed=true;window.removeEventListener("posterflow:creative-change",changed);};
  },[hub,owner]);
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(hub.dismiss, 6500);
    return () => clearTimeout(timer);
  }, [hub, notice]);
  useEffect(() => {
    if (!command) return;
    if (area !== command.row.source) { hub.cancel(command); return; }
    const timer = setTimeout(() => {
      hub.cancel(command);
      onNotice("原工作区尚未就绪，请稍后打开任务中心再试。");
    }, 20000);
    return () => clearTimeout(timer);
  }, [area, hub, command, onNotice]);
  useEffect(() => {
    if (!command || area !== command.row.source) return;
    const run = hub.take(command);
    if (run) {
      const execute = async () => {
        try {
          const message = await run();
          if (active.current && typeof message === "string" && message) onNotice(message);
        } catch {
          if (active.current) onNotice("暂时无法打开任务，请在原工作区查看进度。");
        }
      };
      void execute();
    }
  }, [area, hub, command, state, onNotice]);

  function act(action, row) {
    if(openCreativeProject(row.source,row.projectId)){hub.close();return;}
    if (hub.request(action, row)) navigate(row.source);
    else { hub.close(); onNotice("任务状态已更新，请重新查看。"); }
  }
  const success = notice?.row.status === "completed";
  return <>
    <ImageSource {...imageProps}/>
    {state.open && <Suspense fallback={<button type="button" className="pf-task-toast" onClick={hub.close}>正在打开任务中心，点击取消</button>}>
      <TaskDrawer hub={hub} owner={owner} authHeaders={authHeaders} state={state} act={act} onHistory={onHistory} onImages={onImages}/>
    </Suspense>}
    {notice && <div className="pf-task-toast" role="status">
      <button type="button" onClick={hub.open}>
        <ListChecks size={18} aria-hidden="true"/>
        {notice.count > 1 ? `${notice.count} 项任务有新结果` : taskNames[notice.row.type] + (success ? "任务已完成" : "任务未完成")}
        <span>查看任务</span>
      </button>
      <button type="button" aria-label="关闭本次通知" onClick={hub.dismiss}><X size={16}/></button>
    </div>}
  </>;
}
