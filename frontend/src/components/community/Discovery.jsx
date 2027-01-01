import {useEffect,useState} from "react";
import {CommunityVeil,HidePreview} from "./CommunityVeil";
import {communityRequest} from "../../lib/community.js";
import "../production.css";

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
    if(!open||!access.canModerate)return;
    const abort=new AbortController();
    communityRequest("discover?feed=groups&post="+post.id,headers,{signal:abort.signal}).then(setData).catch(e=>{if(!abort.signal.aborted)setError(e.message);});
    return ()=>abort.abort();
  },[open,revision,headers,post.id,access.canModerate]);
  if(!post.is_mine&&!access.canModerate)return null;
  return <details className="pf-tools" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>作品管理</summary>
    <div className="pf-row">
        {access.canModerate&&data&&<button disabled={busy} onClick={()=>act("feature",{post:post.id,active:!data.profile.featured})}>{data.profile.featured?"移出精选":"设为精选"}</button>}
        {post.is_mine&&<button disabled={busy} onClick={()=>{
          if(window.confirm("转为私密后将撤下公开副本和互动，保留文字与工程资料。图片和音视频原件请先自行保存。继续吗？"))
            void act("private",{post:post.id},onRemoved);
        }}>转为私密</button>}
    </div>
    {(error||message)&&<p role="alert">{error||message}</p>}
  </details>;
}

function PrivateWork({post:p}){
  const [shown,show]=useState(false);
  return <details onToggle={event=>{if(!event.currentTarget.open)show(false);}}>
    <summary>{p.adult&&"R18 · "}{p.title}</summary>
    {p.adult&&!shown?<CommunityVeil post={p} onShow={()=>show(true)}/>:<>
      {p.adult&&<HidePreview onHide={()=>show(false)}/>}
      <p>{p.description}</p>
      <pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{typeof p.content==="string"?p.content:p.content?JSON.stringify(p.content,null,2):p.prompt}</pre>
    </>}
  </details>;
}

export default function Discovery({view,data,headers,access,choose,onLogin,select,refresh}) {
  const {act,busy,message}=useCuration(headers,refresh);
  const profile=data.profile;
  return <section className="pf-tools cq-discover">
    {view.feed==="rank"&&<p>近 {view.days} 天 · 每位用户对同一作品的点赞、收藏、评论各计 1 分。重复互动、作者本人、已隐藏或撤回的内容不计。按分数并列，同分按发布时间排序。</p>}
    {profile&&<div className="pf-row">
      <strong>{profile.name} 的主页</strong><span>{profile.followers} 位关注者</span>
      {!profile.mine&&<button className="pf-primary" disabled={busy} onClick={()=>access.viewer?act("follow",{post:view.post,active:!profile.following}):onLogin()}>{profile.following?"取消关注":"关注作者"}</button>}
      <button onClick={()=>choose(null)}>回到发现</button>
    </div>}
    {view.feed==="notices"&&<>
      <h3>最近互动</h3>
      {data.notices?.length?data.notices.map((n,i)=><div key={i} className="pf-row"><small>{new Date(n.at).toLocaleString("zh-CN")}</small>
        {n.actor}{{follow:"关注了你",like:"赞了你的作品",comment:"评论了你的作品"}[n.event]}
        {n.post&&<button onClick={()=>select(n.post)}>{n.title}</button>}</div>):<small>还没有新的互动。</small>}
    </>}
    {view.feed==="private"&&<>
      <small>仅自己可见。公开副本已撤下，媒体原件请在「我的作品」中查看。</small>
      {data.posts.map(p=><PrivateWork key={p.id} post={p}/>)}
    </>}
    {message&&<p role="alert">{message}</p>}
  </section>;
}
