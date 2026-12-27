import {BADGE_LABELS, useModelBadges, visibleModelBadge} from '../lib/modelBadges';

export default function ModelBadge({model, value, billingMode = 'platform'}) {
  const {badges} = useModelBadges();
  const tag = visibleModelBadge(value ?? badges[model], billingMode);
  if (!tag) return null;
  if (tag !== 'hot' && tag !== 'new') return <span className={'model-status model-status-' + tag}>{BADGE_LABELS[tag]}</span>;
  return <span data-model-badge={tag} className={`ml-1.5 inline-flex shrink-0 items-center rounded-full px-1.5 py-0.5 align-middle text-[10px] font-semibold leading-none ${tag==='hot'?'bg-[#ff9d6b]/15 text-[#ffad80]':'bg-[#fd6696]/15 text-[#ff8aad]'}`} aria-label={`${BADGE_LABELS[tag]} 模型`}>{BADGE_LABELS[tag]}</span>;
}
