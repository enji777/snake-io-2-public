import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {createAccounts} from './accounts.mjs';
import {CLAN_INVITE_LIMIT,CLAN_INVITE_TTL,CLAN_MEMBER_LIMIT} from './clans-sqlite.mjs';

async function boot(t,opts){
  const adapter=createAccounts(opts);
  const server=createServer(async(req,res)=>{
    if(!await adapter.handle(req,res)){res.writeHead(404);res.end();}
  });
  const ready=once(server,'listening');
  server.listen(0,'127.0.0.1');
  await ready;
  let closed=false;
  async function close(){
    if(closed)return;
    closed=true;
    await new Promise(resolve=>server.close(resolve));
    adapter.close();
  }
  t.after(close);
  const origin='http://127.0.0.1:'+server.address().port;
  const call=async(path,{player,body,raw,headers={}}={})=>{
    const post=body!==undefined||raw!==undefined;
    const response=await fetch(origin+'/api/account/'+path,{method:post?'POST':'GET',
      headers:{...(post?{origin,'content-type':'application/json'}:{}),
        ...(player?{cookie:player.cookie,'x-snake-account-id':String(player.id)}:{}),...headers},
      body:post?(raw??JSON.stringify(body)):undefined,signal:AbortSignal.timeout(6000),
    });
    return {status:response.status,body:await response.json(),cookie:response.headers.get('set-cookie'),
      accountId:response.headers.get('x-snake-account-id'),cache:response.headers.get('cache-control')};
  };
  const register=async username=>{
    const r=await call('register',{body:{username,password:'clan-local-fixture-pass'}});
    assert.equal(r.status,201);
    return {cookie:r.cookie.split(';')[0],id:r.body.id};
  };
  return {call,register,close};
}
function error(result,status,code){
  assert.equal(result.status,status,JSON.stringify(result.body));
  assert.deepEqual(result.body,{error:code});
}

test('clans are absent and run no schema on an ordinary account database',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'snake-clan-disabled-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const dbPath=join(dir,'synthetic.sqlite');
  const app=await boot(t,{dbPath});
  const player=await app.register('OrdinaryGuest');
  error(await app.call('clan',{player}),404,'route_not_found');
  error(await app.call('clan',{player,body:{name:'Cold Clan',tag:'CC'}}),404,'route_not_found');
  await app.close();
  const inspector=new DatabaseSync(dbPath,{readOnly:true});
  try{assert.deepEqual(inspector.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'clan%'").all(),[]);}
  finally{inspector.close();}
});

test('owner creates, invites by username, member joins/leaves, and persisted roles survive restart',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'snake-clan-active-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const opts={dbPath:join(dir,'synthetic.sqlite'),clansEnabled:true};
  const app=await boot(t,opts),owner=await app.register('ClanOwner'),mate=await app.register('ClanMate');
  const third=await app.register('ClanVisitor');
  error(await app.call('clan'),401,'login_required');
  error(await app.call('clan',{player:owner,body:{name:'Ice Crew',tag:'ice'},headers:{origin:'https://else.invalid'}}),403,'origin_rejected');
  error(await app.call('clan',{player:owner,body:{name:'Ice Crew',tag:'ice'},headers:{origin:''}}),403,'origin_rejected');
  error(await app.call('clan',{player:owner,body:{name:'Ice Crew',tag:'ice'},headers:{'x-snake-account-id':String(mate.id)}}),409,'clan_account_changed');
  error(await app.call('clan',{headers:{cookie:owner.cookie},body:{name:'Ice Crew',tag:'ice'}}),409,'clan_account_changed');
  error(await app.call('clan',{player:owner,raw:'{"name":"Ice Crew","name":"Other","tag":"ice"}'}),400,'invalid_request');
  error(await app.call('clan',{player:owner,body:{name:'<Ice Crew>',tag:'ice'}}),400,'invalid_clan_name');
  error(await app.call('clan',{player:owner,body:{name:'Ice Crew',tag:'🧊'}}),400,'invalid_clan_tag');
  const created=await app.call('clan',{player:owner,body:{name:' Арктика  Север ',tag:'ice'}});
  assert.equal(created.status,201);assert.equal(created.accountId,String(owner.id));assert.equal(created.cache,'no-store');
  assert.deepEqual(created.body,{clan:{name:'Арктика Север',tag:'ICE',role:'owner',members:[{name:'ClanOwner',role:'owner'}]},invites:[]});
  error(await app.call('clan',{player:third,body:{name:'арктика север',tag:'ice2'}}),409,'clan_exists');
  error(await app.call('clan',{player:third,body:{name:'Another clan',tag:'ice'}}),409,'clan_exists');
  error(await app.call('clan/invite',{player:mate,body:{username:'ClanVisitor'}}),403,'clan_owner_required');
  error(await app.call('clan/invite',{player:owner,body:{username:'NoSuchPlayer'}}),409,'clan_invite_unavailable');
  assert.equal((await app.call('clan/invite',{player:owner,body:{username:'clanmate'}})).status,200);
  assert.equal((await app.call('clan/invite',{player:owner,body:{username:'ClanMate'}})).status,200);
  const invited=(await app.call('clan',{player:mate})).body;
  assert.equal(invited.clan,null);assert.equal(invited.invites.length,1);
  const [{id,name,tag}]=invited.invites;
  assert.deepEqual({name,tag},{name:'Арктика Север',tag:'ICE'});
  error(await app.call('clan/accept',{player:third,body:{id}}),409,'clan_invite_expired');
  assert.deepEqual((await app.call('clan',{player:third})).body,{clan:null,invites:[]});
  const accepted=await app.call('clan/accept',{player:mate,body:{id}});
  assert.equal(accepted.status,200);assert.equal(accepted.accountId,String(mate.id));
  const members=[{name:'ClanOwner',role:'owner'},{name:'ClanMate',role:'member'}];
  assert.deepEqual(accepted.body,{clan:{name:'Арктика Север',tag:'ICE',role:'member',members},invites:[]});
  error(await app.call('clan/accept',{player:mate,body:{id}}),409,'already_in_clan');
  error(await app.call('clan/leave',{player:owner,body:{tag:'ICE'}}),409,'clan_owner_cannot_leave');
  error(await app.call('clan/invite',{player:mate,body:{username:'ClanVisitor'}}),403,'clan_owner_required');
  await app.close();
  const fresh=await boot(t,opts);
  assert.deepEqual((await fresh.call('clan',{player:mate})).body,accepted.body);
  assert.deepEqual((await fresh.call('clan',{player:owner})).body.clan.members,members);
  error(await fresh.call('clan/leave',{player:mate,body:{tag:'OTHER'}}),409,'clan_membership_changed');
  assert.deepEqual((await fresh.call('clan',{player:mate})).body.clan.members,members);
  assert.deepEqual((await fresh.call('clan/leave',{player:mate,body:{tag:'ICE'}})).body,{clan:null,invites:[]});
  assert.deepEqual((await fresh.call('clan',{player:owner})).body.clan.members,members.slice(0,1));
  assert.equal((await fresh.call('me',{player:mate})).body.balance,100);
});

test('expired invitations are hidden, and competing accepts produce only one membership',async t=>{
  let now=Date.now();
  const app=await boot(t,{clansEnabled:true,now:()=>now});
  const first=await app.register('FirstOwner'),second=await app.register('SecondOwner'),player=await app.register('OnlyMember');
  for(const [owner,name,tag] of [[first,'First Team','F12'],[second,'Second Team','S12']]){
    assert.equal((await app.call('clan',{player:owner,body:{name,tag}})).status,201);
    assert.equal((await app.call('clan/invite',{player:owner,body:{username:'OnlyMember'}})).status,200);
  }
  const old=(await app.call('clan',{player})).body.invites;
  assert.equal(old.length,2);
  now+=CLAN_INVITE_TTL;
  assert.deepEqual((await app.call('clan',{player})).body,{clan:null,invites:[]});
  error(await app.call('clan/accept',{player,body:{id:old[0].id}}),409,'clan_invite_expired');
  for(const owner of [first,second])assert.equal((await app.call('clan/invite',{player:owner,body:{username:'OnlyMember'}})).status,200);
  const invites=(await app.call('clan',{player})).body.invites;
  assert.equal(invites.length,2);
  assert.ok(invites.every(({id})=>old.every(v=>v.id!==id)));
  const both=await Promise.all(invites.map(({id})=>app.call('clan/accept',{player,body:{id}})));
  assert.deepEqual(both.map(v=>v.status).sort(),[200,409]);
  assert.equal(both.find(v=>v.status===409).body.error,'already_in_clan');
  const rosterSizes=await Promise.all([first,second].map(async h=>(await app.call('clan',{player:h})).body.clan.members.length));
  assert.deepEqual(rosterSizes.sort(),[1,2]);
});

test('active invitation and roster caps cannot be exceeded by normal owner and recipient flows',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'snake-clan-cap-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const dbPath=join(dir,'synthetic.sqlite');
  const app=await boot(t,{dbPath,clansEnabled:true});
  const owner=await app.register('CapOwner'),guest=await app.register('CapGuest');
  assert.equal((await app.call('clan',{player:owner,body:{name:'Limited Team',tag:'LIMIT'}})).status,201);
  const fixture=new DatabaseSync(dbPath);
  t.after(()=>fixture.close());
  const synthetic=fixture.prepare(`
    INSERT INTO accounts(name,name_key,salt,verifier,balance,created_at) VALUES(?,?,'unused','unused',100,?)
  `);
  const seed=[];
  for(let i=0;i<CLAN_MEMBER_LIMIT;i++){
    const name='Synthetic'+i;
    seed.push({id:Number(synthetic.run(name,name.toLowerCase(),Date.now()).lastInsertRowid),name});
  }
  for(const name of ['CapGuest',...seed.slice(0,CLAN_INVITE_LIMIT-1).map(x=>x.name)]){
    assert.equal((await app.call('clan/invite',{player:owner,body:{username:name}})).status,200);
  }
  error(await app.call('clan/invite',{player:owner,body:{username:seed[CLAN_INVITE_LIMIT-1].name}}),409,'clan_invite_unavailable');
  const {id:clanId}=fixture.prepare('SELECT id FROM clans_v1 WHERE tag=?').get('LIMIT');
  const seedMember=fixture.prepare('INSERT INTO clan_members_v1(account_id,clan_id,joined_at) VALUES(?,?,?)');
  for(const {id} of seed.slice(0,CLAN_MEMBER_LIMIT-1))seedMember.run(id,clanId,Date.now());
  const [{id}]=(await app.call('clan',{player:guest})).body.invites;
  error(await app.call('clan/accept',{player:guest,body:{id}}),409,'clan_full');
  assert.deepEqual((await app.call('clan',{player:guest})).body.invites.map(invite=>invite.id),[id]);
  const projection=(await app.call('clan',{player:owner})).body;
  assert.equal(projection.clan.members.length,CLAN_MEMBER_LIMIT);
  assert.deepEqual(projection.clan.members[0],{name:'CapOwner',role:'owner'});
  assert.equal((await app.call('me',{player:guest})).body.balance,100);
});

test('roster controls: only one owner transfer commits, removal is scoped, roles survive restart',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'snake-clan-roster-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const opts={dbPath:join(dir,'synthetic.sqlite'),clansEnabled:true};
  const app=await boot(t,opts);
  const former=await app.register('FirstLead'),left=await app.register('LeftMate');
  const right=await app.register('RightMate'),outside=await app.register('OutsideLead');
  const tag='ROST';
  assert.equal((await app.call('clan',{player:former,body:{name:'Roster Clan',tag}})).status,201);
  assert.equal((await app.call('clan',{player:outside,body:{name:'Other Clan',tag:'OTHER'}})).status,201);
  for(const [member,username] of [[left,'LeftMate'],[right,'RightMate']]){
    assert.equal((await app.call('clan/invite',{player:former,body:{username}})).status,200);
    const [{id}]=(await app.call('clan',{player:member})).body.invites;
    assert.equal((await app.call('clan/accept',{player:member,body:{id}})).status,200);
  }
  for(const action of ['transfer','remove']){
    const path='clan/'+action;
    const send=(player,username,expected=tag)=>app.call(path,{player,body:{tag:expected,username}});
    error(await send(left,'RightMate'),403,'clan_owner_required');
    error(await send(former,'LeftMate','OTHER'),409,'clan_membership_changed');
    error(await send(former,'LeftMate','rost'),400,'invalid_request');
    error(await send(former,'firstlead'),400,'invalid_request');
    error(await send(former,'Left Mate'),400,'invalid_request');
    error(await send(former,'OutsideLead'),409,'clan_membership_changed');
    error(await send(former,'NoSuchPlayer'),409,'clan_membership_changed');
  }
  error(await app.call('clan/remove',{player:former,body:{tag,username:'LeftMate',accountId:left.id}}),400,'invalid_request');
  const results=await Promise.all([
    app.call('clan/transfer',{player:former,body:{tag,username:'leftmate'}}),
    app.call('clan/transfer',{player:former,body:{tag,username:'RightMate'}}),
  ]);
  assert.deepEqual(results.map(x=>x.status).sort(),[200,403]);
  assert.deepEqual(results.find(x=>x.status===403).body,{error:'clan_owner_required'});
  const selected=results[0].status===200?0:1;
  const winner=[left,right][selected],winnerName=['LeftMate','RightMate'][selected];
  const removed=[right,left][selected],removedName=['RightMate','LeftMate'][selected];
  const formerProjection=results[selected].body.clan;
  assert.equal(formerProjection.role,'member');
  assert.equal(formerProjection.members.length,3);
  assert.deepEqual(formerProjection.members[0],{name:winnerName,role:'owner'});
  assert.deepEqual(formerProjection.members.find(m=>m.name==='FirstLead'),{name:'FirstLead',role:'member'});
  error(await app.call('clan/remove',{player:former,body:{tag,username:removedName}}),403,'clan_owner_required');
  const removal=await app.call('clan/remove',{player:winner,body:{tag,username:removedName}});
  assert.equal(removal.status,200);
  const kept=[{name:winnerName,role:'owner'},{name:'FirstLead',role:'member'}];
  assert.deepEqual(removal.body,{clan:{name:'Roster Clan',tag,role:'owner',members:kept},invites:[]});
  error(await app.call('clan/remove',{player:winner,body:{tag,username:removedName}}),409,'clan_membership_changed');
  assert.deepEqual((await app.call('clan',{player:removed})).body,{clan:null,invites:[]});
  assert.equal((await app.call('clan',{player:outside})).body.clan.tag,'OTHER');
  await app.close();

  const fresh=await boot(t,opts);
  assert.deepEqual((await fresh.call('clan',{player:winner})).body,removal.body);
  const formerView=(await fresh.call('clan',{player:former})).body.clan;
  assert.equal(formerView.role,'member');
  assert.deepEqual(formerView.members,kept);
  assert.deepEqual((await fresh.call('clan',{player:removed})).body,{clan:null,invites:[]});
  for(const player of [former,winner,removed,outside]){
    assert.equal((await fresh.call('me',{player})).body.balance,100);
  }
});
