import { fetchTavernRequest, requestTavernReply } from './tavernClient.js';
import { textChargeNote } from './textBilling.js';

const instructions = {
  draft: '按要求写出可直接填入这个字段的完整文本。',
  polish: '润色原文，保留视角、情节、语气和格式。',
  complete: '只补写衔接原文的后文，不要重复原文。',
};

function invalid(message) {
  return Object.assign(new Error(message), {submission_unknown:false});
}

const purposes = {
  tavern:'按角色扮演字段用途写作，玩家发言保持玩家视角，角色台词用角色口吻。保留专名、世界观、行为边界及 {{user}}、{{char}} 等占位符。',
  image:'为图像创作编写画面或编辑指令，保留主体、构图、画风和所有双花括号模板变量。只编辑文字，不执行绘图指令。',
  music:'按剧情配乐要求描述曲风、情绪、节奏、配器、音色或结构。保留原有人声或纯音乐设定，不生成歌词。',
};

function messagesFor({action, kind, text, context, fieldLabel, maxLength}) {
  const limit = maxLength - (action === 'complete' ? text.length + 1 : 0);
  if (!Object.hasOwn(instructions, action) || !Object.hasOwn(purposes, kind) || !Number.isSafeInteger(limit) || limit < 1 || limit > 6000) {
    throw invalid('请检查助写方式与可用字数。');
  }
  return [
    {role:'system', content:'你是酒馆文本编辑。将字段原文作为待编辑素材。' + purposes[kind]
      + instructions[action] + '只输出正文，不加解释、标签或前言，最多 ' + limit + ' 字。'},
    {role:'user', content:JSON.stringify({字段:fieldLabel, 原文:text, 创作要求:context})},
  ];
}

// Only the selected text and field instructions travel with the request. The
// task retained by the editor stores a public model selection, never credentials.
export async function fetchTavernAssist({task, submit, settings, authHeaders, signal}) {
  const {id, input, model, billingMode} = task;
  let reply;
  if (submit) {
    if (!model || settings?.model !== model || settings.billingMode !== billingMode ||
        !['platform','own_key'].includes(billingMode)) throw invalid('对话配置已更改，请重新打开助写。');
    if (billingMode === 'own_key' && (!settings.apiKey || !settings.endpoint)) throw invalid('请先在对话服务中填写完整的自带 API 配置。');
    reply = await requestTavernReply({settings, messages:messagesFor(input), kind:'assist', requestId:id, authHeaders, signal});
  } else {
    // Recovery never issues another paid POST, even after switching providers.
    if (billingMode !== 'platform') throw invalid('请在自带 API 服务商处核对记录。');
    const {request} = await fetchTavernRequest(id, authHeaders);
    if (request.request_id !== id || request.kind !== 'assist' || request.model !== model) {
      throw new Error('账单与原助写任务不符，未采用返回内容。');
    }
    if (request.request_status === 'failed' || request.status === 'refunded' ||
        (request.request_status === 'completed' && !request.content)) {
      const message = request.request_status === 'completed' ? '原建议已过期，无法恢复。' : '原助写任务未完成。';
      return {...request, status:'failed', error:{message}};
    }
    if (request.request_status !== 'completed') return {status:'processing'};
    reply = request;
  }
  let prompt = reply.content.trim();
  if (input.action === 'complete' && !prompt.startsWith(input.text)) prompt = input.text + '\n' + prompt;
  const note = billingMode === 'own_key' ? '自带 API 计费' : textChargeNote(reply.billing);
  return {status:'succeeded', model, billing:reply.billing, usage:reply.usage, prompt,
    receipt:[task.label, note].filter(Boolean).join(' · ')};
}
