import { useId, useState } from 'react';
import WebReference from '../WebReference';
import { AudioLines, Captions, Clapperboard, ListMusic, Mic2, SlidersHorizontal, Split, Video, X } from 'lucide-react';
import { defaultSeedAudio, SEED_AUDIO_FORMATS, SEED_AUDIO_INCLUDES, SEED_AUDIO_LANGUAGES } from '../../lib/seedAudio.js';
import { AUDIO_MODELS, DEFAULT_AUDIO_MODEL, SEED_TTS_MODEL, getAudioModel } from '../../lib/audioModels.js';
import SeedTtsForm from './SeedTtsForm.jsx';
import SeedAudioMedia from './SeedAudioMedia.jsx';
import SeedAudioVoices from './SeedAudioVoices.jsx';
import ModelPicker from '../ModelPicker.jsx';
import './seed-audio.css';

const modes=[['reference','视频配声',Video],['text','文字配音',Mic2],['dubbing','视频翻配',Clapperboard],['separate','音轨分离',Split]];
const scripts={reference:'例如：只添加海浪和脚步声，不要对白。',text:'例如：[0s:3s] 用平静的语气说：“欢迎来到海边。”',separate:'例如：提取说话人的对白，将背景音乐与环境音效分别输出。'};
const scriptHints={
  reference:'需要对白或旁白时，请写出完整台词。只做音效或配乐时，可写明「不要对白」。',
  text:'请写出要朗读的完整台词，可用时间标记指定朗读时段。',
};
const labels={reference:'配声说明',text:'声音脚本',separate:'分轨说明'};
const controls=[['speech_rate','语速',-50,100],['loudness_rate','音量',-50,100],['pitch_rate','音调',-12,12]];

export default function SeedAudioForm({values,onChange,references=[],onReferencesChange,connection={},mediaSlot,clone,onClone,allowTts=true,showPrompt=true,onModeChange,onBusyChange,disabled=false,mediaBusy=false}) {
  const v=values;
  const modelId=v.model || DEFAULT_AUDIO_MODEL;
  const model=getAudioModel(modelId);
  const speech=allowTts && modelId===SEED_TTS_MODEL;
  const id=useId(),[translationInput,setTranslationInput]=useState('');
  const generate=v.mode==='reference'||v.mode==='text';
  const update=patch=>onChange({...v,...patch});
  const changeMode=mode=>{
    if(mode===v.mode)return;
    setTranslationInput('');
    if(onModeChange){onModeChange(mode);return;}
    onChange({...defaultSeedAudio(mode,modelId),...(mode!=='dubbing'?{prompt:v.prompt||''}:{})});
    onReferencesChange?.([]);
  };
  function changeModel(id) {
    const next = getAudioModel(id);
    if (!next?.available || id === modelId) return;
    const mode = next.modes.includes(v.mode) ? v.mode : next.defaultMode;
    setTranslationInput('');
    if (onModeChange) {
      onModeChange(mode, id);
    } else if (mode === v.mode) {
      update({model: id});
    } else {
      onChange({...defaultSeedAudio(mode, id), ...(mode !== 'dubbing' && {prompt: v.prompt || ''})});
      onReferencesChange?.([]);
    }
  }
  const include=v.include || [];
  const hasVideo=references.some(ref=>ref.kind==='video')||v.mode==='dubbing';
  const audioCount=references.filter(ref=>ref.kind==='audio').length;
  const hasImage=references.some(ref=>ref.kind==='image');
  const subtitle=v.custom_subtitle?[{kind:'subtitle',url:v.custom_subtitle,name:'译文字幕'}]:[];
  const inputMode=v.custom_subtitle?'subtitle':v.glossaries?.length?'glossary':translationInput;
  const localKinds=v.mode==='reference'?['audio','image','video']:v.mode==='dubbing'?['video']:['audio'];
  function changeTranslation(kind) {setTranslationInput(kind);update({custom_subtitle:'',glossaries:kind==='glossary'?[{source:'',target:''}]:[]});}
  return <fieldset className="seed-form" disabled={disabled}><legend className="sr-only">音频设置</legend>
    {allowTts && <div className="seed-categories" role="group" aria-label="音频创作类型">
      <button type="button" aria-label="语音合成" aria-pressed={speech} disabled={mediaBusy} onClick={()=>changeModel(SEED_TTS_MODEL)}><Mic2 size={19}/>语音合成</button>
      <button type="button" aria-label="音频生成" aria-pressed={!speech} disabled={mediaBusy} onClick={()=>changeModel(DEFAULT_AUDIO_MODEL)}><AudioLines size={19}/>音频生成</button>
    </div>}
    <div className="seed-fields">
      {!allowTts && <div className="seed-section-heading"><label htmlFor={id+'model'}>音频模型</label></div>}
      <ModelPicker billingMode={connection.mode} id={id+'model'} aria-label={speech?'语音合成模型':'音频模型'} value={modelId} disabled={disabled||mediaBusy} onChange={changeModel}
        options={[
          ...(!model?.available ? [{value:modelId,label:'原模型暂不可用',disabled:true}] : []),
          ...AUDIO_MODELS.filter(item=>item.available && item.modes.includes('tts')===speech).map(item=>({value:item.id,label:item.name})),
        ]}/></div>
    {speech?<SeedTtsForm identity={connection.identity} authHeaders={connection.authHeaders} clone={clone} onClone={onClone} values={v} onChange={onChange} voices={connection.config?.tts_voices} disabled={disabled}/>:<>
    <div className="seed-modes" role="group" aria-label="音频创作模式">{modes.filter(([id])=>model?.modes.includes(id)).map(([mode,name,Icon])=><button key={mode} type="button" disabled={mediaBusy} aria-pressed={v.mode===mode} onClick={()=>changeMode(mode)}><Icon size={18}/>{name}</button>)}</div>
    {v.mode!=='text'&&(mediaSlot??<SeedAudioMedia key={v.mode} kinds={localKinds} references={references} onChange={onReferencesChange}
      connection={connection} onBusyChange={onBusyChange} voiceCount={v.voices?.length||0}/>)}
    {v.mode==='reference'&&<SeedAudioVoices values={v} onChange={onChange} connection={connection} referenceCount={audioCount} hasImage={hasImage} onBusyChange={onBusyChange}/>}
    {showPrompt && v.mode!=='dubbing'&&<div className="seed-script"><span><label htmlFor={id+'script'}>{labels[v.mode]}</label>
      <WebReference value={v.prompt||''} onChange={prompt=>update({prompt})} maxLength={10000} plain disabled={disabled}/>
      <small>{Array.from(v.prompt||'').length} / 10000</small></span>
      <textarea id={id+'script'} aria-describedby={scriptHints[v.mode] ? id+'script-hint' : undefined}
        rows={5} maxLength={20000} value={v.prompt||''} onChange={e=>update({prompt:e.target.value})} placeholder={scripts[v.mode]}/>
      {scriptHints[v.mode] && <small id={id+'script-hint'} className="seed-note">{scriptHints[v.mode]}</small>}</div>}
    {v.mode==='dubbing'&&<div className="seed-fields"><div className="seed-grid"><label>翻配目标语言<select value={v.target_language} onChange={e=>update({target_language:e.target.value})}>{Object.entries(SEED_AUDIO_LANGUAGES).map(([code,name])=><option key={code} value={code}>{name}</option>)}</select></label>
      <label>对白增强<select value={v.dialogue_enhancement} onChange={e=>update({dialogue_enhancement:e.target.value})}>{[['off','关闭'],['low','低'],['medium','中'],['high','高']].map(([s,label])=><option key={s} value={s}>{label}</option>)}</select></label></div>
      <label>译文来源<select value={inputMode} onChange={e=>changeTranslation(e.target.value)}><option value="">自动翻译</option><option value="glossary">使用术语表</option><option value="subtitle">使用已有 SRT 译文</option></select></label>
      {inputMode==='glossary'&&<div className="seed-fields">{v.glossaries.map((row,i)=><div className="seed-glossary" key={i}>
        {['source','target'].map((key,j)=><label key={key}>{j?'译词':'原词'} {i+1}<input value={row[key]} onChange={e=>update({glossaries:v.glossaries.map((x,index)=>index===i?{...x,[key]:e.target.value}:x)})}/></label>)}
        <button type="button" aria-label={'移除术语 '+(i+1)} onClick={()=>update({glossaries:v.glossaries.filter((_,index)=>index!==i)})}><X size={16}/></button></div>)}
        <button type="button" disabled={v.glossaries.length>=20} className="studio-secondary" onClick={()=>update({glossaries:[...v.glossaries,{source:'',target:''}]})}>添加术语 · {v.glossaries.length}/20</button></div>}
      {inputMode==='subtitle'&&<SeedAudioMedia kinds={['subtitle']} references={subtitle} onChange={refs=>update({custom_subtitle:refs[0]?.url||''})} connection={connection} onBusyChange={onBusyChange}/>}</div>}
    <div className="seed-grid"><label>音频格式<select value={v.output_format} onChange={e=>update({output_format:e.target.value})}>{SEED_AUDIO_FORMATS.map(format=><option key={format} value={format}>{format==='ogg_opus'?'OGG Opus':format.toUpperCase()}</option>)}</select></label>
      <label>采样率（Hz）<input type="number" min="1" step="1" inputMode="numeric" placeholder="模型默认" value={v.sample_rate??''} onChange={e=>update({sample_rate:e.target.value})}/></label></div>
    {v.mode!=='separate'&&<section className="seed-deliverables"><strong><Captions size={16}/>附加产物</strong><div>{Object.entries(SEED_AUDIO_INCLUDES).filter(([key])=>
      (!key.startsWith('subtitles_source.')||v.mode==='dubbing')&&(key!=='video_url'||hasVideo)).map(([key,label])=><label key={key}>
      <input type="checkbox" checked={include.includes(key)} onChange={e=>update({include:e.target.checked?[...include,key]:include.filter(x=>x!==key)})}/>{label}</label>)}</div></section>}
    {v.mode==='separate'&&<p className="seed-note"><ListMusic size={16}/>最多输出 6 条音轨，按各轨时长之和结算。</p>}
    <details className="seed-disclosure"><summary><SlidersHorizontal size={16}/>进阶设置</summary><div className="seed-fields">
      {generate&&controls.map(([key,name,min,max])=><label className="seed-range" key={key}><span>{name}<output>{v[key]||0}</output></span><input type="range" min={min} max={max} step="1" value={v[key]||0} onChange={e=>update({[key]:Number(e.target.value)})}/></label>)}
      <label className="seed-check"><input type="checkbox" checked={v.watermark} onChange={e=>update({watermark:e.target.checked})}/>添加音频水印</label>
    </div></details>
    </>}
  </fieldset>;
}
