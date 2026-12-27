import {CREDIT_SCALE,creditUnits,displayCredits,userCredits} from '../credits.js';
import {checkpointOf, clearCheckpoint, studioModel} from './generation.js';
import {TEXT_MODEL_NAMES} from '../textModels.js';

// Sum settled receipts in integer units before rounding for presentation.
export function totalCharge(draft,charged) {
  const cost=displayCredits(charged,null);
  const previous=draft.segments?.charged;
  if (previous==null) return cost;
  return displayCredits((creditUnits(previous)+creditUnits(cost ?? '0'))/CREDIT_SCALE,null);
}

// Keep generation metadata with its project, without copying the prompt or source.
export function settledGeneration(draft, request, status, refund, errorCode, charged) {
  const previous = (draft.tasks || []).filter(item=>item.id!==request);
  const checkpoint=status==='failed' && checkpointOf(draft);
  const cost=totalCharge(draft,charged);
  return {pending:null, pendingSince:null, ...(checkpoint ? {checkpoint,segments:null} : clearCheckpoint), tasks:[
    {id:request, status, model:studioModel(draft), createdAt:draft.pendingSince || draft.updated,
      ...(draft.segments?.number>1?{segments:draft.segments.number}:{}),
      refund:cost===null || cost==='0'?refund:undefined, charged:cost,
      ...(errorCode==='AI_CHAT_RESULT_INVALID'?{invalid:true}:{}),
      timedOut:errorCode==='AI_CHAT_TIMEOUT',exhausted:errorCode==='AI_CHAT_BALANCE_EXHAUSTED'}, ...previous.slice(0,49)
  ]};
}

export function chargeNotice(task,admin=false) {
  if (task?.charged==null) return '';
  const label=task.segments?task.segments+' 段合计':'本次';
  return task.charged==='0'?label+'未扣积分。':label+'已结算 '+userCredits(task.charged,admin)+' 积分。';
}

function hasContent(project) {
  if (project.mode === 'three') return !!project.code?.trim();
  if (project.mode === 'html') return !!project.html?.trim();
  return !!project.objects?.length || !!project.map?.some(row=>/[^.]/.test(row));
}

function personal(row) {
  return row?.project && typeof row.id==='string' && !row.id.startsWith('demo:');
}

export function projectWorks(kind, rows) {
  return rows.filter(row=>personal(row) && (hasContent(row.project) || row.prompt?.trim() || row.pending || row.gameEdit))
    .map(row=>({
      type:kind, id:row.id, title:row.title, updatedAt:row.updated, prompt:row.prompt,
      format:row.project.mode==='three'?'Three.js 场景':row.project.mode==='html'?(kind==='3d'?'HTML 场景':row.project.files?'多文件游戏':'HTML 游戏'):
        kind==='3d'?'可编辑场景':'可编辑关卡',
      pending:!!row.pending
    }));
}

export function projectTasks(rows, runningId, recovery) {
  return rows.filter(personal).flatMap(row=>{
    const info={projectId:row.id, title:row.title};
    const generation={...info, billing:'platform'};
    const tasks=(row.tasks || []).map((task,index)=>{
      const {id,status,createdAt,refund,timedOut,exhausted}=task;
      const resume=index===0 && !row.pending && checkpointOf(row);
      const message=exhausted?'积分不足，生成已停止。':timedOut?'本次生成超时，未保存新版本。':task.invalid?'回复未通过工程校验。':'';
      return {...generation,id,status,createdAt,refund,model:TEXT_MODEL_NAMES[studioModel(task)],
        error:status==='failed'?message+chargeNotice(task) || undefined:undefined,
        hint:resume?'打开项目可从阶段草稿继续生成，续写单独计费。':status==='completed'?'打开项目的当前版本。'+chargeNotice(task):undefined
      };
    });
    if (row.pending) {
      const active=runningId instanceof Set ? runningId.has(row.pending) : runningId===row.pending;
      const state=recovery?.get(row.pending);
      const hint={processing:'原任务正在生成，完成后自动保存。',checking:'正在自动查询原任务…',
        retrying:'暂时无法确认进度，正在自动重试。',manual:'自动查询未成功，请手动查询原任务。'}[state];
      tasks.push({...generation,model:TEXT_MODEL_NAMES[studioModel(row)],id:row.pending,status:active || state==='processing'?'running':'unknown',
        createdAt:row.pendingSince || row.updated, canQuery:!active && (!state || state==='manual'),
        hint:active?(row.segments?.number>1?'正在自动续写第 '+row.segments.number+' 段…':'正在生成作品…'):hint || '查询原任务可恢复结果，不会重新生成。'});
    }
    // Older projects have no provider receipt. Never infer model or billing.
    if (!tasks.length && hasContent(row.project)) {
      tasks.push({...info,id:'project:'+row.id,status:'completed',createdAt:row.updated,
        hint:'本机项目 · 未记录生成任务详情'});
    }
    return tasks;
  });
}

export async function loadPersonalProjects(owner,kind) {
  const {fetchProjects,checkProject}=await import('./projects.js');
  const rows=await fetchProjects(owner,kind);
  return rows.filter(row=>{
    try {checkProject(kind,row.project,true);return true;} catch {return false;}
  });
}
