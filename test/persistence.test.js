import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createPersistentAutomation,sanitizeIntent,migrate,registerTest} from '../src/persistence.js';
import {createApp} from '../src/server.js';
const stamp=Date.parse('2026-11-26T13:00:00Z'), recipient='5511999990000';
const message=(extra={})=>({id:'wamid.test',from:recipient,timestamp:String(stamp/1000),type:'text',text:{body:'conteudo privado'},...extra});
test('minimiza dados persistidos e valida comandos',()=>{
 assert.deepEqual(sanitizeIntent(message()),{type:'text',text:{body:''}});
 assert.equal(sanitizeIntent(message({text:{body:'  MONTE VERDE '}})).text.body,'Monte Verde');
 assert.equal(sanitizeIntent(message({text:{body:'MENU'}})).text.body,'menu');
 assert.deepEqual(sanitizeIntent({type:'document',document:{id:'privado'}}),{type:'document'});
 assert.equal(sanitizeIntent({type:'interactive',interactive:{type:'list_reply'}}).interactive.list_reply.id,'');
});

test('migration 006 atualiza o fluxo para atendimento na mesma conversa sem reaplicar destinos antigos',async()=>{
 const executed=[];const c={query:async(sql)=>{executed.push(sql);return {rowCount:1,rows:[]};},release:()=>{}};
 await migrate({connect:async()=>c});
 const all=executed.join('\n');
 assert.match(all,/006_in_chat_unit_selection|menuOpen/);
 assert.match(all,/007_conversation_controls|attempts smallint/);
 assert.match(all,/015_correct_forp_numbers/);assert.match(all,/013_closure_calendar/);assert.match(all,/014_closure_times/);assert.match(all,/start_time text NOT NULL DEFAULT '00:00'/);assert.match(all,/end_time text NOT NULL DEFAULT '24:00'/);assert.match(all,/CREATE TABLE IF NOT EXISTS connect_closure_notices/);
 assert.match(all,/008_multi_number_foundation|connect_waha_sessions/);
 assert.match(all,/forp_braganca/);
 assert.match(all,/forp_demais/);
 assert.match(all,/forp_joanopolis/);
 assert.match(all,/connection_enabled, automation_enabled, status/);
 assert.match(all,/010_single_line_pilot|connect_waha_single_active_pilot/);
 assert.match(all,/011_pilot_authorizations|connect_pilot_authorizations/);
 assert.match(all,/012_waha_session_monitoring|connect_waha_session_events/);
 assert.match(all,/false, false, 'NOT_CONFIGURED'/);
 assert.match(all,/Você continuará nesta mesma conversa/);
 assert.match(all,/UPDATE connect_branches SET destination_phone = NULL/);
 assert.doesNotMatch(all,/COALESCE\(destination_phone,CASE/);
 assert.ok(executed.some(x=>x==='COMMIT'));
});

test('fila persistente: aceita somente origem e destinatário permitidos; hashes e parâmetros',async()=>{
 const calls=[]; const pool={query:async(...args)=>{calls.push(args);return {rowCount:calls.length===1?1:0}}};
 const a=createPersistentAutomation({pool,phoneId:'123',wabaId:'456',testRecipients:[recipient],secret:'test-secret',now:()=>stamp,send:async()=>{throw Error('not used')},log:()=>{}});
 assert.equal(await a.enqueue('456',{phone_number_id:'999'},message()),false);assert.equal(await a.enqueue('999',{phone_number_id:'123'},message()),false);assert.equal(await a.enqueue('456',{phone_number_id:'123'},message({from:'5511111111111'})),false);assert.equal(await a.enqueue('456',{phone_number_id:'123'},message()),true);assert.equal(await a.enqueue('456',{phone_number_id:'123'},message()),false);
 assert.equal(calls.length,2);assert.match(calls[0][0],/ON CONFLICT DO NOTHING/);assert.match(calls[0][1][2],/^[a-f0-9]{64}$/);assert.equal(calls[0][1][2],calls[1][1][2]);assert.ok(!JSON.stringify(calls).includes('conteudo privado'));
});
test('worker confirma envio e estado em uma transação; libera lock',async()=>{
 const queries=[],sent=[];let release;
 const c={query:async(sql,args)=>{queries.push([sql,args]);if(sql.includes('pg_try_advisory_lock'))return {rows:[{locked:true}]};if(sql.includes('RETURNING e.*'))return {rows:[{number_id:'meta_test',message_hash:'mh',contact_hash:'ch',recipient,intent:{type:'text',text:{body:'Cambuí'},testProfile:'forp_02'},occurred_at:new Date(stamp)}]};if(sql.startsWith('SELECT state'))return {rows:[{state:'menu'}]};if(sql.includes('FROM connect_profiles'))return {rows:[{branch_ids:['cambui','camanducaia','monte_verde'],settings:{}}]};return {rows:[]};},release:x=>{release=x}};
 const a=createPersistentAutomation({pool:{connect:async()=>c},phoneId:'123',wabaId:'456',testRecipients:[recipient],secret:'test',now:()=>stamp,send:async(...args)=>{sent.push(args);return 'wamid.test12345'},log:()=>{}});
 await a.tick();assert.equal(sent.length,1);assert.match(sent[0][2].text.body,/Cambuí/);assert.match(sent[0][2].text.body,/mesmo WhatsApp/);assert.doesNotMatch(sent[0][2].text.body,/wa\.me/);assert.ok(queries.some(([q,v])=>q.includes('INSERT INTO connect_sessions')&&v[3]==='cambui'));assert.ok(queries.some(([q])=>q==='COMMIT'));assert.ok(queries.some(([q])=>q.includes('pg_advisory_unlock')));assert.equal(release,false);
});
test('worker consulta perfil persistido e mantém a conversa no número de entrada',async()=>{
 const sent=[],queries=[];const c={query:async(sql,args)=>{queries.push([sql,args]);if(sql.includes('pg_try_advisory_lock'))return {rows:[{locked:true}]};if(sql.includes('RETURNING e.*'))return {rows:[{number_id:'meta_test',message_hash:'mh',contact_hash:'ch',recipient,intent:{type:'text',text:{body:'Cambuí'},testProfile:'forp_02'},occurred_at:new Date(stamp)}]};if(sql.startsWith('SELECT state'))return {rows:[{state:'menu'}]};if(sql.includes('FROM connect_profiles'))return {rows:[{branch_ids:['cambui','camanducaia','monte_verde'],settings:{}}]};return {rows:[]};},release:()=>{}};
 const a=createPersistentAutomation({pool:{connect:async()=>c},phoneId:'123',wabaId:'456',testRecipients:[recipient],secret:'test',now:()=>stamp,send:async(...args)=>{sent.push(args);return 'wamid.test12345'},log:()=>{}});
 await a.tick();assert.equal(sent.length,1);assert.equal(sent[0][0],'123');assert.equal(sent[0][1],recipient);assert.match(sent[0][2].text.body,/Cambuí/);assert.match(sent[0][2].text.body,/mesmo WhatsApp/);assert.doesNotMatch(sent[0][2].text.body,/wa\.me/);assert.ok(queries.some(([q,v])=>q.includes('INSERT INTO connect_sessions')&&v[3]==='cambui'));
});
test('health confirma banco ou retorna 503',async()=>{
 let fail=false;const s=createApp({verifyToken:'x',appSecret:'y',databaseCheck:async()=>{if(fail)throw Error('db')}});await new Promise(r=>s.listen(0,'127.0.0.1',r));try{const url=`http://127.0.0.1:${s.address().port}/health`;const ok=await fetch(url);assert.deepEqual(await ok.json(),{service:'40Hz Connect',status:'ok',phase:8,database:'ok'});fail=true;assert.equal((await fetch(url)).status,503);}finally{await new Promise(r=>s.close(r));}
});
// Opt-in only, disposable test database. Never run against the client's production database.
test('PostgreSQL real: migration, dedup, persistent unit selection and cleanup',{skip:!process.env.TEST_DATABASE_URL},async()=>{
 const {Pool}=await import('pg');const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL});const sent=[];
 try{await migrate(pool);
 const corrected=await pool.query(`SELECT n.id,n.display_number,w.expected_number,w.session_name,w.profile_id FROM connect_numbers n JOIN connect_waha_sessions w ON w.number_id=n.id WHERE n.id IN ('forp_01','forp_02','forp_03') ORDER BY n.id`);
 assert.deepEqual(corrected.rows.map(r=>[r.id,r.display_number,r.expected_number,r.session_name,r.profile_id]),[
 ['forp_01','5511999903346','5511999903346','forp_braganca','forp_01'],
 ['forp_02','5535988850459','5535988850459','forp_demais','forp_02'],
 ['forp_03','5511914622444','5511914622444','forp_joanopolis','forp_03']]);
 await migrate(pool); // Idempotence on subsequent startup.
 const second=await pool.query(`SELECT n.id,n.display_number,w.expected_number,w.session_name,w.profile_id FROM connect_numbers n JOIN connect_waha_sessions w ON w.number_id=n.id WHERE n.id IN ('forp_01','forp_02','forp_03') ORDER BY n.id`);
 assert.deepEqual(second.rows,corrected.rows);
 await registerTest(pool,{phoneId:'123',wabaId:'456'});const now=Date.now();const opts={pool,phoneId:'123',wabaId:'456',testRecipients:[recipient],secret:'integration-test',now:()=>now,send:async(...args)=>{sent.push(args);return 'wamid.integration'},log:()=>{}};
 const a=createPersistentAutomation(opts);const id=`integration-${now}`;const m=message({id,timestamp:String(Math.floor(now/1000))});assert.equal(await a.enqueue('456',{phone_number_id:'123'},m),true);assert.equal(await a.enqueue('456',{phone_number_id:'123'},m),false);await a.tick();assert.equal(sent.length,1);assert.match(sent[0][2].text.body,/1 — Cambuí/);
 const b=createPersistentAutomation(opts);await b.enqueue('456',{phone_number_id:'123'},message({id:id+'2',timestamp:m.timestamp,text:{body:'2'}}));await b.tick();assert.equal(sent.length,2);assert.match(sent[1][2].text.body,/Camanducaia/);assert.match(sent[1][2].text.body,/mesmo WhatsApp/);assert.doesNotMatch(sent[1][2].text.body,/wa\.me/);
 assert.equal((await pool.query("SELECT count(*)::int AS n FROM connect_numbers WHERE enabled=false AND id LIKE 'forp_%'")).rows[0].n,3);
 }finally{await pool.end();}
});
