import {chatRequest} from '../aiChat.js';
import {continuationId, MAX_AUTO_CONTINUATIONS} from '../autoContinuation.js';
import {checkpointOf, prepareStudioRequest} from './generation.js';
import {totalCharge} from './records.js';

export const maxSegments=1+MAX_AUTO_CONTINUATIONS;
const interrupted=new Set(['AI_CHAT_TIMEOUT','AI_CHAT_RESPONSE_INTERRUPTED','AI_CHAT_OUTPUT_LIMIT']);
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));

// Only a terminal receipt for a growing, recoverable source can authorize a
// follow-up. A stream checkpoint on its own says nothing about settlement.
export function continuationStatus(draft,result,start) {
  if (result.status!=='failed' || !interrupted.has(result.error_code) ||
      result.balance_exhausted || result.billing?.balance_capped ||
      !['refunded','settled'].includes(result.billing?.status) ||
      (result.request_id && result.request_id!==draft.pending)) return '';
  const source=checkpointOf(draft);
  if (!source || (result.checkpoint_source && !source.startsWith(result.checkpoint_source))) return '';
  if (!source.startsWith(start) || !source.slice(start.length).trim()) return 'noProgress';
  return draft.segments?.number>=maxSegments?'limit':'next';
}

async function readSegment(options,rid,body,checkpoint) {
  const {headers,receiving,active,delay=wait,run}=options;
  const request=run?run.request.bind(run,chatRequest):chatRequest;
  try {
    return await request(headers,rid,body,receiving,undefined,checkpoint,options.onStudioDelta);
  } catch (error) {
    if (error.rejected && (body || error.code==='AI_CHAT_NOT_FOUND')) {
      return {status:'failed',message:error.message,error_code:error.code};
    }
    if (!body) return null;
  }
  // A dropped POST may still be running. Only poll its saved id. A failed
  // lookup, including a transient 404, is never permission to resend it.
  for (const ms of [1000,3000,6000]) {
    if (!active()) break;
    await delay(ms);
    if (!active()) break;
    const result=await request(headers,rid,null).catch(()=>null);
    if (result && result.status!=='processing') return result;
  }
  return null;
}

export async function generateSegments(options) {
  const {book,active,stopped,receiving,hasAttachments,delay=wait}=options;
  let draft=book.draft;
  const query=!!draft.pending;
  let body=null;
  let sources;
  if (!query) {
    const rid=crypto.randomUUID();
    const request=await prepareStudioRequest(options,draft,rid);
    if (request.pause) return {pause:request.pause};
    if (!active() || (options.run && stopped())) return {pause:'stopped'};
    body=request.body;
    try { draft=await book.prepareGeneration(rid,hasAttachments,draft,options.run?.round>1); }
    catch { return {pause:'start'}; }
    if (!draft)return {pause:'stale'};
  }
  while (active()) {
    const rid=draft.pending;
    const start=checkpointOf(draft);
    options.onSegmentStart?.(start);
    async function checkpoint(source) {
      draft=await book.recordCheckpoint(draft,rid,source);
      if (active() && checkpointOf(draft)) receiving();
    }
    if(options.run && body)options.onRequest?.(rid);
    const result=await readSegment(options,rid,body,checkpoint);
    if(options.run && body)options.onRequest?.(null);
    if(options.run)options.progress?.({spent:options.run.spent});
    if (!result || (result.request_id && result.request_id!==rid) ||
        (result.status==='failed' && result.billing?.status==='held')) return {draft,pause:'unknown'};
    if (!sources && Array.isArray(result.sources) && result.sources.length) sources=result.sources;
    if (result.status==='succeeded') return {draft,result,sources};
    await checkpoint(result.checkpoint_source);
    // A restored tab or task-center action may only query, never start a paid
    // request. Attachments stay in this call's memory and are reused verbatim.
    if (query || !active()) return {draft,result};
    const pause=continuationStatus(draft,result,start);
    if (pause!=='next') return {draft,result,pause};
    if (stopped() || options.run?.reason) return {draft,result,pause:'stopped'};
    try {
      const nextId=await continuationId(rid);
      const request=await prepareStudioRequest({...options,search:undefined},draft,nextId);
      if (request.pause) return {draft,result,pause:request.pause};
      body=request.body;
      await delay(800);
      if (!active() || stopped()) return {draft,result,pause:'stopped'};
      const segments={number:(draft.segments?.number || 1)+1,
        charged:totalCharge(draft,result.billing.charged_credits)};
      const next=await book.continueGeneration(draft,nextId,segments);
      if (!next) return {draft,pause:'stale'};
      if (!active() || stopped()) {
        await book.continueGeneration(next,rid,draft.segments);
        return {draft,result,pause:'stopped'};
      }
      draft=next;
    } catch {
      return {draft,result,pause:'storage'};
    }
  }
  return {draft};
}
