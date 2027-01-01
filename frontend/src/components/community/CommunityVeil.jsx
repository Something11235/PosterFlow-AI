import React from 'react';
import {Eye, EyeOff} from 'lucide-react';
import {CommunityArtwork} from './CommunityArtwork';
import './community-veil.css';

// A blurred placeholder keeps the underlying media, text and interactive
// players unmounted until the viewer chooses to reveal this specific work.
export function CommunityVeil({post, onShow, detail = false}) {
  return <div className={'community-cover community-cover-' + post.kind + ' cq-veil' + (detail ? ' is-detail' : '')}>
    <CommunityArtwork id={post.id}/>
    <div className="cq-veil-center">
      <strong>R18</strong>
      <button type="button" onClick={onShow} className="cq-reveal" disabled={!onShow} aria-label="显示" aria-description={post.title}>
        <Eye aria-hidden="true" size={16}/>显示
      </button>
    </div>
  </div>;
}

export function HidePreview({onHide}) {
  return <button type="button" className="cq-mask-again" onClick={onHide} aria-label="隐藏" title="重新隐藏这件作品">
    <EyeOff aria-hidden="true" size={15}/><span>隐藏</span><b>R18</b>
  </button>;
}
