import {BADGE_LABELS, useModelBadges} from '../lib/modelBadges';

export default function ModelBadge({model, value}) {
  const {badges} = useModelBadges();
  const tag = value ?? badges[model];
  if (!tag || !BADGE_LABELS[tag]) return null;
  return <span className={`ml-1.5 inline-flex shrink-0 items-center rounded-full px-1.5 py-0.5 align-middle text-[10px] font-semibold leading-none ${tag==='hot'?'bg-[#ff9d6b]/15 text-[#ffad80]':'bg-[#fd6696]/15 text-[#ff8aad]'}`} aria-label={`${BADGE_LABELS[tag]} 模型`}>{BADGE_LABELS[tag]}</span>;
}
