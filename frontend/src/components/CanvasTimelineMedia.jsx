import { useEffect, useRef, useState } from "react";

export default function CanvasTimelineMedia({scope, assetId, startMs=0, endMs, audio=false}) {
  const canvas = useRef(null);
  const [missing,setMissing] = useState(false);
  const {owner,projectId} = scope;
  useEffect(()=>{
    if (!assetId || endMs<=startMs) return;
    const controller = new AbortController();
    const target = canvas.current;
    const request = {owner,projectId,assetId,startMs,endMs,audio};
    target.getContext("2d").clearRect(0,0,target.width,target.height);
    import("../lib/canvasTimelineMedia.js")
      .then(({drawLocalMedia})=>drawLocalMedia(target, request, controller.signal))
      .catch(()=>false)
      .then(ok=>{if (!controller.signal.aborted) setMissing(!ok);});
    return ()=>controller.abort();
  },[owner,projectId,assetId,startMs,endMs,audio]);
  return <>
    <canvas aria-hidden="true" ref={canvas} width={audio?1800:256} height={audio?64:144}/>
    {missing && audio && <small>波形不可用</small>}
  </>;
}
