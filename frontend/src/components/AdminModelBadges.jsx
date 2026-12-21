import {useCallback, useEffect, useId, useRef, useState} from 'react';
import {ArrowDown, ArrowUp, ChevronDown, GripVertical, RefreshCw, Save, Tags} from 'lucide-react';
import {MODEL_BADGE_GROUPS,MODEL_BADGE_OPTIONS} from '../lib/modelBadgeCatalog';
import {BADGE_LABELS, parseModelBadges, publishModelBadges} from '../lib/modelBadges';
import ModelBadge from './ModelBadge';
import {moveModel, orderModels} from '../lib/modelOrder';
import ModelPicker from './ModelPicker';

export default function AdminModelBadges({authHeaders}) {
  const editorId = useId();
  const [modelType,setModelType]=useState('image');
  const [selectedModel, setSelectedModel] = useState(MODEL_BADGE_OPTIONS[0].value);
  const [order, setOrder] = useState({});
  const [expanded, setExpanded] = useState(false);
  const group = MODEL_BADGE_GROUPS.find(item => item.value === modelType);
  const options = orderModels(group.options, order);
  const [saved, setSaved] = useState(null);
  const [draft, setDraft] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [conflict, setConflict] = useState(false);
  const active = useRef(null);
  const changedOrder = saved && JSON.stringify(order) !== JSON.stringify(saved.order);
  const dirty = saved && (changedOrder || MODEL_BADGE_OPTIONS.some(model => draft[model.value] !== saved.badges[model.value]));
  function move(id, index) {
    if (busy || conflict) return;
    setOrder(current => moveModel(current, modelType, id, index));
    setSelectedModel(id);
    setSuccess('');
  }

  const load = useCallback(async () => {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      const response = await fetch('/api/admin/model-badges', {headers: authHeaders, credentials: 'include', cache: 'no-store', signal: controller.signal});
      const data = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok) throw new Error(data.error || '模型角标加载失败，请重新加载。');
      const next = parseModelBadges(data);
      if (next.revision < 1) throw new Error('模型角标尚未配置，请稍后重新加载。');
      setSaved(next);
      setDraft(next.badges);
      setOrder(next.order);
      setConflict(false);
      publishModelBadges(next);
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason.message || '模型角标加载失败。');
    } finally {
      if (active.current === controller) { active.current = null; setBusy(false); }
    }
  }, [authHeaders]);

  useEffect(() => {
    setSaved(null);
    setDraft({});
    void load();
    return () => { active.current?.abort(); active.current = null; };
  }, [load]);

  const save = async event => {
    event.preventDefault();
    if (!dirty || busy || conflict) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      const response = await fetch('/api/admin/model-badges', {
        method: 'POST', headers: {...authHeaders, 'Content-Type': 'application/json'}, credentials: 'include', signal: controller.signal,
        body: JSON.stringify({revision: saved.revision, badges: draft, ...(changedOrder && {order})}),
      });
      const data = await response.json();
      if (controller.signal.aborted) return;
      if (response.status === 409) setConflict(true);
      if (!response.ok) throw new Error(data.error || '模型角标保存失败，请重试。');
      const next = parseModelBadges(data);
      if (next.revision <= saved.revision) throw new Error('未收到有效保存结果，请重新加载确认。');
      if (changedOrder && JSON.stringify(next.order) !== JSON.stringify(order)) throw new Error('未确认模型顺序，请重新加载后核对。');
      setSaved(next);
      setDraft(next.badges);
      setOrder(next.order);
      publishModelBadges(next, {broadcast: true});
      setSuccess('模型排序与角标已保存。');
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason.message || '模型角标保存失败。');
    } finally {
      if (active.current === controller) { active.current = null; setBusy(false); }
    }
  };

  return <section className="mt-5 rounded-lg border border-border-subtle bg-bg-tertiary" aria-labelledby="model-badges-heading">
    <div className="flex flex-wrap items-center gap-2 border-b border-border-subtle px-4 py-3">
      <Tags size={16} className="text-accent"/><h3 id="model-badges-heading" className="text-sm font-semibold text-text-primary">模型排序与角标</h3>
      <button type="button" onClick={load} disabled={busy} className="ml-auto inline-flex min-h-10 items-center gap-1 rounded px-2 text-xs text-accent disabled:opacity-50"><RefreshCw size={14}/>{dirty ? '重新加载并放弃修改' : '重新加载'}</button>
    </div>
    <form onSubmit={save} className="p-4">
      <p className="mb-3 text-xs leading-5 text-text-muted">排序仅影响模型列表，不改变用户已选模型。状态角标由管理员设置，暂停调用请前往模型健康监控。</p>
      {error && <p role="alert" className="mb-3 rounded-md border border-red-400/30 bg-red-400/10 p-3 text-sm text-red-400">{error}</p>}
      {success && <p role="status" className="mb-3 text-sm text-mint">{success}</p>}
      {!saved ? <p className="py-4 text-sm text-text-muted">{busy ? '正在加载角标…' : '加载后即可编辑。'}</p> : <div className="grid grid-cols-[minmax(0,1fr)_112px] items-end gap-3 max-[360px]:grid-cols-1 sm:grid-cols-[130px_minmax(0,1fr)_128px]">
        <div className="col-span-2 max-[360px]:col-span-1 sm:col-span-1"><label htmlFor={`${editorId}-type`} className="mb-2 block text-xs text-text-secondary">模型类型</label><select id={`${editorId}-type`} value={modelType} disabled={busy} onChange={event=>{const group=MODEL_BADGE_GROUPS.find(item=>item.value===event.target.value);setModelType(group.value);setSelectedModel(orderModels(group.options,order)[0].value);}} className="min-h-11 w-full rounded-md border border-border-default bg-bg-primary px-3 text-sm text-text-primary disabled:opacity-50">{MODEL_BADGE_GROUPS.map(group=><option key={group.value} value={group.value}>{group.label}</option>)}</select></div>
        <div className="min-w-0"><label htmlFor={`${editorId}-model`} className="mb-2 block text-xs text-text-secondary">选择模型</label>
          <ModelPicker id={`${editorId}-model`} options={options} value={selectedModel} onChange={setSelectedModel} badges={draft} disabled={busy}/>
        </div>
        <div><label htmlFor={`${editorId}-badge`} className="mb-2 block text-xs text-text-secondary">角标</label>
          <select id={`${editorId}-badge`} aria-label="当前模型角标" value={draft[selectedModel] || ''} disabled={busy || conflict} onChange={event => {setDraft(current => ({...current, [selectedModel]: event.target.value}));setSuccess('');}} className="min-h-11 w-full rounded-md border border-border-default bg-bg-primary px-3 text-sm text-text-primary disabled:opacity-50">
            {Object.entries(BADGE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
      </div>}
      {saved && <p className="mt-3 text-xs text-text-muted">预览：{MODEL_BADGE_OPTIONS.find(model => model.value === selectedModel)?.label}<ModelBadge billingMode="preview" value={draft[selectedModel] || ''}/>{dirty && <span className="ml-2 text-gold">有未保存的修改</span>}</p>}
      {saved && <div className="mt-2 flex flex-wrap items-center gap-3">
        <button type="button" aria-expanded={expanded} aria-controls={editorId+'-order'} className="inline-flex min-h-11 items-center gap-2 rounded-md border border-border-default px-3 text-sm text-text-secondary hover:bg-bg-elevated" onClick={()=>setExpanded(value=>!value)}>
          <GripVertical size={15}/>{expanded?'收起排序':'调整顺序'}<ChevronDown size={15} className={expanded?'rotate-180':''}/>
        </button>
        {expanded && <button type="button" disabled={busy||conflict||!order[modelType]} onClick={()=>{
          setOrder(current=>{const next={...current};delete next[modelType];return next;});setSuccess('');
        }} className="min-h-10 text-xs text-accent disabled:opacity-50">恢复本类默认顺序</button>}
        <button type="submit" disabled={!dirty || busy || conflict} className="ml-auto inline-flex min-h-11 items-center justify-center gap-2 rounded-md border border-accent/35 bg-accent/10 px-3 text-sm font-medium text-accent disabled:opacity-50"><Save size={15}/>{busy ? '正在保存…' : '保存更改'}</button>
      </div>}
      {saved && expanded && <OrderList key={modelType} id={editorId+'-order'} options={options} selected={selectedModel} select={setSelectedModel} badges={draft} move={move} disabled={busy || conflict}/>}
    </form>
  </section>;
}

function OrderList({ id, options, selected, select, badges, move, disabled }) {
  const [dragged, setDragged] = useState(null);
  const [over, setOver] = useState(null);
  function reset() { setDragged(null); setOver(null); }
  function drop(event, index) {
    event.preventDefault();
    if (dragged && !disabled) move(dragged, index);
    reset();
  }
  const index = options.findIndex(option => option.value === selected);
  return <div id={id} className="mt-3">
    <p className="mb-2 text-xs text-text-muted">拖动或点击箭头排序，点选模型后可在上方设置角标。</p>
    <span className="sr-only" role="status">{options[index]?.label} 当前排第 {index + 1} 位</span>
    <ol aria-label="模型显示顺序" className="max-h-72 divide-y divide-border-subtle overflow-y-auto overscroll-contain rounded-md border border-border-default bg-bg-primary">
      {options.map(({value,label}, i) => <li key={value}
        className={`flex items-center gap-1 px-1 ${over === value ? 'bg-accent/25' : selected === value ? 'bg-accent/10' : ''}`}
        onDragOver={event => { if (dragged) { event.preventDefault(); setOver(value); } }}
        onDrop={event => drop(event, i)}>
        <button type="button" aria-pressed={selected === value} disabled={disabled}
          draggable={!disabled} onDragStart={event => {
            event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain',value); setDragged(value);
          }} onDragEnd={reset} onClick={()=>select(value)}
          className="flex min-h-11 min-w-0 flex-1 cursor-grab items-center gap-1 rounded px-1 text-left text-sm text-text-secondary hover:text-text-primary aria-pressed:text-accent">
          <GripVertical size={15} className="shrink-0 text-text-muted"/>
          <span className="w-5 shrink-0 text-center text-xs tabular-nums text-text-muted">{i+1}</span>
          <span className="flex min-w-0 flex-col items-start gap-1 py-2 max-sm:[&>span]:ml-0! sm:flex-row sm:items-center sm:py-1">
            <span className="[overflow-wrap:anywhere]" title={label}>{label}</span>
            <ModelBadge billingMode="preview" value={badges[value] || ''}/>
          </span>
        </button>
        {[-1,1].map(direction=>{
          const Icon=direction<0?ArrowUp:ArrowDown;
          const target=i+direction;
          return <button key={direction} type="button" disabled={disabled||target<0||target>=options.length}
            className="grid size-11 place-items-center rounded text-text-secondary hover:bg-bg-elevated disabled:opacity-25"
            aria-label={(direction<0?'上移 ':'下移 ')+label} onClick={()=>move(value,target)}><Icon size={16}/></button>;
        })}
      </li>)}
    </ol>
  </div>;
}
