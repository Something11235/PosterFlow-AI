import React, {useState} from 'react';
import {ArrowUpLeft, Check, Undo2, ZoomIn} from 'lucide-react';
import {Sheet} from './Ui';

export function PromptExamples({ideas, selected, disabled, undo, undoLabel, fill, renderTrial}) {
  const [preview, setPreview] = useState(null);
  return <div className="pfsp-ideas">
    <div>
      <strong>示例提示词</strong>
      {undo && !disabled
        ? <button type="button" onClick={undo}><Undo2 size={13}/>{undoLabel}</button>
        : <span>点击载入示例</span>}
    </div>
    <div className="pfsp-idea-grid">
      {ideas.map(idea => <div key={idea.title} className="pfsp-example">
        <button type="button" title={'载入「'+idea.title+'」及提示词'} disabled={disabled}
          aria-pressed={selected===idea} aria-label={'填入示例提示词 '+idea.title}
          className="pfsp-idea-fill" onClick={()=>fill(idea)}>
          {idea.cover && <img src={idea.cover} alt="" draggable="false"/>}
          <span>{idea.title}{selected===idea ? <Check size={14}/> : !idea.cover && <ArrowUpLeft size={14}/>}</span>
        </button>
        {renderTrial?.(idea)}
        {idea.cover && <button type="button" aria-label={'预览 '+idea.title} title="放大预览"
          className="pfsp-example-zoom" onClick={()=>setPreview(idea)}><ZoomIn size={15}/></button>}
      </div>)}
    </div>
    {preview && <Sheet title={preview.title} onClose={()=>setPreview(null)}>
      <img className="pfsp-example-preview" src={preview.preview || preview.cover}
        width={preview.preview ? 1200 : undefined} height={preview.preview ? 900 : undefined}
        alt={preview.description || preview.title+'作品预览'}
        onError={event=>{
          if (event.currentTarget.src !== preview.cover) event.currentTarget.src = preview.cover;
        }}/>
      <div className="pfsp-example-footer">
        {renderTrial ? <div className="pfsp-trial-actions">{renderTrial(preview)}</div>
          : <span>{preview.preview && <small>本站原创场景</small>}{preview.prompt.length} 字</span>}
        <button type="button" disabled={disabled} className="pfsp-main" onClick={()=>{fill(preview);setPreview(null);}}>
          <ArrowUpLeft size={16}/>载入示例和提示词
        </button>
      </div>
    </Sheet>}
  </div>;
}

export function PromptEditor({value, warning, onClose, onChange, onPaste, children}) {
  return <Sheet title="创作描述" onClose={onClose}>
    <textarea className="pfsp-large-prompt" value={value} aria-label="完整创作描述" onPaste={onPaste}
      onChange={event=>onChange(event.target.value)}/>
    {children}
    {warning && <p className="pfsp-error" role="alert">{warning}</p>}
    <div className="pfsp-example-footer">
      <button type="button" className="pfsp-main" onClick={onClose}><Check size={16}/>完成</button>
    </div>
  </Sheet>;
}
