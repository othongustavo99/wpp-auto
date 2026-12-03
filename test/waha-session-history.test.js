import {test} from 'node:test';
import assert from 'node:assert/strict';
import {updateWahaSessionState, readWahaSessionHistory} from '../src/waha-session-history.js';

test('status do WAHA é atualizado e histórico técnico é gravado sem dados de contato',async()=>{
  let captured;
  const db={query:async(sql,args)=>{captured={sql,args};return {rowCount:1,rows:[{number_id:'forp_01'}]};}};
  assert.equal(await updateWahaSessionState(db,{numberId:'forp_01',connectionEnabled:false,status:'STOPPED',errorCode:'waha_session_failed',source:'webhook'}),true);
  assert.match(captured.sql,/UPDATE connect_waha_sessions/);
  assert.match(captured.sql,/INSERT INTO connect_waha_session_events/);
  assert.deepEqual(captured.args,['forp_01',false,'STOPPED','waha_session_failed','webhook']);
  assert.equal(JSON.stringify(captured).includes('5511914622444'),false);
});

test('pausar automação sem alterar estado de conexão não cria transição inválida',async()=>{
  const db={query:async(sql,args)=>{assert.match(sql,/COALESCE\(\$3::text, status\)/);assert.equal(args[0],'forp_01');assert.equal(args[1],null);assert.equal(args[2],null);return {rowCount:1,rows:[{number_id:'forp_01'}]};}};
  assert.equal(await updateWahaSessionState(db,{numberId:'forp_01',connectionEnabled:null,status:null,source:'admin'}),true);
});

test('valida número, status e origem antes de alterar o PostgreSQL',async()=>{
  let called=false;const db={query:async()=>{called=true;return {rowCount:1,rows:[{}]};}};
  await assert.rejects(updateWahaSessionState(db,{numberId:'forp_04',status:'WORKING'}),TypeError);
  await assert.rejects(updateWahaSessionState(db,{numberId:'forp_01',status:'REMOVED'}),TypeError);
  await assert.rejects(updateWahaSessionState(db,{numberId:'forp_01',status:'WORKING',source:'unsafe'}),TypeError);
  assert.equal(called,false);
});

test('histórico retorna no máximo cinco transições por linha e somente campos técnicos',async()=>{
  const rows=Array.from({length:7},(_,i)=>({number_id:'forp_01',previous_status:i===0?'WORKING':null,status:i===0?'FAILED':'SCAN_QR_CODE',source:'webhook',error_code:'identity_mismatch',occurred_at:'2026-12-03T10:00:00Z',phone:'5511914622444'}));
  const db={query:async(sql)=>{assert.match(sql,/interval '30 days'/);return {rows};}};
  const history=await readWahaSessionHistory(db);
  assert.equal(history.get('forp_01').length,5);
  assert.deepEqual(history.get('forp_01')[0],{previousStatus:'WORKING',status:'FAILED',source:'webhook',errorCode:'identity_mismatch',occurredAt:'2026-12-03T10:00:00Z'});
  assert.equal(JSON.stringify([...history]).includes('phone'),false);
  assert.equal(JSON.stringify([...history]).includes('5511914622444'),false);
});
