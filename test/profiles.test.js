import {test} from 'node:test';
import assert from 'node:assert/strict';
import {confirmedRoutes,makeProfile,decideProfile,profileOpen,validateSettings,loadProfile,normalizeDestinationPhone,updateBranchDestinations} from '../src/profiles.js';
import {sanitizeIntent} from '../src/persistence.js';
const profile=(id,settings={})=>makeProfile(id,Object.keys(confirmedRoutes).filter(k=>confirmedRoutes[k]===id),settings,id==='forp_02'?{cambui:'3588850459'}:id==='forp_01'?{braganca:'5511914622444'}:{joanopolis:'5511999903346'});
const text=body=>({type:'text',text:{body}});
const click=id=>({type:'interactive',interactive:{type:'list_reply',list_reply:{id}}});
test('saudação direta para 2444 e 3346, sem menu nem repetição',()=>{
 for(const [id,name,branch] of [['forp_01','Bragança Paulista','braganca'],['forp_03','Joanópolis','joanopolis']]){
  const p=profile(id);for(const open of [true,false]){
   const plan=decideProfile(text('oi'),null,p,open);
   assert.equal(plan.branch,branch);assert.equal(plan.payload.type,'text');assert.equal(plan.routeStatus,'same_number');assert.match(plan.payload.text.body,new RegExp(name));assert.equal(plan.payload.text.body.includes('fora do expediente'),!open);assert.doesNotMatch(plan.payload.text.body,/wa\.me/);assert.equal(decideProfile(text('mais'),plan.next,p,open),null);
  }
 }
});
test('0459 mostra apenas as três unidades mineiras e mantém a conversa',()=>{
 const p=profile('forp_02');for(const open of [true,false]){
  const first=decideProfile(text('oi'),null,p,open);assert.equal(first.next,'menu');
  assert.deepEqual(first.payload.interactive.action.sections[0].rows.map(r=>r.id),['monte_verde','camanducaia','cambui']);
  for(const [i,b] of p.branches.entries()){
   for(const msg of [click(b.id),sanitizeIntent(text(String(i+1))),text(b.name)]){
    const plan=decideProfile(msg,'menu',p,open);assert.equal(plan.branch,b.id);assert.match(plan.payload.text.body,new RegExp(b.name));assert.equal(plan.payload.text.body.includes('fora do expediente'),!open);
    if(b.id==='cambui'){assert.equal(plan.routeStatus,'link_offered');assert.match(plan.payload.text.body,/https:\/\/wa\.me\/553588850459\?text=/);assert.match(plan.payload.text.body,/nova conversa com a unidade/);}
    else{assert.equal(plan.routeStatus,'destination_pending');assert.match(plan.payload.text.body,/número exclusivo de WhatsApp desta unidade ainda está sendo confirmado/);assert.doesNotMatch(plan.payload.text.body,/wa\.me/);}
   }
  }
  assert.equal(decideProfile(click('braganca'),'menu',p,open).next,'reminded');assert.equal(decideProfile(text('5'),'reminded',p,open),null);assert.equal(decideProfile(text('MENU'),'handoff',p,open).next,'menu');
 }
});
test('horário configurável, minuto exato, fuso, dias e espera manual',()=>{
 const s=validateSettings({days:['Mon'],start:'08:30',end:'16:15',busy:true,messages:{directOpen:'Bem-vindo à {unidade}.'}});
 assert.equal(profileOpen(new Date('2026-11-30T11:29:00Z'),s),false);assert.equal(profileOpen(new Date('2026-11-30T11:30:00Z'),s),true);assert.equal(profileOpen(new Date('2026-11-30T19:15:00Z'),s),false);assert.equal(profileOpen(new Date('2026-12-01T13:00:00Z'),s),false);
 const p=profile('forp_01',s);assert.match(decideProfile(text('oi'),null,p,true).payload.text.body,/Bem-vindo à Bragança Paulista.*\n\nNossa equipe está em atendimento/s);assert.doesNotMatch(decideProfile(text('oi'),null,p,false).payload.text.body,/está em atendimento no momento/);
 assert.doesNotMatch(decideProfile(text('oi'),null,profile('forp_01'),true).payload.text.body,/está em atendimento no momento/);
});
test('configuração inválida falha fechada e perfil carregado do banco',async()=>{
 for(const bad of [{start:'25:00'},{days:[]},{end:'07:00'},{busy:'true'},{messages:{menuOpen:'{invalid}'}},{messages:{prompt:'x'.repeat(701)}}])assert.throws(()=>validateSettings(bad));
 const mock={query:async(q,args)=>{assert.deepEqual(args,['forp_03']);return {rows:[{branch_ids:['joanopolis'],branch_destinations:{joanopolis:'5511999903346'},settings:{start:'09:00'}}]};}};
 const p=await loadProfile(mock,'forp_03');assert.equal(p.settings.start,'09:00');assert.equal(p.branches[0].id,'joanopolis');assert.throws(()=>makeProfile('forp_03',[]));
});

test('normaliza destino nacional, inclui codigo do Brasil e rejeita telefones invalidos',()=>{
 assert.equal(normalizeDestinationPhone('3588850459'),'553588850459');
 assert.equal(normalizeDestinationPhone('+55 (35) 8885-0459'),'553588850459');
 assert.equal(normalizeDestinationPhone('5511914622444'),'5511914622444');
 assert.equal(normalizeDestinationPhone(''),null);
 for(const value of ['12345','abc','5500000000000','551234567'])assert.throws(()=>normalizeDestinationPhone(value));
});
test('atualiza destinos individuais no banco de forma atomica e permite limpar numero pendente',async()=>{
 const calls=[];const pool={connect:async()=>({query:async(q,args=[])=>{calls.push([q,args]);return {rowCount:1}},release:()=>{}})};
 const result=await updateBranchDestinations(pool,{cambui:'3588850459',monte_verde:null});
 assert.deepEqual(result,[{id:'cambui',phone:'553588850459'},{id:'monte_verde',phone:null}]);
 assert.deepEqual(calls.filter(([q])=>q.startsWith('UPDATE')).map(([,a])=>a),[['cambui','553588850459'],['monte_verde',null]]);
 assert.equal(calls.at(-1)[0],'COMMIT');
 await assert.rejects(()=>updateBranchDestinations(pool,{unidade_inexistente:'11999999999'}));
});
