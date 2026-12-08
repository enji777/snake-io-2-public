import {observeRecoveryPanelIdentity,recoveryPanelIdentity} from './panel.js';
import {mountRecovery} from './recovery-ui.mjs';
import {makeRecoveryBridgeClient} from './recovery-bridge-client.mjs';

if(document.documentElement.hasAttribute('data-account-recovery-ui')){
 const client=makeRecoveryBridgeClient({fetch:window.fetch.bind(window),readPanelIdentity:recoveryPanelIdentity});
 let transitioning=false;
 const ui=mountRecovery({document,window,getAccountId:()=>transitioning?undefined:recoveryPanelIdentity().accountId,...client});
 observeRecoveryPanelIdentity(()=>{
  // Invalidate a pending modal even if a deliberate relog reused the same ID.
  transitioning=true;
  try{ui?.sync();}finally{transitioning=false;}
  ui?.sync();
 });
}
