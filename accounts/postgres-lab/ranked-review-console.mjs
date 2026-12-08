import {pathToFileURL} from 'node:url';
import {makeRankedReviewOps} from './ranked-review-ops.mjs';

const choices=new Set(['reviewed_no_change','needs_escalation']);
const casePattern=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const databasePattern=/^snake_ranked_ops_[a-z0-9_]{1,40}$/;
const operatorPattern=/^snake_review_[a-z0-9_]{1,35}$/;
const usage='Локальный разбор рейтинга: list [1–50] или resolve CASE_ID reviewed_no_change|needs_escalation --confirm';
const help=()=>({usage,
 environment:['SNAKE_REVIEW_PG_PORT','SNAKE_REVIEW_PG_DATABASE','SNAKE_REVIEW_PG_USER','SNAKE_REVIEW_PG_PASSWORD'],
 scope:'Только 127.0.0.1 и отдельная локальная база snake_ranked_ops_…; не меняет результат, рейтинг или баланс.'});
const fail=code=>{throw Error(code);};

export function parseRankedReviewConsole(argv,env){
 if(argv.length===1&&['--help','-h'].includes(argv[0]))return {help:help()};
 let command;
 if(argv[0]==='list'&&argv.length<=2&&/^(?:[1-9]|[1-4][0-9]|50)$/.test(argv[1]??'20'))
  command={kind:'list',limit:Number(argv[1]??'20')};
 else if(argv[0]==='resolve'&&argv.length===4&&casePattern.test(argv[1])&&choices.has(argv[2])&&argv[3]==='--confirm')
  command={kind:'resolve',caseId:argv[1],decision:argv[2]};
 else fail('ranked_review_usage');
 const port=Number(env.SNAKE_REVIEW_PG_PORT),database=env.SNAKE_REVIEW_PG_DATABASE,user=env.SNAKE_REVIEW_PG_USER,
  password=env.SNAKE_REVIEW_PG_PASSWORD;
 if(!/^[1-9][0-9]{0,4}$/.test(env.SNAKE_REVIEW_PG_PORT??'')||port>65535||
   !databasePattern.test(database??'')||!operatorPattern.test(user??'')||user==='snake_review_operator'||
   typeof password!=='string'||!password||password.length>512||
   env.SNAKE_REVIEW_PG_HOST&&env.SNAKE_REVIEW_PG_HOST!=='127.0.0.1')
  fail('ranked_review_local_config_required');
 return {command,connection:{host:'127.0.0.1',port,database,user,password,ssl:false,
  connectionTimeoutMillis:3000,statement_timeout:5000,application_name:'snake_ranked_review_console'}};
}
export async function engageRankedReviewConsole(argv,env,open=async options=>{
 const {Client}=await import('pg');
 const client=new Client(options);await client.connect();return client;
}){
 const parsed=parseRankedReviewConsole(argv,env);
 if(parsed.help)return parsed.help;
 const client=await open(parsed.connection);
 try{
  // Fail closed on the connected DB, not only the requested config.
  const asserted=(await client.query(
   `SELECT host(inet_server_addr())='127.0.0.1' AS local,
      current_database()=$1 AS database, session_user::text=$2 AS operator`,
   [parsed.connection.database,parsed.connection.user])).rows[0];
  if(asserted?.local!==true||asserted.database!==true||asserted.operator!==true)
   fail('ranked_review_local_config_required');
  const ops=makeRankedReviewOps(client);
  const c=parsed.command;
  return c.kind==='list'?await ops.list({limit:c.limit}):await ops.resolve(c.caseId,c.decision);
 }finally{await client.end();}
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 try{console.log(JSON.stringify(await engageRankedReviewConsole(process.argv.slice(2),process.env)));}
 catch(error){
  const messages={
   ranked_review_usage:usage,
   ranked_review_local_config_required:'Укажи параметры отдельной локальной БД и именного оператора. Используй --help.',
   ranked_review_operator_required:'У этой роли нет прав на разбор матчей.',
   ranked_review_resolution_conflict:'У обращения уже другое зафиксированное решение.',
   ranked_review_case_unavailable:'Обращение не найдено или недоступно.',
  };
  console.error(messages[error?.message]??'Не удалось завершить операцию разбора. Секреты и параметры подключения не выводятся.');
  process.exitCode=1;
 }
}
