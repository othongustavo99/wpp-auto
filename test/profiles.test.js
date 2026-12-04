import {test} from 'node:test';
import assert from 'node:assert/strict';
import {profileAssignments,makeProfile,decideProfile,profileOpen,validateSettings,loadProfile,branchOrder} from '../src/profiles.js';
import {sanitizeIntent} from '../src/persistence.js';
const profile=(id,settings={})=>makeProfile(id,profileAssignments[id],settings);
const text=body=>({type:'text',text:{body}});
const click=id=>({type:'interactive',interactive:{type:'list_reply',list_reply:{id}}});
test('saudação direta para 2444 e 3346, sem menu nem repetição',()=>{
 for(const [id,name,branch] of [['forp_01','Bragança Paulista','braganca'],['forp_03','Joanópolis','joanopolis']]){
  const p=profile(id);for(const open of [true,false]){
   const plan=decideProfile(text('oi'),null,p,open);
   assert.equal(plan.branch,branch);assert.equal(plan.next,'handoff');assert.equal(plan.payload.type,'text');
   assert.match(plan.payload.text.body,new RegExp(name));assert.equal(plan.payload.text.body.includes('fora do expediente'),!open);
   assert.doesNotMatch(plan.payload.text.body,/wa\.me|WhatsApp da unidade desejada|selecione uma unidade/i);
   assert.equal(decideProfile(text('mais'),plan.next,p,open),null);
   assert.equal(decideProfile(text('MENU'),plan.next,p,open),null,'números de atendimento direto não reabrem menus');
  }
 }
});
test('0459 mostra Cambuí, Monte Verde e Camanducaia nesta ordem e mantém a conversa',()=>{
 const p=profile('forp_02');assert.deepEqual(p.branches.map(b=>b.id),['cambui','monte_verde','camanducaia']);
 for(const open of [true,false]){
  const first=decideProfile(text('oi'),null,p,open);assert.equal(first.next,'menu');
  assert.match(first.payload.interactive.body.text,/Este número atende Cambuí, Monte Verde e Camanducaia/);
  assert.deepEqual(first.payload.interactive.action.sections[0].rows.map(r=>r.id),['cambui','monte_verde','camanducaia']);
  for(const [i,b] of p.branches.entries()){
   for(const msg of [click(b.id),sanitizeIntent(text(String(i+1))),text(b.name)]){
    const plan=decideProfile(msg,'menu',p,open);assert.equal(plan.branch,b.id);assert.equal(plan.next,'handoff');
    assert.match(plan.payload.text.body,new RegExp(b.name));assert.equal(plan.payload.text.body.includes('fora do expediente'),!open);
    assert.match(plan.payload.text.body,/mesmo WhatsApp/);
    assert.match(plan.payload.text.body,/informe seu nome, empresa e motivo do contato/);
    assert.doesNotMatch(plan.payload.text.body,/wa\.me|novo número|número exclusivo|redirecion|transfer/i);
    assert.equal(decideProfile(text('preciso de ajuda'),plan.next,p,open),null,'após a escolha, a equipe humana assume');
   }
  }
  assert.equal(decideProfile(click('braganca'),'menu',p,open).next,'reminded');
  assert.equal(decideProfile(text('5'),'reminded',p,open),null);
  assert.equal(decideProfile(text('MENU'),'handoff',p,open).next,'menu','MENU reinicia a escolha no número regional');
 }
});
test('horário configurável, minuto exato, fuso, dias e espera manual',()=>{
 const s=validateSettings({days:['Mon'],start:'08:30',end:'16:15',busy:true,messages:{directOpen:'Bem-vindo à {unidade}.'}});
 assert.equal(profileOpen(new Date('2026-11-30T11:29:00Z'),s),false);assert.equal(profileOpen(new Date('2026-11-30T11:30:00Z'),s),true);assert.equal(profileOpen(new Date('2026-11-30T19:15:00Z'),s),false);assert.equal(profileOpen(new Date('2026-12-01T13:00:00Z'),s),false);
 const p=profile('forp_01',s);assert.match(decideProfile(text('oi'),null,p,true).payload.text.body,/Bem-vindo à Bragança Paulista.*\n\nNossa equipe está em atendimento/s);assert.doesNotMatch(decideProfile(text('oi'),null,p,false).payload.text.body,/está em atendimento no momento/);
 assert.doesNotMatch(decideProfile(text('oi'),null,profile('forp_01'),true).payload.text.body,/está em atendimento no momento/);
});
test('limite de tentativas e expiração são configurações validadas do perfil',()=>{
 const settings=validateSettings({sessionTtlHours:36,maxSelectionAttempts:2});assert.equal(settings.sessionTtlHours,36);assert.equal(settings.maxSelectionAttempts,2);
 for(const bad of [{sessionTtlHours:0},{sessionTtlHours:169},{sessionTtlHours:1.5},{maxSelectionAttempts:-1},{maxSelectionAttempts:6}])assert.throws(()=>validateSettings(bad));
 const p=profile('forp_02',settings);const first=decideProfile(text('oi'),null,p,true);assert.equal(first.next,'menu');assert.equal(first.attempts,0);
 const once=decideProfile(text('x'),{state:'menu',attempts:0},p,true);assert.equal(once.next,'reminded');assert.equal(once.attempts,1);
 const twice=decideProfile(text('x'),{state:'reminded',attempts:1},p,true);assert.equal(twice.next,'reminded');assert.equal(twice.attempts,2);
 assert.equal(decideProfile(text('x'),{state:'reminded',attempts:2},p,true),null);
 assert.equal(decideProfile(text('1'),{state:'reminded',attempts:2},p,true).next,'handoff');
});
test('configuração inválida falha fechada e perfil carregado do banco',async()=>{
 for(const bad of [{start:'25:00'},{days:[]},{end:'07:00'},{busy:'true'},{messages:{menuOpen:'{invalid}'}},{messages:{prompt:'x'.repeat(701)}}])assert.throws(()=>validateSettings(bad));
 let query='';const mock={query:async(q,args)=>{query=q;assert.deepEqual(args,['forp_03']);return {rows:[{branch_ids:['joanopolis'],settings:{start:'09:00'}}]};}};
 const p=await loadProfile(mock,'forp_03');assert.equal(p.settings.start,'09:00');assert.equal(p.branches[0].id,'joanopolis');assert.doesNotMatch(query,/destination_phone/);assert.throws(()=>makeProfile('forp_03',[]));
});
test('ordem de atendimento documentada não contém destinos externos',()=>{
 assert.deepEqual(branchOrder,['cambui','monte_verde','camanducaia','braganca','joanopolis']);
 const p=profile('forp_02');for(const b of p.branches){const x=decideProfile(text('menu'),null,p,true);const y=decideProfile(text(String(p.branches.indexOf(b)+1)),'menu',p,true);assert.match(y.payload.text.body,new RegExp(b.name));assert.doesNotMatch(y.payload.text.body,/https?:\/\/|wa\.me/);}
});

test('reconhece unidades dentro de frases naturais e rejeita frases ambíguas',()=>{
 const p=profile('forp_02');
 for(const [phrase,branch] of [['quero Cambuí','cambui'],['atendimento em Monte Verde','monte_verde'],['preciso falar com Camanducaia, por favor','camanducaia'],['quero a unidade monteverde','monte_verde']]){
  const plan=decideProfile(text(phrase),'menu',p,true);assert.equal(plan.branch,branch);assert.equal(plan.next,'handoff');
 }
 assert.equal(decideProfile(text('Cambuí ou Monte Verde'),'menu',p,true).next,'reminded');
});

test('perfil exige exatamente as unidades oficiais, independentemente da ordem',()=>{
 for(const id of Object.keys(profileAssignments)){
  assert.doesNotThrow(()=>makeProfile(id,[...profileAssignments[id]].reverse()));
 }
 for(const ids of [['cambui'],['cambui','monte_verde','joanopolis'],['cambui','monte_verde','camanducaia','braganca'],['cambui','cambui','camanducaia']])assert.throws(()=>makeProfile('forp_02',ids));
 assert.throws(()=>makeProfile('forp_01',['joanopolis']));
});
