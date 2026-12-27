import { useEffect, useRef, useState } from 'react';
import { AudioLines, Copy, Download, RefreshCw, Upload } from 'lucide-react';
import { prepareCloneSample } from '../../lib/cloneSample.js';
import { validVoiceKey, voiceCloneRequest } from '../../lib/seedVoiceClone.js';
import './seed-clone.css';

const busyLabel = {register:'正在准备并上传录音…',status:'正在查询音色…',synthesize:'正在合成语音…'};

export default function SeedVoiceClone({ authHeaders, values, signedIn, onLogin, onBusyChange, active }) {
  const [key,setKey]=useState('');
  const [mode,setMode]=useState('new');
  const [id,setId]=useState('');
  const [voice,setVoice]=useState(null);
  const [file,setFile]=useState(null);
  const [language,setLanguage]=useState('0');
  const [consent,setConsent]=useState(false);
  const [cost,setCost]=useState(false);
  const [busy,setBusy]=useState('');
  const [error,setError]=useState('');
  const [audio,setAudio]=useState('');
  const [copy,setCopy]=useState('');
  const running=useRef(null);
  const demo=useRef(null), player=useRef(null);
  const prompt=values.prompt?.trim() || '';
  const valid=prompt && Array.from(prompt).length<=10000;
  const validKey=validVoiceKey(key);

  useEffect(()=>()=>{running.current?.abort();},[]);
  useEffect(()=>()=>{if (audio) URL.revokeObjectURL(audio);},[audio]);
  useEffect(()=>{
    if (!active) {demo.current?.pause();player.current?.pause();}
  },[active]);

  function resetVoice() {
    setVoice(null);setCost(false);setConsent(false);setError('');setCopy('');
    setAudio('');
  }
  async function run(action) {
    if (running.current) return;
    const controller=new AbortController();
    running.current=controller;
    setBusy(action);onBusyChange(true);setError('');
    demo.current?.pause();player.current?.pause();
    try {
      let body;
      if (action==='register') {
        const sample=await prepareCloneSample(file);
        controller.signal.throwIfAborted();
        body=new FormData();
        body.set('sample', sample, 'sample.wav');
        body.set('language',language);
        body.set('consent',String(consent));
        if (mode==='slot') body.set('speaker_id',id.trim());
      } else {
        body={speaker_id:voice?.id || id.trim()};
        if (action==='synthesize') Object.assign(body,{consent, confirm_cost:cost, prompt,
          speed:values.speed ?? 1,volume:values.volume ?? 1,language_code:values.language_code || 'auto'});
      }
      const result=await voiceCloneRequest(action,{authHeaders,apiKey:key,body,signal:controller.signal});
      if (controller.signal.aborted) return;
      if (action==='synthesize') {
        setAudio(URL.createObjectURL(result));
        setCost(false);
      } else {
        setVoice(result);setId(result.id);setFile(null);setMode('existing');
      }
    } catch (err) {
      if (!controller.signal.aborted) setError(err.message);
    } finally {
      running.current=null;setBusy('');onBusyChange(false);
    }
  }

  return <section className="seed-form seed-submit seed-clone" aria-label="声音复刻">
    <div className="seed-section-heading"><strong>声音复刻</strong>
      <a href="https://docs.volcengine.com/docs/doubao-voice/seed-tts-3-0-voice-cloning-register?lang=zh" target="_blank" rel="noreferrer">火山官方说明 ↗</a></div>
    <p>录音经本站转交火山引擎，音色保存在你的火山账号下。本站不保存密钥和原录音。</p>
    {!signedIn ? <button type="button" className="studio-primary" onClick={onLogin}>登录后复刻声音</button> :
    <fieldset disabled={!!busy} className="seed-form">
      <label>豆包语音 API Key
        <input type="password" value={key} onChange={e=>{setKey(e.target.value);resetVoice();}}
          autoComplete="off" spellCheck={false} placeholder="需开通声音复刻与语音合成" />
        {key && !validKey && <small>请核对密钥是否完整，不要包含空格。</small>}
      </label>
      <div className="seed-grid">
        <label>音色来源
          <select value={mode} onChange={e=>{setMode(e.target.value);resetVoice();setFile(null);setId('');}}>
            <option value="new">新建后付费音色</option>
            <option value="slot">使用已购音色槽位</option>
            <option value="existing">使用已有复刻音色</option>
          </select>
        </label>
        {mode!=='existing' && <label>录音语种<select value={language} onChange={e=>setLanguage(e.target.value)}>
          <option value="0">中文</option><option value="1">英语</option>
        </select></label>}
      </div>
      {mode!=='new' && <div className="seed-clone-id">
        <label>音色 ID<input value={id} onChange={e=>{setId(e.target.value);resetVoice();}} autoComplete="off"
          spellCheck={false} placeholder={mode==='slot'?'S_ 开头的已购槽位':'输入此前保存的音色 ID'}/></label>
        {voice && <button type="button" className="studio-secondary" onClick={async()=>{
          try {await navigator.clipboard.writeText(voice.id);setCopy('已复制');} catch {setCopy('请手动复制');}
        }}><Copy size={14}/>{copy || '复制'}</button>}
      </div>}
      {mode!=='existing' && <>
        <label className="seed-clone-upload"><span><Upload size={16}/> {file?.name || '选择一段清晰的单人录音'}</span>
          <small>10–60 秒，最大 10 MB。建议用 WAV、MP3 或 M4A，避免配乐和混响。</small>
          <input type="file" accept="audio/*,.wav,.mp3,.m4a,.aac,.ogg,.flac" onChange={e=>{
            setFile(e.target.files?.[0] || null);resetVoice();
          }} />
        </label>
        <p>{mode==='slot' ? '重新训练会占用槽位的训练次数，并可能覆盖旧音色。' :
          '首次用新音色合成时，火山引擎将激活音色并收取槽位费。请先试听。'}</p>
      </>}
      {voice && <div className="seed-clone-status">
        <strong role="status">{voice.failed?'复刻失败，请检查录音或权限。':voice.ready?'音色已就绪':'已提交，稍后请点击查询音色。'}</strong>
        <small>请保存音色 ID，之后用同一火山账号即可再次查询。</small>
        {voice.demo && <audio ref={demo} key={voice.demo} controls preload="none" aria-label="复刻音色试听" src={voice.demo}
          onPlay={()=>player.current?.pause()} onError={()=>setError('样音可能已过期，请查询音色以刷新试听链接。')}/>}
      </div>}
      {mode==='existing' && <button type="button" className="studio-secondary" disabled={!validKey || !id.trim()}
        onClick={()=>run('status')}><RefreshCw size={15}/>查询音色</button>}
      {(mode!=='existing' || voice?.ready) && <label className="seed-check"><input type="checkbox" checked={consent}
        onChange={e=>setConsent(e.target.checked)}/>我确认这是自己的声音，或已获声音本人明确授权用于复刻及合成。</label>}
      {mode!=='existing' && <button type="button" className="studio-primary"
        disabled={!consent || !file || !validKey || (mode==='slot' && !id.trim().startsWith('S_'))}
        onClick={()=>run('register')}><Upload size={16}/>上传录音并复刻</button>}
      {voice?.ready && <>
        <small>按朗读文本、语言、语速和音量合成，费用由火山引擎收取。</small>
        <label className="seed-check"><input type="checkbox" checked={cost} onChange={e=>setCost(e.target.checked)}/>
          我同意火山按其标准收取合成费。新后付费音色首次合成还会收取槽位费。</label>
        <button type="button" className="studio-primary" onClick={()=>run('synthesize')} disabled={!consent || !cost || !valid}>
          <AudioLines size={16}/>使用复刻音色合成</button>
        {!valid && <small>请在上方输入 1–10000 字的朗读文本。</small>}
      </>}
    </fieldset>}
    {busy && <small role="status">{busyLabel[busy]}</small>}
    {error && <div className="seed-error" role="alert">{error}</div>}
    {audio && <div className="seed-clone-status">
      <audio key={audio} ref={player} controls aria-label="复刻合成结果" src={audio} onPlay={()=>demo.current?.pause()}/>
      <a href={audio} download="PosterFlow-复刻语音.mp3"><Download size={15}/> 下载 MP3</a>
      <small>本次结果仅在当前面板保留，切换前请先下载。</small>
    </div>}
  </section>;
}
