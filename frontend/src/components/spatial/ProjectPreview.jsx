import React, {lazy, Suspense, useRef} from 'react';
import SceneView from './SceneView';
import {checkProject} from '../../lib/spatial/projects';
import './studio.css';

const FreeView=lazy(()=>import('./FreeView'));
const GameView=lazy(()=>import('./GameView'));

export default function ProjectPreview({post}) {
  const api=useRef(null);
  try {checkProject(post.kind,post.content);} catch {
    return <p role="alert" className="community-error">这件作品暂时无法预览，请更新页面后重试。</p>;
  }
  if(post.content.mode==='html'||post.content.mode==='three')return <Suspense fallback={<div role="status">正在加载预览…</div>}>
    <FreeView publicView kind={post.kind} api={api} title={post.title} data={post.content} cover={post.media_url}/>
  </Suspense>;
  if(post.kind==='game')return <Suspense fallback={<div role="status">正在加载游戏…</div>}>
    <GameView publicView api={api} data={post.content}/>
  </Suspense>;
  return <SceneView publicView api={api} data={post.content} cover={post.media_url}/>;
}
