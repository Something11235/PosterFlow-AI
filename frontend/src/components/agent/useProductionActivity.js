import {useSyncExternalStore} from "react";
import {observePictures,pictureProgress,productionOutcome,stopGeneration} from "../../lib/agent/pictureActivity.js";

const empty=()=>"";
export function useProductionActivity(agent,owner,turns){
  function running(){
    if(!agent)return "";
    return turns.findLast(t=>t.agentCard?.taskId&&pictureProgress(owner,t.agentCard.taskId))?.agentCard.taskId||"";
  }
  const id=useSyncExternalStore(observePictures,running,empty);
  const preparing=!!agent?.preparing;
  const current=preparing?turns.at(-1):id?turns.findLast(t=>t.agentCard?.taskId===id):null;
  const latest=agent&&turns.at(-1)?.agentCard;
  const stopped=latest?.taskId&&productionOutcome(owner,latest.taskId)==="held";
  function stop(){
    if(preparing)agent.cancelPreparation();
    else if(id)stopGeneration(owner,id);
  }
  return {id,current,active:preparing||!!id,stopped,stop};
}
