import CinematicPreset from "../CinematicPreset.jsx";
import { useRef, useState } from 'react';
import { ChevronDown, FileText, Film, Paperclip, Music2, Sparkles, Square, X, WandSparkles } from 'lucide-react';
import { isChatImage, pastedChatImages, chatImageTypes } from '../../lib/chatImages.js';
import { audioFile, picture } from '../../lib/codeVideo/project.js';
import { effortHint, effortLabels } from '../../lib/reasoningEffort.js';
import { assistedSearchHint, needsResearch } from '../../lib/webSearch.js';
import ChatService from '../ChatService';
import ModelPicker from '../ModelPicker';
import PersistentMode from '../PersistentMode';
import { canReviewFrames } from '../../lib/codeVideo/review.js';
import { ServiceButton } from '../ServiceSettings';
import { readScript, scriptAccept, validateScripts } from '../../lib/codeVideo/scripts.js';

const demoPrompt='为 PosterFlow AI 制作一支品牌宣传片。以海上灯塔为线索，让灯光扫过的海面变成创作画布，图片、声波和分镜随节拍次第展开，最后汇聚成品牌名，突出「全能」与「开源」。';

const isAudio=file=>file.type.startsWith('audio/')||/\.(mp3|wav|m4a|aac|ogg|flac|opus)$/i.test(file.name);
const isPhoto=file=>!file.name?.toLowerCase().endsWith('.svg')&&isChatImage(file);

export default function Direction({project,patch,modify,setModify,session,generate,stop,busy,generating,pending,forget,problem,disabled,reading,setReading,service,identity,onLogin,active,plan,setPlan,notice,revision,openMotion}) {
  const uploads=useRef(null),input=useRef(null);
  const [error,setError]=useState('');
  const {models,model,label,custom,profile,paused,configured,unsupported,efforts,effort}=service;
  const {images,track,scripts=[]}=project;
  const hasAttachments=Boolean(images.length||track||scripts.length);
  const blocked=busy||reading||Boolean(pending)||disabled;
  const cannotSend=blocked||paused||unsupported||(!custom&&!configured);
  const issue=paused?'当前模型暂停服务，请切换模型。':unsupported?'当前模型不支持看图，请切换模型或移除图片。':
    custom&&!configured?'请先补全自定义 API 配置。':custom&&images.length?'图片将发给你的服务商，请确认模型支持看图。':'';
  async function load(files){
    if(!files.length||blocked)return;
    setReading(true);setError('');
    try{
      const photos=files.filter(isPhoto);
      const audio=files.filter(isAudio);
      const docs=files.filter(f=>!isPhoto(f)&&!isAudio(f));
      if(images.length+photos.length>4)throw new Error('最多添加 4 张图片。');
      if(scripts.length+docs.length>4)throw new Error('最多添加 4 份脚本。');
      if(audio.length>1)throw new Error('配乐只能使用一首，请选择一个音乐文件。');
      const update={};
      if(docs.length){
        const added=[];
        for(const doc of docs)added.push(await readScript(doc,{model,custom}));
        update.scripts=validateScripts([...scripts,...added],{model,custom});
      }
      if(photos.length){
        update.images=[...images];
        for(const file of photos)update.images.push(await picture(file));
      }
      if(audio.length){
        update.track=await audioFile(audio[0]);
        update.bpm=update.track.analysis.bpm;
        update.music='file';
      }
      patch(update);
    }catch(e){setError(e.message);}
    finally{setReading(false);}
  }
  return <section className="cv-right" aria-label="代码视频创作设置">
    <fieldset disabled={blocked}>
      <div className="cv-tabs" role="group" aria-label="创作模式">
        <button type="button" aria-pressed={!modify} onClick={()=>setModify(false)}>全新创作</button>
        <button type="button" disabled={!project.source} title="生成或导入工程后可修改" aria-pressed={modify} onClick={()=>setModify(true)}>修改当前</button>
      </div>
      <div className="cv-flex"><label htmlFor="cv-prompt">{modify?'修改要求':'创作描述'}</label>
        <button className="cv-link" type="button" onClick={()=>patch({prompt:modify?'保留构图和文字，把色调改成暮色蓝，转场跟着鼓点推进。':demoPrompt})}>填入示例</button></div>
      <div className="cv-prompt" onDragOver={e=>e.preventDefault()} onDrop={e=>{
        if(e.dataTransfer.files.length){e.preventDefault();load([...e.dataTransfer.files]);}
      }}>
        <textarea id="cv-prompt" ref={input} title={Array.from(project.prompt).length+" 字符"} value={project.prompt} onChange={e=>patch({prompt:e.target.value})}
          placeholder={modify?'想改哪个镜头？可以指定秒数、文字、配色和转场。':'例如，为我的品牌做一支开场动画。星光汇聚成标志，跟着鼓点切换画面，最后浮现品牌名。'}
          onPaste={e=>{const files=pastedChatImages(e.clipboardData);if(files.length){e.preventDefault();load(files);}}}/>
        {images.length>0&&<div className="cv-images">{images.map((img,i)=><button type="button" key={i}
          aria-label={'移除图'+(i+1)} onClick={()=>patch({images:images.filter((_,j)=>j!==i)})}>
          <img src={img.jpeg} alt=""/><span>图{i+1}</span><X size={13}/></button>)}</div>}
        {scripts.map(({name},i)=><div className="cv-attachment" key={i}>
          <FileText size={16}/><span>{name}</span>
          <button type="button" aria-label={'移除脚本 '+name} onClick={()=>patch({scripts:scripts.filter((_,j)=>i!==j)})}><X size={15}/></button>
        </div>)}
        {track&&<div className="cv-attachment">
          <Music2 size={16}/><span>{track.name} · {Math.round(track.analysis.seconds)} 秒</span>
          <button type="button" aria-label="移除音乐" onClick={()=>patch({track:null,music:'score',bpm:120})}><X size={15}/></button>
        </div>}
        <div className="cv-flex">
          <button type="button" title="最多 4 张图片、4 份脚本和 1 首音乐，支持粘贴截图" onClick={()=>uploads.current.click()}><Paperclip size={16}/>上传附件</button>
        </div>
        <input ref={uploads} hidden type="file" aria-label="上传图片、音乐或脚本" accept={[chatImageTypes,'audio/*',scriptAccept].join(',')} multiple
          onChange={e=>{load([...e.target.files]);e.target.value='';}}/>
      </div>
      {!modify&&<CinematicPreset key={identity+":"+revision} input={input} value={project.prompt} controls="cv-prompt" showCount={false} disabled={blocked} onChange={prompt=>patch({prompt})}/>}
      <div className="cv-motion-entry">
        <div className="cv-flex">
          <button type="button" className="cv-btn" title={project.source?"保留当前画面，按时间分成多个镜头并另存副本":"按主题新建分镜，或逐镜填写画面、字幕和时长"} onClick={()=>openMotion("new")}><Film size={16}/>分镜剪辑</button>
          {!modify&&<button className="cv-link" type="button" onClick={()=>openMotion("sample")}>体验六镜样例</button>}
        </div>
      </div>
      <div className="cv-service">
        <div className="cv-flex">
          <label htmlFor="cv-model">创作模型</label>
          <ServiceButton kind="代码视频" custom={custom} className="cv-settings" label={custom?'服务设置':'自带 API Key'}
            configured={!custom||configured} onClick={()=>service.setSettings(true)}/>
        </div>
        {custom?<button className="cv-btn cv-own" id="cv-model" type="button" onClick={()=>service.setSettings(true)}>
          <span>自定义 API · {label||'请配置'}</span><ChevronDown size={16}/>
        </button>:models.length?<ModelPicker id="cv-model" aria-label="代码视频模型" value={model} disabled={blocked}
          options={models.map(m=>({value:m.id,label:m.label}))} onChange={service.select}/>:
          service.loading?<small role="status">正在读取模型…</small>:
            <button type="button" className="cv-link" onClick={service.reload}>模型读取失败，点击重试</button>}
        {!custom&&models.length>0&&!configured&&<small role="status">原模型暂不可用，请重新选择。</small>}
      </div>
      {!custom&&efforts.length>1&&<div className="cv-flex cv-effort"><label htmlFor="cv-effort">思考强度</label>
        <select id="cv-effort" title={effortHint} value={effort} onChange={e=>patch({effort:e.target.value})}>
          {efforts.map(v=><option key={v} value={v}>{effortLabels[v]}</option>)}
        </select>
      </div>}
      <PersistentMode value={plan} onChange={setPlan} disabled={blocked} custom={custom}/>
      {plan&&<small>每版试绘 6 帧，达标后自动结束。
        {canReviewFrames(model,custom,images)?'复核时将抽帧拼图和诊断结果发送给当前模型。':'复核时仅附加诊断文字。'}
      </small>}
    </fieldset>
    {active&&service.settings&&<ChatService area="codeVideo" owner={identity} profile={profile} signedIn={Boolean(session)}
      initialMode="own_key" onLogin={onLogin} models={models} model={model} onModelChange={service.select}
      onClose={()=>service.setSettings(false)}/>}
    {(error||reading||issue)&&<small className="cv-message" role="status">{reading?'正在处理素材…':error||issue}</small>}
    <div className="cv-submit">
      {hasAttachments&&<small>生成时发送图片、脚本文本和节拍信息。音乐原件留在本机。</small>}
      <small>{custom?'由自定义服务商计费，不扣平台积分。':needsResearch(model,project.prompt)?assistedSearchHint:'按实际 Token 计费。'}预览与导出免费。</small>
      {generating&&plan&&<small>{notice}</small>}
      {generating?<button type="button" className="cv-btn" onClick={stop}><Square size={15}/>停止生成</button>
      :pending?<><button type="button" className="cv-primary" disabled={busy} onClick={()=>generate('recover')}>查询原任务</button>
        <button type="button" className="cv-link" onClick={forget}>不再查询</button></>
      :<>
        {problem&&<button type="button" className="cv-btn" disabled={cannotSend} onClick={()=>generate('repair')}><WandSparkles size={15}/>让 AI 修复当前代码</button>}
        <button type="button" className="cv-primary" disabled={cannotSend||Boolean(session&&!project.prompt.trim()&&!hasAttachments&&configured)} onClick={()=>generate()}>
          <Sparkles size={17}/>{custom&&!configured?'配置自定义 API':!session?'登录后生成':modify?'修改当前视频':'生成代码视频'}
        </button>
      </>}
    </div>
  </section>;
}
