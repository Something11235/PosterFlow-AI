// The accepted job belongs to its account and task, not to the mounted
// composer. Switching website sections shouldn't cancel or restart the job.
const flights=new Map();
const listeners=new Set();
// Only the in-memory queue needs this verdict. A reload never starts work.
const outcomes=new Map();
export function productionOutcome(owner,id){return outcomes.get(key(owner,id));}
const key=(owner,id)=>JSON.stringify([owner,id]);
const notify=()=>{for(const f of listeners)f();};
export function observePictures(fn){
  listeners.add(fn);
  return ()=>listeners.delete(fn);
}
export function pictureProgress(owner,id){
  return flights.get(key(owner,id))?.message||"";
}
export function pausePicture(owner,id){
  flights.get(key(owner,id))?.control.abort("pause");
}
export function stopGeneration(owner,id){
  const flight=flights.get(key(owner,id));
  if(!flight||flight.control.signal.aborted)return;
  flight.message="正在停止…";
  flight.control.abort("stop");
  notify();
}
export function trackPicture(owner,id,control,message,run){
  const slot=key(owner,id);
  if(flights.has(slot))return flights.get(slot).promise;
  const item={message,control};
  const progress=text=>{
    if(control.signal.aborted||!text||item.message===text)return;
    item.message=text;
    notify();
  };
  flights.set(slot,item);
  outcomes.delete(slot);
  item.promise=Promise.resolve().then(()=>run(progress)).then(row=>{
    outcomes.set(slot,row?.status==="completed"&&!control.signal.aborted?"completed":"held");
    return row;
  },error=>{
    outcomes.set(slot,"held");
    throw error;
  }).finally(()=>{
    if(outcomes.size>128)outcomes.delete(outcomes.keys().next().value);
    flights.delete(slot);
    notify();
  });
  notify();
  return item.promise;
}
