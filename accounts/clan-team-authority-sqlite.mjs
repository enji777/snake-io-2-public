const safe=id=>Number.isSafeInteger(id)&&id>0;

/** Return the stored challenge's four seats only to a currently bound
 * player. This projection stays server-internal: account IDs are not sent
 * to either team. This is a read, not consent or a game reservation. */
export function makeSqliteClanTeamRoster(db,{now=Date.now}={}){
 const row=db.prepare(`
   SELECT c.id,c.expires_at,c.proposer_clan,c.challenged_clan,
     x.side,x.position,x.account_id,x.account_name
   FROM clan_scrimmage_v1 c
   JOIN clan_scrimmage_slot_v1 mine ON mine.challenge_id=c.id AND mine.account_id=?
   JOIN clans_v1 a ON a.id=c.proposer_clan AND a.owner_id=c.proposer_leader
   JOIN clans_v1 b ON b.id=c.challenged_clan AND b.owner_id=c.challenged_leader
   JOIN clan_scrimmage_hold_v1 ah ON ah.challenge_id=c.id AND ah.clan_id=a.id
   JOIN clan_scrimmage_hold_v1 bh ON bh.challenge_id=c.id AND bh.clan_id=b.id
   JOIN clan_scrimmage_slot_v1 x ON x.challenge_id=c.id
   JOIN accounts who ON who.id=x.account_id AND who.name=x.account_name
   JOIN clan_members_v1 m ON m.account_id=x.account_id AND m.joined_at=x.joined_at
      AND m.clan_id=CASE x.side WHEN 'proposer' THEN a.id WHEN 'challenged' THEN b.id END
   JOIN clan_scrimmage_member_stamp_v1 incarnation ON incarnation.account_id=x.account_id
      AND incarnation.clan_id=m.clan_id AND incarnation.stamp=x.membership_stamp
   WHERE c.state='ready' AND c.expires_at>? AND c.accepted_at IS NOT NULL
   ORDER BY CASE x.side WHEN 'proposer' THEN 0 ELSE 1 END,x.position
   LIMIT 5
 `);
 const name=value=>[...value.replace(/[\p{Cc}\p{Cf}]/gu,'').trim()].slice(0,18).join('');
 return accountId=>{
  if(!safe(accountId))return null;
  const at=now();
  if(!Number.isSafeInteger(at)||at<0)return null;
  const rows=row.all(accountId,at);
  if(rows.length!==4||!rows.every((r,i)=>r.id===rows[0].id&&r.expires_at===rows[0].expires_at&&
    r.side===(i<2?'proposer':'challenged')&&r.position===i%2&&safe(r.account_id)&&name(r.account_name)))
   return null;
  const first=rows[0];
  const roster=entries=>Object.freeze(entries.map(r=>Object.freeze({accountId:r.account_id,nick:name(r.account_name)})));
  return Object.freeze({challengeId:first.id,expiresAt:first.expires_at,teams:Object.freeze([
    Object.freeze({clanId:first.proposer_clan,players:roster(rows.slice(0,2))}),
    Object.freeze({clanId:first.challenged_clan,players:roster(rows.slice(2))}),
  ])});
 };
}
