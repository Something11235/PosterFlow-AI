import {isQuestion,canCreateImage} from "./dialogueIntent.js";
import {workRequest} from "./workIntent.js";

const stop=/^(?:先|请|好了|好|暂时|那就|我们|这次|算了[，, ]*)*(?:算了|停|等下|等等|停下|停一下|先等等|等一下|取消|停止|暂停|不要了|不用了|不画了|不做了|不生成了|不用做了|到此为止|别(?:再)?(?:画|做|生成|继续)了?)(?:吧|一下|任务|本次|生成|制作|后续|这张|这次|这单|了|[。！! ])*$/;
export function guideRequest(text,turn){
  const card=turn?.agentCard;
  const goal=card?.goal||turn?.text;
  const ask=text.trim();
  if(stop.test(ask))return {cancel:true};
  if(!goal||!ask||isQuestion(ask)||/不(?:要|用|想)(?:继续|生成|做|画)|只(?:想|要|是)?(?:讨论|文字|问|写)|先聊/.test(ask))return {discuss:true};
  const independent=workRequest({text:ask});
  // Commands such as "instead, write a song" replace the original tool. A
  // revision stays with it. User instructions never rewrite a submitted order.
  if(independent||canCreateImage(ask))return {text:ask};
  if(/^(?:好|收到|谢谢|知道了|行|可以|对|嗯)[！。! ]*$/.test(ask))return {discuss:true};
  return {text:goal+"\n最新调整（有冲突时以这条为准）"+ask};
}
