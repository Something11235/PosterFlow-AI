import {useContext, useEffect, useId, useLayoutEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {Check, ChevronDown, Clock3, Columns2, Search, Star, X} from 'lucide-react';
import ModelBadge from './ModelBadge';
import {useAccountFavorites} from '../lib/accountFavorites';
import {orderModels} from '../lib/modelOrder';
import {checkModelBadges, MODEL_WARNINGS, useModelBadges} from '../lib/modelBadges';
import {canRememberModel, ModelOwnerContext, modelMatches, readModelChoices, recordModelUse, toggleModelStar} from '../lib/modelChoices';

const tabs = [['all', '全部'], ['stars', '收藏', Star], ['recent', '最近使用', Clock3]];

function positionMenu(dialog, trigger) {
  const viewport = window.visualViewport;
  const w = viewport?.width ?? window.innerWidth, h = viewport?.height ?? window.innerHeight;
  const x = viewport?.offsetLeft ?? 0, y = viewport?.offsetTop ?? 0;
  const rect = trigger.getBoundingClientRect();
  const width = Math.min(w - 16, Math.max(302, rect.width));
  const below = y + h - rect.bottom - 12, above = rect.top - y - 12;
  const flip = below < 275 && above > below;
  const side = flip ? above : below;
  const floating = side < 190 || side > h;
  const available = Math.min(400, floating ? h - 16 : side);
  const left = Math.max(x + 8, Math.min(rect.left, x + w - width - 8));
  const top = floating ? y + (h - available) / 2 : flip ? rect.top - 4 : rect.bottom + 4;
  Object.assign(dialog.style, {width:width + 'px', left:left + 'px', top:top + 'px',
    maxHeight:available + 'px', transform:flip && !floating ? 'translateY(-100%)' : 'none'});
}

function ModelMenu({trigger, id, title, owner, mode, badges, options, value, onSelect, onClose, initial, onCompare}) {
  const popup = useRef(null), input = useRef(null), list = useRef(null);
  const [query, setQuery] = useState(initial.query);
  const [scope, setScope] = useState('all');
  const [localPrefs, setPrefs] = useState(() => readModelChoices(owner, mode));
  const account = useAccountFavorites(owner, 'models-' + mode, () => localPrefs.stars, mode !== 'preview');
  const prefs = owner === 'guest' ? localPrefs : {...localPrefs, stars: [...account.ids]};
  const [error, setError] = useState('');
  const {health, order} = useModelBadges();
  const rows = (mode === 'preview' ? options : orderModels(options, order)).map(option => ({
    ...option, disabled:option.disabled || (mode === 'platform' && health[option.value] === 'paused'),
  }));
  const filtered = modelMatches(rows, scope, query, prefs);
  const searchable = rows.length > 1;
  const showTabs = searchable && rows.some(row => canRememberModel(row.value, mode));

  useLayoutEffect(() => {
    const el = popup.current, button = trigger.current;
    const place = () => positionMenu(el, button);
    place();
    el.showModal();
    const buttons = list.current.querySelectorAll('[data-model]');
    const selected = list.current.querySelector('[aria-pressed="true"][data-model]');
    const focus = initial.edge === 'end' ? buttons[buttons.length - 1] : initial.edge === 'home' ? buttons[0] : null;
    if (focus) focus.focus({preventScroll:true});
    else if (input.current && (initial.query || !window.matchMedia('(pointer: coarse)').matches)) input.current.focus({preventScroll:true});
    else (el.querySelector('.mp-close') || selected || buttons[0])?.focus({preventScroll:true});
    const visible = focus || (initial.query ? null : selected);
    visible?.scrollIntoView({block:'nearest'});
    window.addEventListener('resize', place);
    window.visualViewport?.addEventListener('resize', place);
    window.visualViewport?.addEventListener('scroll', place);
    return () => {
      window.removeEventListener('resize', place);
      window.visualViewport?.removeEventListener('resize', place);
      window.visualViewport?.removeEventListener('scroll', place);
      el.close();
      if (button.isConnected) button.focus({preventScroll:true});
    };
  }, [trigger, initial]);

  function choose(item) {
    if (!item.disabled) onSelect(item.value);
  }
  function star(row) {
    if (owner !== 'guest') {
      account.change(row.value, !account.ids.has(row.value));
      if (scope === 'stars') popup.current.querySelector('[aria-pressed=true].mp-tab')?.focus();
      return;
    }
    const next = toggleModelStar(owner, mode, row.value);
    if (!next) { setError('无法保存收藏，请检查浏览器存储权限。'); return; }
    setError('');
    if (scope === 'stars') popup.current.querySelector('[aria-pressed=true].mp-tab')?.focus();
    setPrefs(next);
  }
  function keyboard(e) {
    e.stopPropagation();
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') { e.preventDefault(); onClose(); return; }
    const typing = e.target === input.current;
    if (typing && e.key === 'Enter') {
      e.preventDefault();
      const current = !query.trim() && filtered.find(item => item.value === value);
      const row = current || filtered.find(item => !item.disabled);
      if (row) choose(row);
      return;
    }
    if (typing && ['Home','End'].includes(e.key)) return;
    if (!['ArrowUp','ArrowDown','Home','End'].includes(e.key)) return;
    const items = [...list.current.querySelectorAll('[data-model]')];
    if (!items.length) return;
    e.preventDefault();
    const current = items.indexOf(e.target.closest('.mp-row')?.querySelector('[data-model]'));
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 :
      e.key === 'ArrowUp' ? (current <= 0 ? items.length - 1 : current - 1) : (current + 1) % items.length;
    items[next].focus({preventScroll:true});
    items[next].scrollIntoView({block:'nearest'});
  }

  return <dialog id={id} ref={popup} className="mp-menu" aria-label={title}
    onCancel={e => { e.preventDefault(); onClose(); }} onKeyDown={keyboard}
    onPointerDown={e => e.stopPropagation()} onClick={e => {
      e.stopPropagation();
      if (e.target === popup.current) onClose();
    }}>
    <div className="mp-content">
      {searchable && <header className="mp-header">
        <div className="mp-search">
          <Search size={16} aria-hidden="true"/>
          <input type="search" ref={input} aria-label="搜索模型" placeholder="搜索模型名称" autoComplete="off"
            value={query} onChange={e => {setQuery(e.target.value); list.current.scrollTop = 0;}}/>
        </div>
        {onCompare && <button type="button" className="mp-compare" onClick={() => {onClose(); onCompare();}}>
          <Columns2 size={15} aria-hidden="true"/>多模型对比
        </button>}
        <button type="button" className="mp-close" aria-label="关闭模型选择器" onClick={onClose}><X size={17}/></button>
      </header>}
      {showTabs && <div className="mp-tabs" role="group" aria-label="筛选模型">
        {tabs.map(([key, text, Icon]) => <button type="button" key={key} className="mp-tab" aria-pressed={scope === key}
          onClick={() => {setScope(key); list.current.scrollTop = 0;}}>
          {Icon && <Icon size={14} aria-hidden="true"/>}{text}
        </button>)}
      </div>}
      {(error || account.error) && <p role="alert" className="mp-error">{error || account.error}</p>}
      <div className="mp-list" ref={list}>
        {filtered.map(row => {
          const selected = value === row.value;
          const starred = prefs.stars.includes(row.value);
          return <div className="mp-row" key={row.value} data-selected={selected}>
            <button type="button" data-model={row.value} aria-pressed={selected} className="mp-option"
              title={mode === 'platform' ? MODEL_WARNINGS[health[row.value]]?.detail : undefined}
              aria-disabled={Boolean(row.disabled)} onClick={() => choose(row)}>
              <span>{row.label}<ModelBadge billingMode={mode} model={row.value} value={row.badge ?? badges?.[row.value]}/></span>
              {selected && <Check size={16} aria-hidden="true"/>}
            </button>
            {canRememberModel(row.value, mode) && <button type="button" className="mp-star"
              aria-label={(starred ? '取消收藏 ' : '收藏 ') + row.label} aria-pressed={starred} onClick={() => star(row)}>
              <Star size={17} fill={starred ? 'currentColor' : 'none'}/>
            </button>}
          </div>;
        })}
        {!filtered.length && <div className="mp-empty" role="status">
          {query.trim() ? '没有匹配的模型' : scope === 'stars' ? '点模型右侧的星标即可收藏' : '选择模型后，可以在这里快速找到它'}
          <button type="button" onClick={() => {setQuery(''); setScope('all'); input.current?.focus();}}>查看全部模型</button>
        </div>}
      </div>
    </div>
  </dialog>;
}

export default function ModelPicker({id, options, value, onChange, disabled=false, className='', badges,
  billingMode='platform', 'aria-label':ariaLabel, onCompare}) {
  const generated = useId();
  const trigger = useRef(null);
  const owner = useContext(ModelOwnerContext);
  const [menu,setMenu] = useState(null);
  const {health} = useModelBadges();
  const mode = badges ? 'preview' : billingMode;
  const open = menu && !disabled && menu.owner === owner && menu.mode === mode;
  const warning = mode === 'platform' && MODEL_WARNINGS[health[value]];
  const [tip, setTip] = useState(null);
  const showTip = () => {
    if (!warning || open) return;
    const box = trigger.current.getBoundingClientRect();
    const width = Math.min(285, window.innerWidth - 16);
    setTip({width, left: Math.max(8, Math.min(box.left, window.innerWidth - width - 8)),
      ...(box.top > 84 ? {bottom: window.innerHeight - box.top + 6} : {top: box.bottom + 6})});
  };
  useEffect(() => {
    if (!tip) return;
    const hide = () => setTip(null);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
    };
  }, [tip]);
  useEffect(() => { if (menu && !open) setMenu(null); }, [menu, open]);

  const selected = options.find(option => option.value === value);
  function start(edge, query = '') {
    checkModelBadges();
    setTip(null);
    setMenu({owner, mode, edge, query:options.length > 1 ? query : ''});
  }
  function select(next) {
    setMenu(null);
    if (next !== value) onChange?.(next);
    recordModelUse(owner, mode, next);
  }
  function keyboard(event) {
    if (['ArrowDown','ArrowUp','Home','End'].includes(event.key)) {
      event.preventDefault();
      start(event.key === 'Home' ? 'home' : event.key === 'End' ? 'end' : undefined);
    } else if (event.key === 'Escape') setTip(null);
    else if (event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      start(null, event.key);
    }
  }
  return <>
    {tip && warning && !open && createPortal(<div role="tooltip" className="model-status-tip" style={tip}>
      {warning.detail}
    </div>, trigger.current?.closest('dialog') || document.body)}
    <button aria-description={warning ? warning.label + '。' + warning.detail : undefined}
      onFocus={showTip} onBlur={() => setTip(null)} onMouseEnter={showTip} onMouseLeave={() => setTip(null)}
      ref={trigger} id={id} type="button" role="combobox" aria-label={ariaLabel} aria-haspopup="dialog" aria-controls={open ? generated : undefined} aria-expanded={Boolean(open)} disabled={disabled} onClick={() => start()} onKeyDown={keyboard}
      className={`flex min-h-11 w-full min-w-0 items-center gap-2 rounded-lg border border-border-default bg-bg-primary px-3 text-left text-base text-text-primary focus:border-accent/65 disabled:opacity-50 ${className}`}>
      <span className="min-w-0 flex-1 break-words">{selected?.label || '请选择模型'}<ModelBadge billingMode={mode} model={value} value={selected?.badge ?? badges?.[value]}/></span><ChevronDown size={16} className="shrink-0 text-text-muted"/>
    </button>
    {open && createPortal(<ModelMenu trigger={trigger} id={generated} owner={owner} mode={mode} badges={badges}
      title={ariaLabel || trigger.current?.labels?.[0]?.textContent || '选择模型'} options={options} initial={menu}
      onCompare={onCompare} value={value} onSelect={select} onClose={() => setMenu(null)}/>, document.body)}
  </>;
}
