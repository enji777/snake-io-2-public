const HEX64=value=>typeof value==='string'&&value.length===64&&!/[^0-9a-f]/.test(value);
const account=value=>Number.isSafeInteger(value)&&value>0;
const declined=()=>({status:'denied'});
const unknowable=()=>Error('recovery_receipt_unconfirmed');

export function makeRecoveryBridgeClient({fetch,readPanelIdentity}){
 const same=(selected,current)=>selected.accountId===current.accountId&&selected.epoch===current.epoch;
 async function call(path,post){
  const options={cache:'no-store',credentials:'same-origin',mode:'same-origin',redirect:'error',referrerPolicy:'no-referrer'};
  const timer=new AbortController();
  options.signal=timer.signal;
  if(post)Object.assign(options,{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':post.proof},body:JSON.stringify(post.fields)});
  const timeout=setTimeout(()=>timer.abort(),6000);
  try{
   const response=await fetch('/api/account/recovery/'+path,options);
   const body=await response.json();
   if(!response.ok){
    if(response.status===429&&body?.error==='try_later')return {failure:{status:'busy'}};
    if(response.status===400&&body?.error==='invalid_request')return {failure:{status:'invalid'}};
    if((response.status===401&&['login_required','recovery_denied'].includes(body?.error))||
       (response.status===403&&['csrf_rejected','origin_rejected'].includes(body?.error))||
       (response.status===409&&body?.error==='recovery_account_changed'))
     return {failure:declined()};
    throw unknowable();
   }
   return {status:response.status,body};
  }finally{clearTimeout(timeout);}
 }
 async function start(kind,fields){
  const selected=readPanelIdentity(),issuing=kind==='generate';
  if(issuing?!account(selected.accountId):selected.accountId!==null)return declined();
  const bootstrap=issuing?'issue-csrf':'redeem-csrf';
  const review=await call(bootstrap);
  if(review.failure)return review.failure;
  const proof=review.body?.csrfToken;
  if(review.status!==200||!HEX64(proof))throw unknowable();
  if(!same(selected,readPanelIdentity())||(issuing&&review.body.accountId!==selected.accountId))return declined();
  const result=await call(kind,{proof,fields});
  if(result.failure)return result.failure;
  if(!same(selected,readPanelIdentity()))throw unknowable();
  if(!issuing){
   if(result.status!==200||result.body?.ok!==true)throw unknowable();
   return {status:'changed'};
  }
  if(result.status!==201||!Array.isArray(result.body?.codes))throw unknowable();
  // A different session for the same account may have appeared after POST
  // completed. Never expose a committed batch to that new browser context.
  const confirm=await call(bootstrap);
  if(confirm.failure||confirm.status!==200||confirm.body?.accountId!==selected.accountId||
    confirm.body?.csrfToken!==proof||!same(selected,readPanelIdentity()))throw unknowable();
  return {status:'issued',codes:result.body.codes};
 }
 return {
  issue:({currentPassword})=>start('generate',{currentPassword}),
  redeem:({username,code,newPassword})=>start('redeem',{username,code,newPassword}),
 };
}
