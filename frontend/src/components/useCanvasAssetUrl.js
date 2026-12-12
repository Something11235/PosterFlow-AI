import { useEffect, useState } from "react";
import { getCanvasAsset } from "../lib/creationCanvasProject.js";

export default function useCanvasAssetUrl(owner, projectId, assetId) {
  const [view,setView]=useState(null);
  useEffect(()=>{
    if (!assetId) return;
    let active=true, url="";
    getCanvasAsset(owner,projectId,assetId).then(blob=>{
      if (active && blob) {
        url=URL.createObjectURL(blob);
        setView({assetId,url});
      }
    }).catch(()=>{});
    return ()=>{active=false;if(url)URL.revokeObjectURL(url);};
  },[owner,projectId,assetId]);
  return assetId && view?.assetId === assetId ? view.url : "";
}
