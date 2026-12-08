import {makeAccountExportProjector} from './account-export-projection.mjs';

const MAX_BYTES=32*1024;
const filename='snake-account-export-v1.json';

/**
 * Private, synchronous formatting boundary after explicit password reauth.
 * Inputs and readGrant have the same trusted in-process contract as the
 * projector. This function is not a request handler, auth adapter, file
 * writer, or authorization to expose a download.
 */
export function makeAccountExportAttachment(options){
 const project=makeAccountExportProjector(options);
 return function formatOwnExport(input){
  try{
   const body=Buffer.from(JSON.stringify(project(input)),'utf8');
   if(body.length<1||body.length>MAX_BYTES)throw new Error('account_export_unavailable');
   return Object.freeze({filename,headers:Object.freeze({
    'Content-Type':'application/json; charset=utf-8',
    'Content-Disposition':'attachment; filename="'+filename+'"',
    'Content-Length':String(body.length),
    'Cache-Control':'no-store',
    'X-Content-Type-Options':'nosniff',
   }),body});
  }catch{throw new Error('account_export_unavailable');}
 };
}
