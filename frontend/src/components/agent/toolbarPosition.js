// Anchor to the button, independent of the height of expanding or async content.
export function toolbarPosition(box,viewport,width,align){
  const {offsetLeft:x=0,offsetTop:y=0,width:w,height:h}=viewport;
  const gap=8,size=Math.max(1,Math.min(width,w-2*gap));
  const left=align==="left"?box.left:box.right-size;
  const end=Math.min(box.top-gap,y+h-gap),start=Math.max(box.bottom+gap,y+gap);
  const above=end-y-gap,below=y+h-gap-start;
  // Prefer opening up. Near the top, leave room for several usable rows below.
  const up=above>=200||above>=below;
  const cramped=Math.max(above,below)<80;
  return {
    width:size+"px",
    left:Math.max(x+gap,Math.min(left,x+w-size-gap))+"px",
    top:cramped?(y+gap)+"px":up?"auto":start+"px",
    bottom:!cramped&&up?"calc(100% - "+end+"px)":"auto",
    maxHeight:Math.max(1,cramped?h-2*gap:up?above:below)+"px",
  };
}
