// Builds a private read-only suggestion. Does not reserve, send, approve,
// or start a challenge. The existing command still verifies the live squad.
export function makeClanCupChallengeDraft({cup,progress,scrimmage,fail}){
 if([cup?.currentCaptainEntry,progress?.read,scrimmage?.read,scrimmage?.mutate,fail].some(fn=>typeof fn!=='function'))
  throw TypeError('clan_cup_draft_configuration');
 function read(identify){
  const entry=cup.currentCaptainEntry(identify);
  if(!entry)return null;
  const challenge=scrimmage.read(identify);
  if(!challenge?.clan||challenge.clan.role!=='owner'||challenge.clan.tag!==entry.tag||challenge.challenge||
     ![entry.captain,entry.teammate].every(name=>challenge.roster.some(player=>player.name===name)))return null;
  const {rounds}=progress.read(identify);
  const playable=rounds.filter(r=>r.state==='awaiting'&&!r.expired&&r.teams.includes(entry.tag)&&r.teams.every(t=>t!==null));
  if(playable.length!==1)return null;
  const g=playable[0];
  return {game:g.game,opponentTag:g.teams.find(tag=>tag!==entry.tag),captain:entry.captain,teammate:entry.teammate};
 }
 function send(identify,{game,opponentTag}){
  if(!['1','2','3'].includes(game)||typeof opponentTag!=='string'||!/^[A-Z0-9]{2,6}$/.test(opponentTag))
   return fail(400,'invalid_request');
  const current=read(identify);
  if(!current||String(current.game)!==game||current.opponentTag!==opponentTag)
   return fail(409,'clan_cup_draft_unavailable');
  // No await between draft revalidation and the existing same-process
  // SQLite command, which independently validates identity and roster.
  return scrimmage.mutate('create',identify,{opponentTag,first:current.captain,second:current.teammate});
 }
 return Object.freeze({read,send});
}
