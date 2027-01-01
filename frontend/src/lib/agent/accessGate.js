// A launch is an in-memory link between a user gesture and the exact new
// record it saved. Neither an imported task nor a history entry can launch.
const grants=new WeakMap();
export function accessTicket(owner,row){
  const ticket={};
  grants.set(ticket,{owner,row,snapshot:JSON.stringify(row)});
  return ticket;
}
export function consumeAccess(ticket,owner,row){
  const grant=grants.get(ticket);
  if(!grant)return false;
  grants.delete(ticket);
  return grant.owner===owner&&grant.row===row&&grant.snapshot===JSON.stringify(row)&&
    row.status==="ready"&&!row.approved&&!row.archiveOnly&&row.steps.every(s=>!s.dispatched&&!s.receipt);
}
