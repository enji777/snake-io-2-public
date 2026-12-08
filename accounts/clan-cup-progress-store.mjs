const integer=value=>Number.isSafeInteger(value)&&value>=0;
const id=value=>integer(value)&&value>0;
const tag=x=>typeof x==='string'&&/^[A-Z0-9]{2,6}$/.test(x);
const sides=['amber','mint'];
const colors=['#f6ac63','#7df0b6'];
const bad=()=>{throw Error('clan_cup_progress_incoherent');};
const keys=(x,fields)=>x&&typeof x==='object'&&!Array.isArray(x)&&
 Object.keys(x).length===fields.length&&fields.every(k=>Object.hasOwn(x,k));

function outcome(row){
 if(row.state==='aborted'&&row.result_json===null)return {cause:'aborted',winnerEntry:null};
 if(row.state!=='finished'||typeof row.result_json!=='string')return bad();
 let r;
 try{r=JSON.parse(row.result_json);}catch{return bad();}
 if(!keys(r,['cause','winner','teams'])||r.cause!=='time'||!Array.isArray(r.teams)||r.teams.length!==2||
    !r.teams.every((v,i)=>keys(v,['team','color','score'])&&v.team===sides[i]&&v.color===colors[i]&&integer(v.score)))
  return bad();
 const [a,b]=r.teams.map(x=>x.score);
 if(a===b)return r.winner===null?{cause:'draw',winnerEntry:null}:bad();
 const index=a>b?0:1;
 return r.winner===sides[index]?{cause:'time',winnerEntry:index===0?row.amber_entry:row.mint_entry}:bad();
}

// Read a consistent public-safe bracket from the same owned database as the
// game receipt. IDs and scores are checked internally and never projected.
export function makeSqliteClanCupProgressStore(db,{fail,versionedAttempts=false,windows}={}){
 if(typeof fail!=='function')throw TypeError('clan_cup_progress_configuration');
 const exists=db.prepare('SELECT 1 FROM accounts WHERE id=?');
 const entries=db.prepare('SELECT entry_order,clan_id,tag,captain_id,teammate_id FROM clan_cup_entry_v1 ORDER BY entry_order LIMIT 5');
 const bindings=versionedAttempts?`(SELECT b.* FROM clan_cup_attempt_v2 b
   JOIN clan_cup_attempt_head_v2 h ON h.game=b.game AND h.attempt=b.attempt)`:'clan_cup_binding_v1';
 const receipts=versionedAttempts?'clan_cup_attempt_receipt_v2':'clan_cup_advancement_v1';
 const joinAttempt=versionedAttempts?' AND a.attempt=x.attempt':'';
 const bracket=db.prepare(`
  SELECT b.*,x.challenge_id AS bound_challenge,x.amber_entry,x.mint_entry,x.match_serial,x.bound_at,
    m.serial,m.challenge_id AS match_challenge,m.state,m.started_at,m.played_at,m.result_json,
    a.game AS advancement,a.match_serial AS advancement_match,a.winner_entry,a.cause,a.settled_at
  FROM clan_cup_bracket_v1 b
  LEFT JOIN ${bindings} x ON x.game=b.game
  LEFT JOIN clan_team_match_v1 m ON m.serial=x.match_serial
  LEFT JOIN ${receipts} a ON a.game=b.game${joinAttempt} ORDER BY b.game LIMIT 4`);
 const seats=db.prepare(`SELECT account_id,clan_id,team,position FROM clan_team_match_seat_v1
  WHERE match_serial=? ORDER BY CASE team WHEN 'amber' THEN 0 ELSE 1 END,position LIMIT 5`);
 function show(){
  const rows=bracket.all();
  if(!rows.length)return {rounds:[]};
  const raw=entries.all(),byId=new Map(raw.map(e=>[e.entry_order,e]));
  if(rows.length!==3||raw.length!==4||new Set(raw.map(e=>e.tag)).size!==4||
     new Set(raw.map(e=>e.clan_id)).size!==4||
     new Set(raw.flatMap(e=>[e.captain_id,e.teammate_id])).size!==8||
     raw.some(e=>!tag(e.tag)||![e.entry_order,e.clan_id,e.captain_id,e.teammate_id].every(id)))return bad();
  const winners=[],now=windows?.now();
  const rounds=rows.map((row,index)=>{
   const game=index+1;
   const pair=game===3?[winners[0],winners[1]]:game===1?
     [raw[0].entry_order,raw[3].entry_order]:[raw[1].entry_order,raw[2].entry_order];
   if(row.game!==game||(game===3?
     row.left_from!==1||row.right_from!==2||row.left_entry!==null||row.right_entry!==null:
     row.left_from!==null||row.right_from!==null||row.left_entry!==pair[0]||row.right_entry!==pair[1]))return bad();
   let state='awaiting',winnerEntry=null;
   if(row.bound_challenge===null){
    if(row.advancement!==null)return bad();
   }else{
    if(!integer(row.bound_at)||row.amber_entry===row.mint_entry||
      ![row.amber_entry,row.mint_entry].every(e=>e!==null&&pair.includes(e)))return bad();
    if(row.match_serial===null){
     if(row.advancement!==null)return bad();
    }else{
     if(!id(row.serial)||row.serial!==row.match_serial||row.match_challenge!==row.bound_challenge||
        !integer(row.started_at)||row.started_at<row.bound_at)return bad();
     const got=seats.all(row.serial);
     if(got.length!==4||![row.amber_entry,row.mint_entry].every((entry,i)=>{
       const e=byId.get(entry),ids=[e.captain_id,e.teammate_id].sort((a,b)=>a-b);
       return ids.every((account,j)=>{const v=got[i*2+j];
        return v.account_id===account&&v.clan_id===e.clan_id&&v.team===sides[i]&&v.position===j;});
     }))return bad();
     if(row.state==='running'){
      if(row.advancement!==null||row.played_at!==null||row.result_json!==null)return bad();
      state='running';
     }else{
      const verified=outcome(row);
      if(row.advancement!==game||row.advancement_match!==row.serial||row.cause!==verified.cause||
         row.winner_entry!==verified.winnerEntry||row.settled_at!==row.played_at||
         !integer(row.played_at)||row.played_at<row.started_at)return bad();
      winnerEntry=verified.winnerEntry;
      state=verified.cause==='time'?'won':verified.cause;
     }
    }
   }
   winners.push(winnerEntry);
   const window=windows?.read(game,now);
   const scheduling=window?{deadlineAt:window.deadlineAt,
    expired:window.expired&&!['running','won'].includes(state)}:{};
   return {game,teams:pair.map(e=>e===null?null:byId.get(e).tag),state,winnerTag:winnerEntry===null?null:byId.get(winnerEntry).tag,...scheduling};
  });
  return {rounds};
 }
 function read(identify){
  db.exec('BEGIN');
  try{
   const accountId=typeof identify==='function'?identify():null;
   if(!id(accountId)||!exists.get(accountId))fail(401,'login_required');
   const value=show();db.exec('COMMIT');return value;
  }catch(error){db.exec('ROLLBACK');throw error;}
 }
 return Object.freeze({read});
}
