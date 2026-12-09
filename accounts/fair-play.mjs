// Честный подсчёт для таблицы лидеров, опыта и заданий.
// Итоги матчей и выплаты за матч не меняются: правила применяются только при подсчёте.
//  - победа считается, если в матче был соперник и победитель съел хотя бы 5 еды;
//  - не больше 3 засчитанных побед в день над одним и тем же составом соперников
//    (два своих аккаунта друг против друга больше не дают бесконечных побед);
//  - 10 опыта за участие — только если съел хоть что-то (не «отстоял» матч в углу);
//  - не больше 1500 опыта в сутки (UTC).
export const FAIR=Object.freeze({minWinScore:5,winsPerOpponentPerDay:3,dailyXpCap:1500});

const day=t=>new Date(t).toISOString().slice(0,10);

// Строки по аккаунтам одного итога: {userId,time,arena,score,place,players,opponents}.
export function seatRows(final){
  const ranking=Array.isArray(final?.ranking)?final.ranking:[];
  const accountBySeat=new Map((Array.isArray(final?.awards)?final.awards:[])
    .filter(a=>a&&a.seat!=null&&Number.isSafeInteger(a.userId)).map(a=>[a.seat,a.userId]));
  const rows=[];
  for(const [seat,userId] of accountBySeat){
    const own=ranking.find(r=>r.id===seat);
    if(!own)continue; // старые итоги без привязки места
    const opponents=ranking.filter(r=>r.id!==seat)
      .map(r=>accountBySeat.has(r.id)?'a'+accountBySeat.get(r.id):'g').sort().join(',');
    rows.push({userId,time:Number(final.time),arena:final.arena,score:Number(own.score)||0,
      place:Number(own.rank),players:ranking.length,opponents});
  }
  return rows;
}

// Строки одного аккаунта в порядке времени → отметки win/active по правилам.
export function countRows(rows){
  const perDay=new Map();
  return [...rows].sort((a,b)=>a.time-b.time).map(r=>{
    let win=r.place===1&&r.players>=2&&r.score>=FAIR.minWinScore;
    if(win){
      const key=day(r.time)+'|'+r.opponents;
      const n=(perDay.get(key)??0)+1;
      perDay.set(key,n);
      if(n>FAIR.winsPerOpponentPerDay)win=false;
    }
    return {...r,win,active:r.score>=1};
  });
}

export const matchXp=r=>(r.active?10:0)+r.score+(r.win?25:0);

export function totalXp(counted){
  const perDay=new Map();let total=0;
  for(const r of counted){
    const key=day(r.time),used=perDay.get(key)??0;
    const add=Math.max(0,Math.min(matchXp(r),FAIR.dailyXpCap-used));
    perDay.set(key,used+add);total+=add;
  }
  return total;
}

// finals: [{time,arena,ranking,awards}] → Map(userId → {matches,wins,best,food})
export function fairTable(finals,include=()=>true){
  const byUser=new Map();
  for(const final of finals)for(const row of seatRows(final)){
    if(!byUser.has(row.userId))byUser.set(row.userId,[]);
    byUser.get(row.userId).push(row);
  }
  const table=new Map();
  for(const [userId,rows] of byUser){
    const counted=countRows(rows).filter(include);
    if(!counted.length)continue;
    table.set(userId,{matches:counted.length,wins:counted.filter(r=>r.win).length,
      best:counted.reduce((m,r)=>Math.max(m,r.score),0),food:counted.reduce((s,r)=>s+r.score,0)});
  }
  return table;
}
