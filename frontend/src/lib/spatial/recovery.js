import {chatRequest} from '../aiChat.js';
import {settledGeneration} from './records.js';

// A detached request has already been submitted. Recovery is GET-only, even
// if lookup fails or the receipt mentions an unfinished continuation.
export function watchStudioRequest(draft,{headers,book,status,refresh,env=globalThis}) {
  const rid=draft.pending;
  const delays=[5000,8000,12000,15000];
  let timer,attempt=0,errors=0,live=true,reading=false;
  function stop() {
    live=false;
    env.clearTimeout(timer);
    env.document.removeEventListener('visibilitychange',wake);
    env.removeEventListener('online',wake);
  }
  function schedule(delay) {
    env.clearTimeout(timer);
    if(live)timer=env.setTimeout(poll,delay);
  }
  function wake(){
    if(!reading && !env.document.hidden && env.navigator.onLine!==false)schedule(250);
  }
  async function poll() {
    if(!live || reading || env.document.hidden || env.navigator.onLine===false)return;
    reading=true;
    try {
      const result=await chatRequest(headers(),rid,null);
      if(!live)return;
      if(!result || (result.request_id && result.request_id!==rid))throw new Error('invalid receipt');
      if(result.status==='processing'){
        status('processing');
        errors=0;
        schedule(delays[Math.min(attempt++,delays.length-1)]);
        return;
      }
      let saved;
      if(result.status==='succeeded' && result.reply) {
        saved=await book.finishGeneration(JSON.parse(result.reply),rid,draft,result.billing?.charged_credits);
      } else if((result.status==='failed' && result.billing?.status!=='held') || result.status==='succeeded') {
        const current=await book.recordCheckpoint(draft,rid,result.checkpoint_source);
        if(!live)return;
        const refund=result.billing?.status==='refunded'?'refunded':undefined;
        saved=await book.failGeneration(current,settledGeneration(current,rid,'failed',refund,
          result.error_code,result.billing?.charged_credits));
      } else throw new Error('unconfirmed receipt');
      if(!live)return;
      if(!saved)await book.syncDetached(draft);
      stop();
      refresh();
    } catch {
      if(!live)return;
      if(++errors>=4){
        status('manual');
        stop();
      } else {
        status('retrying');
        schedule(delays[errors-1]);
      }
    } finally {reading=false;}
  }
  env.document.addEventListener('visibilitychange',wake);
  env.addEventListener('online',wake);
  wake();
  return stop;
}
