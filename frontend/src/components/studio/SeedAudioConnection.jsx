import { useState } from 'react';
import { createPortal } from 'react-dom';
import { DEFAULT_AUDIO_MODEL, SEED_TTS_MODEL, getAudioModel } from '../../lib/audioModels.js';
import RememberService from '../RememberService';
import { ServiceButton, ServiceDialog, ServiceKey, ServiceModes, ServiceSummary } from '../ServiceSettings';
import { loadPreviousSeedAudioConnection, saveSeedAudioConnection, seedAudioAccess, seedAudioServiceConfiguration } from '../../lib/seedAudio.js';

export default function SeedAudioConnection({connection, session, disabled, ...props}) {
  const [open, setOpen] = useState(false);
  const custom = connection.mode === 'own_key';
  const speech = connection.model === SEED_TTS_MODEL;
  const available = speech ? props.config?.tts_configured : props.config?.platform_configured;
  return <>
    <ServiceButton kind="音频" custom={custom} disabled={disabled} onClick={()=>setOpen(true)}
      configured={seedAudioAccess(connection,session).ready && (custom ? !speech : available !== false)}/>
    {open && createPortal(<AudioSettings connection={connection} {...props} onClose={()=>setOpen(false)}/>,document.body)}
  </>;
}

function AudioSettings({connection,onChange,identity,config,canvas,onClose}) {
  const [draft,setDraft]=useState(connection),[error,setError]=useState('');
  const [confirmClear,setConfirmClear]=useState(false);
  const previous=loadPreviousSeedAudioConnection(identity);
  const dirty=['key','endpoint','queryTemplate','authType'].some(field=>(draft[field]||'')!==(connection[field]||''));
  const platform=draft.mode==='platform';
  const speech=connection.model===SEED_TTS_MODEL;
  const canUseKey=!speech||!canvas;
  function edit(field,value) {
    setConfirmClear(false);
    setDraft(current=>({...current,[field]:value}));setError('');
  }
  function save(next,options) {
    try {
      onChange(saveSeedAudioConnection(identity,next,options));
      onClose();
    } catch(err) { setError(err.message); }
  }
  function apply() {
    if (platform) { save({...connection,mode:'platform'}); return; }
    if (!canUseKey) return;
    try {
      const valid=seedAudioServiceConfiguration({...draft,legacy:draft.legacy&&!dirty});
      save({...valid,remember:draft.remember,model:DEFAULT_AUDIO_MODEL});
    } catch(err){setError(err.message);}
  }
  return <ServiceDialog kind="音频" onClose={onClose} footer={<>
    {error && <p className="w-full text-error" role="alert">{error}</p>}
    {!platform && (connection.key||connection.unreadable||previous) && <button type="button" className="pf-service-secondary mr-auto"
      onClick={()=>confirmClear ? save({mode:connection.mode},{forgetPrevious:true}) : setConfirmClear(true)}>{confirmClear?'确认清除配置':'清除配置'}</button>}
    <button type="button" className="pf-service-primary" disabled={!platform&&!canUseKey} onClick={apply}>{platform?'使用平台积分':'保存并使用'}</button>
  </>}>
    <ServiceModes value={draft.mode} onChange={mode=>edit('mode',mode)}/>
    {platform ? <ServiceSummary model={getAudioModel(connection.model||DEFAULT_AUDIO_MODEL)?.name} title={speech?'平台积分语音合成':'平台积分音频生成'}>
      <p className="pf-service-note">{speech?'按提交文本的计费字符数结算。':config?.platform_configured===false?'平台音频服务尚未配置。':'提交前显示预留积分，完成后按实际时长结算。'}</p>
    </ServiceSummary> : canUseKey ? <div className="pf-service-fields">
      {speech && <p className="pf-service-login">此处的 Key 用于音频生成。需要复刻声音，请回到语音合成，点击「自定义音色」。</p>}
      <ServiceKey label="音频 API Key" value={draft.key} onChange={key=>edit('key',key)}/>
      <label>音频生成接口地址<input type="url" spellCheck={false} autoComplete="off" value={draft.endpoint||''} placeholder="完整 HTTPS 接口地址"
        onChange={event=>edit('endpoint',event.target.value)}/></label>
      <label>任务查询地址（可选）<input type="text" spellCheck={false} autoComplete="off" value={draft.queryTemplate||''} placeholder="用 {task_id} 表示任务编号"
        onChange={event=>edit('queryTemplate',event.target.value)}/><small className="pf-service-note">留空按生成地址推导，填写时须使用同一域名。</small></label>
      <label>鉴权方式<select value={draft.authType||'bearer'} onChange={event=>edit('authType',event.target.value)}>
        <option value="bearer">Bearer Token</option><option value="x-api-key">x-api-key</option></select></label>
      <RememberService guest={identity==='guest'} checked={Boolean(draft.remember)} onChange={remember=>edit('remember',remember)} />
      {!connection.legacy&&previous&&<button type="button" className="pf-service-secondary" onClick={()=>save(previous)}>恢复旧版连接</button>}
      <small className="pf-service-note">{connection.legacy&&!dirty?'已沿用旧版连接，可继续查询原有任务。':'请使用兼容 Seed Audio 1.5 的生成接口。'}</small>
    </div> : <p className="pf-service-login">系统音色合成使用平台积分。复刻声音可在「自定义音色」中填写豆包语音 Key。</p>}
  </ServiceDialog>;
}
