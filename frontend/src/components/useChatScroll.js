import { useLayoutEffect, useRef } from "react";

export const atEnd = node => node.scrollHeight - node.clientHeight - node.scrollTop <= 8;

function followLatest(node, pin) {
  if (pin.current === null || !node?.clientHeight) return;
  node.scrollTop = node.scrollHeight;
  pin.current = node.scrollTop;
}

export function useChatScroll(log, selected, hasTurns, lastPicture) {
  // null means the reader left the bottom. Keep the exact offset of a
  // programmatic scroll: its event can arrive after another composer resize.
  const pin = useRef(0);
  useLayoutEffect(() => {
    const node = log.current;
    if (!node) return;
    if(!lastPicture||pin.current!==null)pin.current = node.scrollTop;
    const track = () => {
      if (!node.clientHeight || node.scrollTop === pin.current) return;
      pin.current = atEnd(node) ? node.scrollTop : null;
    };
    const resize = new ResizeObserver(() => followLatest(node, pin));
    resize.observe(node);
    // The image blob can arrive after its parent has finished rendering.
    // Following the article also covers changes inside a fixed-height log.
    if(lastPicture&&node.lastElementChild)resize.observe(node.lastElementChild);
    node.addEventListener("scroll", track, {passive:true});
    return () => {
      resize.disconnect();
      node.removeEventListener("scroll", track);
    };
  }, [log, selected, hasTurns, lastPicture]);
  // The queue, toolbar and attachments can change the viewport between two
  // streaming updates. Pin on the same commit, before the browser emits the
  // scroll event from clamping the previous, taller conversation.
  useLayoutEffect(() => {
    followLatest(log.current, pin);
  });
}
