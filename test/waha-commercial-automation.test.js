import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { formatPayload } from '../src/waha.js';
import { createWahaCommercialAutomation, decryptWahaRecipient, encryptWahaRecipient, sanitizeWahaCommercialIntent } from '../src/waha-commercial-automation.js';

const secret='test-secret-at-least-32-characters-long';
const now=Date.parse('2026-12-02T12:00:00Z');
const lines={
 forp_01:{numberId:'forp_01',sessionName:'forp_braganca',expectedNumber:'5511914622444',profileId:'forp_01',connectionEnabled:true,automationEnabled:true,status:'WORKING'},
 forp_02:{numberId:'forp_02',sessionName:'forp_demais',expectedNumber:'5535988850459',profileId:'forp_02',connectionEnabled:true,automationEnabled:true,status:'WORKING'},
 forp_03:{numberId:'forp_03',sessionName:'forp_joanopolis',expectedNumber:'5511999903346',profileId:'forp_03',connectionEnabled:true,automationEnabled:true,status:'WORKING'},
};
function baseProfile(profileId){
 const branches={forp_01:['braganca'],forp_02:['cambui','monte_verde','camanducaia'],forp_03:['joanopolis']}[profileId];
 return {rows:[{branch_ids:branches,settings:{automationEnabled:true,days:['Mon','Tue','Wed','Thu','Fri'],start:'08:00',end:'17:00',busy:false,sessionTtlHours:24,maxSelectionAttempts:1}}]};
}
function configResult(numberId){const row=lines[numberId];return {rows:[{number_id:row.numberId,session_name:row.sessionName,expected_number:row.expectedNumber,profile_id:row.profileId,connection_enabled:row.connectionEnabled,automation_enabled:row.automationEnabled,status:row.status,display_number:row.expectedNumber,company_id:'forp',is_test:false}]};}
function incoming(id,from='5511999990000@c.us',body='oi',extra={}){return {id,from,fromMe:false,timestamp:String(now/1000),type:'text',body,hasMedia:false,...extra};}

test('criptografa destinatário da fila e detecta envelope adulterado',()=>{
 const encrypted=encryptWahaRecipient('5511999990000@c.us',secret);
 assert.notEqual(encrypted,'5511999990000@c.us');assert.equal(decryptWahaRecipient(encrypted,secret),'5511999990000@c.us');
 const parts=encrypted.split(':');const corrupted=(parts[4][0]==='A'?'B':'A')+parts[4].slice(1);assert.throws(()=>decryptWahaRecipient([...parts.slice(0,4),corrupted].join(':'),secret));
 assert.throws(()=>encryptWahaRecipient('123@g.us',secret));
});

test('sanitiza intent: reconhece menu, número e nome/trecho; descarta texto livre e mídia',()=>{
 assert.deepEqual(sanitizeWahaCommercialIntent(incoming('1','5511999990000@c.us','quero Cambuí'),'forp_02'),{type:'text',text:{body:'Cambuí'}});
 assert.deepEqual(sanitizeWahaCommercialIntent(incoming('2','5511999990000@c.us','quero unidade Monte Verde'),'forp_02'),{type:'text',text:{body:'Monte Verde'}});
 assert.deepEqual(sanitizeWahaCommercialIntent(incoming('3','5511999990000@c.us','MENU'),'forp_02'),{type:'text',text:{body:'menu'}});
 assert.deepEqual(sanitizeWahaCommercialIntent(incoming('4','5511999990000@c.us','meu nome é Maria e preciso de ajuda'),'forp_02'),{type:'text',text:{body:''}});
 assert.deepEqual(sanitizeWahaCommercialIntent(incoming('5','5511999990000@c.us','',{type:'image',hasMedia:true}),'forp_02'),{type:'image'});
});

test('enfileira somente se master e linha estão habilitados; persiste HMAC e intent mínimo',async()=>{
 const calls=[];
 const pool={query:async(sql,args)=>{
  calls.push([sql,args]);
  if(sql.includes('SELECT ws.number_id'))return configResult(args[0]);
  if(sql.includes('INSERT INTO connect_events'))return {rowCount:1};
  return {rowCount:0,rows:[]};
 }};
 const client={sendToSession:async()=> 'out-id'};
 const auto=createWahaCommercialAutomation({pool,client,secret,globalEnabled:true,now:()=>now,log:()=>{}});
 assert.equal(await auto.enqueue('forp_02',incoming('message-1','5511999990000@c.us','quero Cambuí')),true);
 const insert=calls.find(([sql])=>sql.includes('INSERT INTO connect_events'));
 assert.match(insert[0],/EXISTS \(SELECT 1 FROM connect_pilot_authorizations a WHERE a.number_id=ws.number_id AND a.revoked_at IS NULL\)/);
 assert.match(insert[1][1],/^[a-f0-9]{64}$/);assert.match(insert[1][2],/^[a-f0-9]{64}$/);
 assert.equal(decryptWahaRecipient(insert[1][3],secret),'5511999990000@c.us');
 assert.deepEqual(JSON.parse(insert[1][4]),{type:'text',text:{body:'Cambuí'}});
 assert.ok(!JSON.stringify(insert[1]).includes('5511999990000'));
 assert.ok(!JSON.stringify(insert[1]).includes('quero Cambuí'));
 const off=createWahaCommercialAutomation({pool,client,secret,globalEnabled:false,now:()=>now,log:()=>{}});
 assert.equal(await off.enqueue('forp_02',incoming('message-2')),false);
});

test('não enfileira sessão desativada, status diferente de WORKING, grupo ou timestamp antigo',async()=>{
 let status='WORKING',connection=true;
 const pool={query:async(sql,args)=>{
  if(sql.includes('SELECT ws.number_id')){const result=configResult(args[0]);result.rows[0].status=status;result.rows[0].connection_enabled=connection;return result;}
  if(sql.includes('INSERT INTO connect_events'))return {rowCount:1};
  return {rowCount:0,rows:[]};
 }};
 const auto=createWahaCommercialAutomation({pool,client:{sendToSession:async()=> 'x'},secret,globalEnabled:true,now:()=>now,log:()=>{}});
 assert.equal(await auto.enqueue('forp_02',incoming('group','123456789-123456@g.us')),false);
 assert.equal(await auto.enqueue('forp_02',incoming('old','5511999990000@c.us','oi',{timestamp:String((now-20*60*1000)/1000)})),false);
 connection=false;assert.equal(await auto.enqueue('forp_02',incoming('disabled')),false);
 connection=true;status='STOPPED';assert.equal(await auto.enqueue('forp_02',incoming('stopped')),false);
});

function workerFixture({numberId='forp_02',state=null,intent={type:'text',text:{body:''}},failSend=false,closures=[],noticeAlreadySent=false}={}){
 const row=lines[numberId],queries=[],sent=[],logs=[];let resultClaimed=false;
 const c={query:async(sql,args=[])=>{
  queries.push([sql,args]);
  if(sql.includes('pg_try_advisory_lock'))return {rows:[{locked:true}]};
  if(sql.includes('WITH candidate AS')){
   if(resultClaimed)return {rows:[]};resultClaimed=true;
   return {rows:[{number_id:numberId,message_hash:'a'.repeat(64),contact_hash:'b'.repeat(64),recipient:encryptWahaRecipient('5511999990000@c.us',secret),intent,occurred_at:new Date(now)}]};
  }
  if(sql.includes('SELECT ws.number_id'))return configResult(args[0]);
  if(sql.includes('FROM connect_profiles'))return baseProfile(args[0]);
  if(sql.includes('FROM connect_closures'))return {rows:closures.filter(c=>c.enabled&&c.startsOn<=args[0]&&c.endsOn>=args[0])};
  if(sql.includes('INSERT INTO connect_closure_notices'))return {rowCount:noticeAlreadySent?0:1};
  if(sql.includes('SELECT state,branch_id,attempts'))return {rows:state?[state]:[]};
  return {rowCount:1,rows:[]};
 },release:()=>{}};
 const client={sendToSession:async(...args)=>{sent.push(args);if(failSend)throw new Error('network timeout');return 'wamid.bot-message-987654321';}};
 const pool={query:async()=>({rowCount:0,rows:[]}),connect:async()=>c};
 const auto=createWahaCommercialAutomation({pool,client,secret,globalEnabled:true,now:()=>now,log:line=>logs.push(JSON.parse(line))});
 return {auto,queries,sent,logs};
}

test('worker envia menu pelo número regional e persiste MENU_PENDING antes do envio',async()=>{
 const f=workerFixture();assert.equal(await f.auto.tick(),true);assert.equal(f.sent.length,1);
 assert.equal(f.sent[0][0],'forp_demais');assert.equal(f.sent[0][1],'5511999990000@c.us');assert.equal(f.sent[0][2],'5535988850459');
 assert.match(f.sent[0][3].interactive.body.text,/Cambuí/);assert.match(f.sent[0][3].interactive.body.text,/Monte Verde/);assert.match(f.sent[0][3].interactive.body.text,/Camanducaia/);
 const save=f.queries.find(([sql])=>sql.includes('INSERT INTO connect_sessions'));
 assert.equal(save[1][2],'MENU_PENDING');assert.ok(save);
 assert.ok(f.queries.some(([sql])=>sql.includes('INSERT INTO connect_waha_outbound')));
 assert.match(f.queries.find(([sql])=>sql.includes('WITH candidate AS'))[0],/EXISTS \(SELECT 1 FROM connect_pilot_authorizations a WHERE a.number_id=ws.number_id AND a.revoked_at IS NULL\)/);
});

test('worker faz confirmação de unidade por frase e persiste HANDOFF; números diretos não exibem menu',async()=>{
 const regional=workerFixture({intent:{type:'text',text:{body:'Monte Verde'}} ,state:{state:'MENU_PENDING',attempts:0,branch_id:null}});
 await regional.auto.tick();assert.equal(regional.sent.length,1);assert.match(regional.sent[0][3].text.body,/Monte Verde/);
 assert.equal(regional.queries.find(([sql])=>sql.includes('INSERT INTO connect_sessions'))[1][2],'HUMAN_HANDOFF');
 const direct=workerFixture({numberId:'forp_01'});await direct.auto.tick();assert.equal(direct.sent.length,1);assert.match(direct.sent[0][3].text.body,/Bragança Paulista/);assert.doesNotMatch(direct.sent[0][3].text.body,/1 — Cambuí/);
});

test('worker trata mídia inicial sem persistir conteúdo e entrega handoff para a unidade direta',async()=>{
 const f=workerFixture({numberId:'forp_03',intent:{type:'image'}});await f.auto.tick();assert.equal(f.sent.length,1);assert.match(f.sent[0][3].text.body,/Joanópolis/);
 assert.ok(!JSON.stringify(f.queries).includes('caption privada'));
});

test('worker não responde após handoff; MENU reinicia somente o perfil regional',async()=>{
 const handoff=workerFixture({state:{state:'HUMAN_HANDOFF',attempts:0,branch_id:'monte_verde'}});
 await handoff.auto.tick();assert.equal(handoff.sent.length,0);
 const restart=workerFixture({state:{state:'HUMAN_HANDOFF',attempts:0,branch_id:'monte_verde'},intent:{type:'text',text:{body:'menu'}}});
 await restart.auto.tick();assert.equal(restart.sent.length,1);assert.match(restart.sent[0][3].interactive.body.text,/Cambuí/);
 const paused=workerFixture({state:{state:'PAUSED',attempts:0,branch_id:null},intent:{type:'text',text:{body:'menu'}}});
 await paused.auto.tick();assert.equal(paused.sent.length,0);
});

test('resultado de envio incerto não repete saudação e preserva estado',async()=>{
 const f=workerFixture({failSend:true});await f.auto.tick();assert.equal(f.sent.length,1);
 assert.ok(f.queries.some(([sql,args])=>sql.includes('INSERT INTO connect_sessions')&&args[2]==='MENU_PENDING'));
 assert.ok(f.queries.some(([sql,args])=>sql.includes('SET status=$3')&&args[2]==='uncertain'));
});

test('mensagem própria do atendente assume conversa; eco do bot é ignorado por hash',async()=>{
 const calls=[];const pool={query:async(sql,args)=>{
  calls.push([sql,args]);
  if(sql.includes('DELETE FROM connect_waha_outbound'))return {rowCount:0,rows:[]};
  if(sql.includes('SELECT ws.number_id'))return configResult(args[0]);
  if(sql.includes('FROM connect_profiles'))return baseProfile(args[0]);
  return {rowCount:1,rows:[]};
 }};
 const auto=createWahaCommercialAutomation({pool,client:{sendToSession:async()=> 'x'},secret,globalEnabled:true,now:()=>now,log:()=>{}});
 assert.equal(await auto.handleOwnMessage('forp_02',{id:'human-out',fromMe:true,to:'5511999990000@c.us'}),true);
 assert.ok(calls.some(([sql])=>sql.includes('INSERT INTO connect_sessions')&&sql.includes('HUMAN_HANDOFF')));
 const echoPool={query:async(sql)=>sql.includes('DELETE FROM connect_waha_outbound')?{rowCount:1,rows:[{contact_hash:'hash'}]}:{rows:[]}};
 const echo=createWahaCommercialAutomation({pool:echoPool,client:{sendToSession:async()=> 'x'},secret,globalEnabled:true,now:()=>now,log:()=>{}});
 assert.equal(await echo.handleOwnMessage('forp_02',{id:'bot-out',fromMe:true,to:'5511999990000@c.us'}),true);
});

test('eco fromMe do menu e reconhecido por HMAC de conteudo mesmo antes do retorno do sendText',async()=>{
 const timeline=[];let auto,pendingContentHash;let insertedStates=[];
 const contactHash=createHmac('sha256',secret).update('waha:commercial:forp_02:contact:5511999990000@c.us').digest('hex');
 const connection={query:async(sql,args=[])=>{
  timeline.push({where:'connection',sql,args});
  if(sql.includes('pg_try_advisory_lock'))return {rows:[{locked:true}]};
  if(sql.includes('WITH candidate AS'))return {rows:[{number_id:'forp_02',message_hash:'d'.repeat(64),contact_hash:contactHash,recipient:encryptWahaRecipient('5511999990000@c.us',secret),intent:{type:'text',text:{body:''}},occurred_at:new Date(now)}]};
  if(sql.includes('SELECT ws.number_id'))return configResult(args[0]);
  if(sql.includes('FROM connect_profiles'))return baseProfile(args[0]);
  if(sql.includes('SELECT state,branch_id,attempts'))return {rows:[]};
  if(sql.includes('INSERT INTO connect_sessions'))insertedStates.push(args[2]);
  if(sql.includes('INSERT INTO connect_waha_outbound')&&sql.includes('content_hash'))pendingContentHash=args[3];
  return {rowCount:1,rows:[]};
 },release:()=>{}};
 const pool={connect:async()=>connection,query:async(sql,args=[])=>{
  timeline.push({where:'pool',sql,args});
  if(sql.includes('DELETE FROM connect_waha_outbound WHERE event_hash'))return {rowCount:0,rows:[]};
  if(sql.includes('WITH candidate AS')&&sql.includes('content_hash')){
   assert.equal(args[2],pendingContentHash);
   return {rowCount:1,rows:[{contact_hash:args[1]}]};
  }
  return {rowCount:0,rows:[]};
 }};
 const client={sendToSession:async(session,chatId,expected,payload)=>{
  timeline.push({where:'send'});
  assert.equal(session,'forp_demais');
  assert.equal(await auto.handleOwnMessage('forp_02',{id:'early-bot-echo',fromMe:true,to:chatId,body:formatPayload(payload)}),true);
  return 'bot-message-id';
 }};
 auto=createWahaCommercialAutomation({pool,client,secret,globalEnabled:true,now:()=>now,log:()=>{}});
 assert.equal(await auto.tick(),true);
 const markerIndex=timeline.findIndex(x=>x.where==='connection'&&x.sql.includes('INSERT INTO connect_waha_outbound')&&x.sql.includes('content_hash'));
 const sendIndex=timeline.findIndex(x=>x.where==='send');
 assert.ok(markerIndex>=0&&markerIndex<sendIndex,'marker de eco deve ser persistido antes do envio');
 assert.deepEqual(insertedStates,['MENU_PENDING'],'o eco antecipado do menu não pode transformar a conversa em handoff humano');
});

test('mensagem fromMe com source=api nunca é tratada como atendente humano',async()=>{
 const calls=[];
 const pool={query:async(sql,args=[])=>{calls.push([sql,args]);return {rowCount:0,rows:[]};}};
 const auto=createWahaCommercialAutomation({pool,client:{sendToSession:async()=> 'x'},secret,globalEnabled:true,now:()=>now,log:()=>{}});
 assert.equal(await auto.handleOwnMessage('forp_02',{id:'api-other-tool',fromMe:true,to:'5511999990000@c.us',source:'api',body:'mensagem enviada via API'}),true);
 assert.equal(calls.some(([sql])=>sql.includes('INSERT INTO connect_sessions')),false);
});

test('fromMe source=app continua sendo takeover mesmo se o texto coincide com marcador pendente',async()=>{
 const calls=[];
 const pool={query:async(sql,args=[])=>{
  calls.push([sql,args]);
  if(sql.includes('DELETE FROM connect_waha_outbound WHERE event_hash'))return {rowCount:0,rows:[]};
  if(sql.includes('WITH candidate AS')&&sql.includes('content_hash'))throw new Error('mensagem do aplicativo não deve casar com eco da API');
  if(sql.includes('SELECT ws.number_id'))return configResult(args[0]);
  if(sql.includes('FROM connect_profiles'))return baseProfile(args[0]);
  return {rowCount:1,rows:[]};
 }};
 const auto=createWahaCommercialAutomation({pool,client:{sendToSession:async()=> 'x'},secret,globalEnabled:true,now:()=>now,log:()=>{}});
 assert.equal(await auto.handleOwnMessage('forp_02',{id:'staff-app-message',fromMe:true,to:'5511999990000@c.us',source:'app',body:'texto igual ao menu'}),true);
 assert.ok(calls.some(([sql])=>sql.includes('INSERT INTO connect_sessions')&&sql.includes('HUMAN_HANDOFF')));
});

test('worker comercial consulta exceções, respeita unidade e deduplica aviso em handoff',async()=>{
 const closures=[{scope:'mg',startsOn:'2026-12-02',endsOn:'2026-12-02',enabled:true,message:'Feriado mineiro'},{scope:'cambui',startsOn:'2026-12-02',endsOn:'2026-12-02',enabled:true,message:'Cambuí: manutenção'}];
 const first=workerFixture({closures});await first.auto.tick();assert.match(first.sent[0][3].interactive.body.text,/alteração no funcionamento/);
 const choice=workerFixture({closures,state:{state:'MENU_PENDING',attempts:0},intent:{type:'text',text:{body:'1'}}});await choice.auto.tick();assert.match(choice.sent[0][3].text.body,/Cambuí: manutenção/);assert.doesNotMatch(choice.sent[0][3].text.body,/Feriado mineiro/);assert.ok(choice.queries.some(([q,a])=>q.includes('INSERT INTO connect_closure_notices')&&a[0]==='forp_02'&&a[2]==='cambui'));
 const old=workerFixture({closures,state:{state:'HUMAN_HANDOFF',branch_id:'monte_verde'}});await old.auto.tick();assert.match(old.sent[0][3].text.body,/Feriado mineiro/);
 const repeated=workerFixture({closures,state:{state:'HUMAN_HANDOFF',branch_id:'monte_verde'},noticeAlreadySent:true});await repeated.auto.tick();assert.equal(repeated.sent.length,0);
 const direct=workerFixture({closures,numberId:'forp_01'});await direct.auto.tick();assert.doesNotMatch(direct.sent[0][3].text.body,/Feriado mineiro|manutenção/);
 const paused=workerFixture({closures,state:{state:'PAUSED',branch_id:'cambui'}});await paused.auto.tick();assert.equal(paused.sent.length,0);
});
