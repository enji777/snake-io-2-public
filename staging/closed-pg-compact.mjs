const capabilities=new WeakMap();

// Only the explicit closed PostgreSQL launcher constructs this capability.
// Even there, requests need the gate's current request-local mark.
export function makeClosedPgCompactToken(origin,gateAccepted){
 const token=Object.freeze({});
 capabilities.set(token,{origin,allows:req=>{
  const headers=req.headersDistinct;
  return req.method==='GET'&&req.socket.localAddress==='127.0.0.1'&&req.socket.remoteAddress==='127.0.0.1'&&
   headers.host?.length===1&&req.headers.host===origin.host&&
   (headers.origin?.length??0)<=1&&(req.headers.origin===undefined||req.headers.origin===origin.origin)&&
   (headers['sec-fetch-site']?.length??0)<=1&&[undefined,'same-origin','none'].includes(req.headers['sec-fetch-site'])&&
   (headers['x-snake-snapshot']?.length??0)<=1&&gateAccepted(req)===true;
 }});
 return token;
}

export function closedPgCompactRequest(config){
 const capability=capabilities.get(config?.closedPgCompactToken);
 if(!capability||config.secureCookies!==true||config.temporaryAccounts===true||config.accounts==null||
   config.publicOrigin!==capability.origin.origin||typeof config.requestGate!=='function')return null;
 return capability.allows;
}
