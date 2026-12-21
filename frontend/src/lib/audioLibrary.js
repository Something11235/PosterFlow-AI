import {getAudioModel} from './audioModels.js';
import {mediaRow} from './mediaCenter.js';
import {loadSeedAudioConnection,seedAudioAccess,seedAudioApi} from './seedAudio.js';

export async function recentAudio(owner,authHeaders,signal) {
  const connection=loadSeedAudioConnection(owner);
  if(!seedAudioAccess(connection,owner!=='guest').ready) return [];
  const {jobs=[]}=await seedAudioApi('/tasks',{...connection,authHeaders,signal});
  return jobs.filter(job=>job.request_id && (!job.billing_mode || job.billing_mode===connection.mode))
    .map(job=>mediaRow('audio',job,{mode:connection.mode}));
}

export function audioWorks(tasks) {
  return tasks.filter(item=>item.status==='completed').map(item=>({
    id:item.id, type:'audio', title:item.title,
    model:getAudioModel(item.model)?.name || item.model, billing:item.billing, createdAt:item.createdAt
  }));
}
