import React from 'react';
import { Share2 } from 'lucide-react';
import { publishCommunityWork } from '../../lib/community.js';

export default function CommunityPublishButton({draft, getDraft, children = '发布到广场', className = 'studio-secondary', disabled = false}) {
  return <button type="button" className={className} disabled={disabled} onClick={event => {
    event.stopPropagation();
    const work = getDraft ? getDraft() : draft;
    if (work) publishCommunityWork(work);
  }}><Share2 size={15} aria-hidden="true" />{children}</button>;
}
