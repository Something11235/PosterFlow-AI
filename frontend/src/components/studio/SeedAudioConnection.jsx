import RememberService from '../RememberService';
import { useEffect, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { loadPreviousSeedAudioConnection, saveSeedAudioConnection, seedAudioServiceConfiguration } from '../../lib/seedAudio.js';

const empty={key:'',endpoint:'',queryTemplate:'',authType:'bearer',legacy:false};
export default function SeedAudioConnection({connection,onChange,identity,config,expanded,onExpandedChange}) {
  const [draft,setDraft]=useState(connection),[error,setError]=useState(''),[localOpen,setLocalOpen]=useState(false);
  const open=expanded??localOpen;
  const previous=loadPreviousSeedAudioConnection(identity);
  useEffect(()=>{
    setDraft({key:connection.key,endpoint:connection.endpoint,queryTemplate:connection.queryTemplate,authType:connection.authType,remember:connection.remember});
    setError('');
  },[identity,connection.mode,connection.key,connection.endpoint,connection.queryTemplate,connection.authType,connection.legacy,connection.remember]);
  const dirty=['key','endpoint','queryTemplate','authType'].some(field=>(draft[field]||'')!==(connection[field]||''));
  function edit(field,value) {
    setDraft(current=>({...current,[field]:value}));setError('');
  }
  function save(next,options) {
    onChange?.(saveSeedAudioConnection(identity,next,options));setError('');
  }
  function apply() {
    try { save({...seedAudioServiceConfiguration({...draft,mode:'own_key',legacy:connection.legacy&&!dirty}), remember:draft.remember, model:connection.model}); }
    catch(err){setError(err.message);}
  }
  return <details open={open} className="seed-disclosure seed-connection">
    <summary onClick={event=>{event.preventDefault();(onExpandedChange??setLocalOpen)(!open);}}><KeyRound size={16}/>音频服务设置<span>{connection.mode==='platform'?'平台积分':'自定义服务'}</span></summary>
    <div className="seed-fields"><label>音频计费方式<select value={connection.mode} onChange={event=>save({...connection,mode:event.target.value})}>
      <option value="platform">平台积分</option><option value="own_key">自定义服务</option></select></label>
    {connection.mode==='own_key'?<>
      <label>音频生成接口地址<input type="url" spellCheck={false} autoComplete="off" value={draft.endpoint||''} placeholder="完整 HTTPS 接口地址"
        onChange={event=>edit('endpoint',event.target.value)}/></label>
      <label>音频 API Key<input type="password" autoComplete="off" spellCheck={false} value={draft.key||''} onChange={event=>edit('key',event.target.value)}/></label>
      <label>任务查询地址（可选）<input spellCheck={false} autoComplete="off" value={draft.queryTemplate||''} placeholder="用 {task_id} 表示任务编号"
        onChange={event=>edit('queryTemplate',event.target.value)}/><small>留空按生成地址推导，填写时须使用同一域名。</small></label>
      <label>鉴权方式<select value={draft.authType||'bearer'} onChange={event=>edit('authType',event.target.value)}>
        <option value="bearer">Bearer Token</option><option value="x-api-key">x-api-key</option></select></label>
      <RememberService guest={identity==='guest'} checked={Boolean(draft.remember)} onChange={remember=>edit('remember',remember)} />
      <div className="seed-inline"><button type="button" className="studio-secondary" onClick={apply}>应用音频服务配置</button>
        {(connection.key||connection.unreadable||previous)&&<button type="button" className="studio-secondary" onClick={()=>save({...empty,mode:'own_key'},{forgetPrevious:true})}>清除配置</button>}
        {!connection.legacy&&previous&&<button type="button" className="studio-secondary" onClick={()=>save(previous)}>恢复旧版连接</button>}</div>
      {error?<small role="alert" className="seed-error">{error}</small>:<small role="status">{dirty||Boolean(draft.remember)!==Boolean(connection.remember)?'修改后请应用完整配置。':connection.legacy?'已沿用旧版连接，可继续查询原有任务。':connection.key&&connection.endpoint?'当前音频服务配置已应用。':'请填写兼容当前音频模型的生成地址和 API Key。'}</small>}
      <small>费用由所选服务结算。</small>
    </>:<small>{config?.platform_configured===false?'平台音频服务尚未配置。':'提交前显示预留积分，完成后按实际时长结算。'}</small>}</div></details>;
}
