// A late announcement must wait for an already requested tour, even while its
// lazy component loads. Only the owning workspace can release the reservation.
const listeners=new Set();
let current;
export const guideBusy=()=>Boolean(current);
export const ownsGuide=claim=>current===claim;
export function watchGuide(change){
  listeners.add(change);
  return ()=>listeners.delete(change);
}
export function reserveGuide(claim){
  if(current)return current===claim;
  current=claim;
  listeners.forEach(notify=>notify());
  return true;
}
export function releaseGuide(claim){
  if(!ownsGuide(claim))return;
  current=undefined;
  listeners.forEach(notify=>notify());
}
