import { combineSignals } from "./abortSignals.js";
export const validVoiceKey = value => /^[!-~]{1,4096}$/.test(value.trim()) && !value.includes(',');

// Only the account token and this explicit, temporary key can reach the
// fixed voice proxy. Never inherit a music endpoint, API key or billing mode.
export async function voiceCloneRequest(action, { authHeaders, apiKey, body, signal }) {
  if (!['register', 'status', 'synthesize'].includes(action)) throw new Error('不支持此音色操作。');
  const key = apiKey.trim();
  if (!validVoiceKey(key)) throw new Error('请检查豆包语音 API Key。');
  const headers = new Headers({'X-Voice-Api-Key':key});
  const auth = new Headers(authHeaders).get('Authorization');
  if (auth) headers.set('Authorization', auth);
  const upload = body instanceof FormData;
  if (!upload) headers.set('Content-Type','application/json');
  const deadline = AbortSignal.timeout(action === 'synthesize' ? 600000 : 120000);
  let response;
  try {
    response = await fetch('/api/seed-audio/clone/'+action, {
      method:'POST', headers, body:upload ? body : JSON.stringify(body), redirect:'error',
      credentials:'same-origin', cache:'no-store', signal:combineSignals(signal, deadline),
    });
    if (response.ok && action==='synthesize' && response.headers.get('Content-Type')?.startsWith('audio/mpeg')) {
      const result=await response.blob();
      if (result.size) return result;
    }
  } catch {
    throw new Error('未能确认请求结果，请先在火山控制台核对记录，避免重复提交。');
  }
  const data = await response.json().catch(()=>null);
  if (!response.ok || data?.error || !data?.speaker_id || action==='synthesize') {
    throw new Error(typeof data?.error==='string' ? data.error : '未能确认音色状态，请先核对火山控制台记录。');
  }
  return { id:data.speaker_id, ready:data.ready === true, failed:data.failed === true,
    demo:typeof data.demo_audio==='string' && data.demo_audio.startsWith('https://') ? data.demo_audio : '' };
}
