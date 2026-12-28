import {useEffect,useState} from "react";
import {communityRequest} from "../../lib/community.js";
import "../production.css";

const about=g=>g.kind==="theme"?" · "+(Date.parse(g.deadline)>Date.now() ? new Date(g.deadline).toLocaleString("zh-CN")+" 截止":"已截止"):"";

function useCuration(headers,refresh){
  const [message,setMessage]=useState(""),[busy,setBusy]=useState(false);
  async function act(action,fields,success) {
    if(busy)return;
    setBusy(true);setMessage("");
    try{
      await communityRequest("curation",headers,{method:"PUT",body:{action,...fields}});
      success?.();refresh?.();
    }catch(e){setMessage(e.message);}
    finally{setBusy(false);}
  }
  return {act,busy,message};
}

export function WorkCuration({post,headers,access,onRemoved,onUpdated}){
  const [open,setOpen]=useState(false), [data,setData]=useState(null), [error,setError]=useState("");
  const [revision,update]=useState(0);
  const {act,busy,message}=useCuration(headers,()=>{update(n=>n+1);onUpdated();});
  useEffect(()=>{
    if(!open)return;
    const abort=new AbortController();
    communityRequest("discover?feed=groups&post="+post.id,headers,{signal:abort.signal}).then(setData).catch(e=>{if(!abort.signal.aborted)setError(e.message);});
    return ()=>abort.abort();
  },[open,revision,headers,post.id]);
  if(!post.is_mine&&!access.canModerate)return null;
  return <details className="pf-tools" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>合集与活动{access.canModerate?" · 设为精选":""}</summary>
    {data&&<>
      <div className="pf-row">
        {access.canModerate&&<button disabled={busy} onClick={()=>act("feature",{post:post.id,active:!data.profile.featured})}>{data.profile.featured?"移出精选":"设为精选"}</button>}
        {post.is_mine&&<button disabled={busy} onClick={()=>{
          if(window.confirm("转为私密后将撤下公开副本和互动，保留文字与工程资料。图片和音视频原件请先自行保存。继续吗？"))
            void act("private",{post:post.id},onRemoved);
        }}>转为私密</button>}
      </div>
      {data.groups.filter(g=>g.kind==="theme"||g.mine).map(g=><div key={g.id} className="pf-row">
        <span>{g.title}{about(g)}</span>
        <button type="button" disabled={busy||(!g.joined&&g.deadline&&Date.parse(g.deadline)<=Date.now())}
          onClick={()=>act("membership",{post:post.id,group:g.id,active:!g.joined})}>{g.joined?"移出":g.kind==="theme"?"参加活动":"加入合集"}</button>
      </div>)}
      <small>在广场的「活动与合集」新建合集。加入后会公开显示。</small>
    </>}
    {(error||message)&&<p role="alert">{error||message}</p>}
  </details>;
}

export default function Discovery({view,data,headers,access,choose,onLogin,select,refresh}) {
  const [title,setTitle]=useState(""),[deadline,setDeadline]=useState("");
  const {act,busy,message}=useCuration(headers,refresh);
  const profile=data.profile;
  function create(kind) {
    const end=Date.parse(deadline);
    if(kind==="theme"&&!Number.isFinite(end))return;
    void act(kind,{title,...kind==="theme"&&{deadline:new Date(end).toISOString()}},()=>{setTitle("");setDeadline("");});
  }
  return <section className="pf-tools cq-discover">
    {view.feed==="rank"&&<p>近 {view.days} 天 · 每位用户对同一作品的点赞、收藏、评论各计 1 分。重复互动、作者本人、已隐藏或撤回的内容不计。按分数并列，同分按发布时间排序。</p>}
    {view.feed==="group"&&<div className="pf-row">
      <button onClick={()=>choose({feed:"groups"})}>返回活动与合集</button>
      <strong>{view.label}</strong>
    </div>}
    {profile&&<div className="pf-row">
      <strong>{profile.name} 的主页</strong><span>{profile.followers} 位关注者</span>
      {!profile.mine&&<button className="pf-primary" disabled={busy} onClick={()=>access.viewer?act("follow",{post:view.post,active:!profile.following}):onLogin()}>{profile.following?"取消关注":"关注作者"}</button>}
      <button onClick={()=>choose(null)}>回到发现</button>
    </div>}
    {view.feed==="groups"&&<>
      {access.viewer?<div className="pf-row">
        <input value={title} onChange={e=>setTitle(e.target.value)} maxLength={60} aria-label="合集或活动名称" placeholder={access.canModerate?"活动或合集名称":"新合集名称"}/>
        <button disabled={busy||!title.trim()} onClick={()=>create("collection")}>创建合集</button>
        {access.canModerate&&<>
          <label>截止 <input type="datetime-local" aria-label="活动截止" value={deadline} onChange={e=>setDeadline(e.target.value)}/></label>
          <button disabled={busy||!title.trim()||!deadline} onClick={()=>create("theme")}>发布主题活动</button>
        </>}
      </div>:<button onClick={onLogin}>登录后创建合集</button>}
      <small>活动向所有人开放。打开自己的作品详情即可参加活动或加入合集。其他创作者的合集可在作者主页查看。</small>
    </>}
    {data.groups?.filter(g=>view.feed==="groups"||g.kind==="collection").map(g=><div key={g.id} className="pf-row">
      <button disabled={busy} onClick={()=>choose({feed:"group",group:g.id,label:g.title+about(g)})}>{g.kind==="theme"?"活动":"合集"} · {g.title}（{g.total}）</button>
      <small>{about(g)}</small>
      {(g.kind==="theme"?access.canModerate:Boolean(g.mine))&&<button disabled={busy} onClick={()=>{
        if(window.confirm("移除「"+g.title+"」？作品会保留在广场。"))void act("ungroup",{group:g.id});
      }}>移除{g.kind==="theme"?"活动":"合集"}</button>}
    </div>)}
    {view.feed==="notices"&&<>
      <h3>最近互动</h3>
      {data.notices?.length?data.notices.map((n,i)=><div key={i} className="pf-row"><small>{new Date(n.at).toLocaleString("zh-CN")}</small>
        {n.actor}{{follow:"关注了你",like:"赞了你的作品",comment:"评论了你的作品"}[n.event]}
        {n.post&&<button onClick={()=>select(n.post)}>{n.title}</button>}</div>):<small>还没有新的互动。</small>}
    </>}
    {view.feed==="private"&&<>
      <small>仅自己可见。公开副本已撤下，媒体原件请在「我的作品」中查看。</small>
      {data.posts.map(p=><details key={p.id}><summary>{p.title}</summary><p>{p.description}</p>
        <pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{typeof p.content==="string"?p.content:p.content?JSON.stringify(p.content,null,2):p.prompt}</pre></details>)}
    </>}
    {message&&<p role="alert">{message}</p>}
  </section>;
}
