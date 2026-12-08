import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {projectQueueRetryReadback as project} from './queue-retry-readback-model.mjs';

if(process.argv.length!==3||process.argv[2]!=='--owned-ui-only')throw Error('owned_readback_mock_opt_in_required');
const pending=retryDue=>({state:'pending',retryDue});
const unknown={state:'unknown'}, settled={state:'settled'}, blocked={state:'blocked',reason:'invalid_award_contract'};
const command={result:'unknown'}, existing={result:'accepted',readback:'existing_receipt'};
const samples={
 committed:{initial:project({command:{result:'accepted',readback:'committed_now'},currentEvent:pending(true)})},
 recorded:{initial:project({command:existing,currentEvent:blocked})},
 settled:{initial:project({command:{result:'rejected',reason:'already_settled'},currentEvent:settled})},
 notBlocked:{initial:project({command:{result:'rejected',reason:'not_blocked'},currentEvent:pending(false)})},
 lost:{loss:true,initial:project({command,currentEvent:unknown}),readback:project({command:existing,currentEvent:pending(false)})},
 unknown:{initial:project({command,currentEvent:pending(true)})},
};
const module='export const samples=Object.freeze('+JSON.stringify(samples)+');\n';
const assets=new Map([['/', ['text/html; charset=utf-8','index.html']],
 ['/style.css',['text/css; charset=utf-8','style.css']],
 ['/browser.js',['text/javascript; charset=utf-8','browser.js']]]);
const csp="default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";
const answer=(res,status,type,body)=>{res.writeHead(status,{
 'Content-Type':type,'Cache-Control':'no-store','Content-Security-Policy':csp,'X-Content-Type-Options':'nosniff',
 'Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow'
});res.end(body);};
const app=createServer(async(req,res)=>{
 if(req.method!=='GET')return answer(res,405,'text/plain','Read-only fixture');
 if(req.url==='/samples.js')return answer(res,200,'text/javascript; charset=utf-8',module);
 if(req.url==='/favicon.ico')return answer(res,204,'text/plain','');
 const entry=assets.get(req.url);
 if(!entry)return answer(res,404,'text/plain','Not found');
 return answer(res,200,entry[0],await readFile(new URL(entry[1],import.meta.url)));
});
app.listen(0,'127.0.0.1',()=>console.log(app.address().port));
process.once('SIGTERM',()=>{app.closeAllConnections();app.close();});
