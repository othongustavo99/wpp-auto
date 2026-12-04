import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createWahaMultiSessionManager} from '../src/waha-multi-sessions.js';
import {forpWahaSessionDefinitions} from '../src/waha-registry.js';
import {createAdmin} from '../src/admin.js';
import {createApp} from '../src/server.js';

const hookSecret='authorization-test-hook-secret-'.padEnd(48,'x');
const branches=[['braganca'],['cambui','monte_verde','camanducaia'],['joanopolis']];
function fixture({master=false,approvalRows=[]}={}){
  const registry=forpWahaSessionDefinitions.map((d,i)=>({
    number_id:d.numberId,session_name:d.sessionName,expected_number:d.expectedNumber,profile_id:d.profileId,
    connection_enabled:false,automation_enabled:false,status:'NOT_CONFIGURED',last_status_at:null,last_error_code:null,
    label:['Bragança Paulista','Demais localidades','Joanópolis'][i],display_number:d.expectedNumber,is_test:false,
    company_id:'forp',company_name:'FORP Segurança & Saúde do Trabalho',branch_ids:branches[i]
  }));
  const state={approvalRows:[...approvalRows],inserts:[],queries:[],revoked:[],sessionAutomation:new Map()};
  const pool={
    query:async(sql,params=[])=>{
      state.queries.push(sql.trim());
      if(sql.includes('FROM connect_pilot_authorizations'))return {rows:state.approvalRows.filter(x=>!x.revoked_at)};
      if(sql.includes('SELECT ws.number_id'))return {rows:registry};
      if(sql.includes('INSERT INTO connect_pilot_authorizations')){
        state.inserts.push(params);
        if(Array.isArray(params[0])){
          if(state.approvalRows.some(x=>params[0].includes(x.number_id)&&!x.revoked_at))throw Object.assign(Error('duplicate'),{code:'23505'});
          const rows=params[0].map(number_id=>({number_id,approver_role:params[2],document_date:params[3],recorded_at:'2026-12-03T10:00:00Z'}));
          state.approvalRows.push(...rows);return {rows,rowCount:rows.length};
        }
        if(state.approvalRows.some(x=>x.number_id===params[0]&&!x.revoked_at))throw Object.assign(Error('duplicate'),{code:'23505'});
        const row={number_id:params[0],approver_role:params[2],document_date:params[3],recorded_at:'2026-12-03T10:00:00Z'};
        state.approvalRows.push(row);return {rows:[row],rowCount:1};
      }
      return {rows:[],rowCount:0};
    },
    connect:async()=>({
      query:async(sql,params=[])=>{
        state.queries.push(sql.trim());
        if(sql.includes('UPDATE connect_pilot_authorizations')){
          const row=state.approvalRows.find(x=>x.number_id===params[0]&&!x.revoked_at);
          if(!row)return {rows:[],rowCount:0};
          row.revoked_at='2026-12-03T10:10:00Z';row.revoked_reason=params[1];state.revoked.push([params[0],params[1]]);return {rows:[{id:1}],rowCount:1};
        }
        if(sql.includes('UPDATE connect_waha_sessions')){state.sessionAutomation.set(params[0],false);return {rows:[],rowCount:1};}
        if(sql.includes('UPDATE connect_events'))return {rows:[],rowCount:2};
        return {rows:[],rowCount:1};
      },release:()=>{state.queries.push('RELEASE');}
    })
  };
  const client={list:async()=>[]};
  const manager=createWahaMultiSessionManager({pool,client,config:{enabled:false,hookSecret},commercialAutomationEnabled:master});
  return {manager,pool,state};
}

test('registra autorização somente com referência, área responsável, data e confirmação explícita',async()=>{
  const f=fixture();
  await assert.rejects(f.manager.recordAuthorization('forp_01',{approvalReference:'FORP-2026-001',approverRole:'Diretoria FORP',documentDate:'2026-12-01',confirmation:'forp_01',acknowledged:false}),{status:400});
  assert.equal(f.state.inserts.length,0);
  const result=await f.manager.recordAuthorization('forp_01',{approvalReference:'FORP-2026-001',approverRole:'Diretoria FORP',documentDate:'2026-12-01',confirmation:'forp_01',acknowledged:true});
  assert.equal(result.numberId,'forp_01');
  assert.equal(result.approvalReferenceRecorded,true);
  assert.equal(f.state.approvalRows.length,1);
  assert.equal(f.state.inserts[0][0],'forp_01');
  assert.equal(f.state.inserts[0][1],'FORP-2026-001');
  assert.ok(!JSON.stringify(result).includes('FORP-2026-001'));
});

test('validação rejeita texto livre, papel inválido, data futura e número divergente',async()=>{
  const f=fixture();
  const base={approverRole:'Diretoria FORP',documentDate:'2026-12-01',confirmation:'forp_01',acknowledged:true};
  await assert.rejects(f.manager.recordAuthorization('forp_01',{...base,approvalReference:'autorização escrita'}),{status:400});
  await assert.rejects(f.manager.recordAuthorization('forp_01',{...base,approvalReference:'FORP-2026-002',approverRole:'x'}),{status:400});
  await assert.rejects(f.manager.recordAuthorization('forp_01',{...base,approvalReference:'FORP-2026-003',documentDate:'2999-01-01'}),{status:400});
  await assert.rejects(f.manager.recordAuthorization('forp_01',{...base,approvalReference:'FORP-2026-004',confirmation:'forp_02'}),{status:400});
  assert.equal(f.state.inserts.length,0);
});

test('autorização fica isolada por número e não pode ser duplicada enquanto ativa',async()=>{
  const f=fixture();
  const input={approvalReference:'FORP-2026-005',approverRole:'Diretoria FORP',documentDate:'2026-12-01',confirmation:'forp_01',acknowledged:true};
  await f.manager.recordAuthorization('forp_01',input);
  const lines=await f.manager.list();
  assert.equal(lines.find(x=>x.numberId==='forp_01').approvalReferenceRecorded,true);
  assert.equal(lines.find(x=>x.numberId==='forp_02').approvalReferenceRecorded,false);
  await assert.rejects(f.manager.recordAuthorization('forp_01',input),{status:409});
});

test('a autorização pode ser registrada separadamente para cada uma das três linhas',async()=>{
  const f=fixture();
  for (const numberId of ['forp_01','forp_02','forp_03']) {
    const result=await f.manager.recordAuthorization(numberId,{approvalReference:'FORP-2026-008',approverRole:'Diretoria FORP',documentDate:'2026-12-01',confirmation:numberId,acknowledged:true});
    assert.equal(result.numberId,numberId);
    assert.equal(result.approvalReferenceRecorded,true);
  }
  assert.deepEqual(f.state.inserts.map(row=>row[0]),['forp_01','forp_02','forp_03']);
  assert.ok(f.state.inserts.every(row=>row[1]==='FORP-2026-008'));
});

test('não permite registrar autorização com interruptor mestre ligado',async()=>{
  const f=fixture({master:true});
  await assert.rejects(f.manager.recordAuthorization('forp_01',{approvalReference:'FORP-2026-006',approverRole:'Diretoria FORP',documentDate:'2026-12-01',confirmation:'forp_01',acknowledged:true}),{status:423});
  assert.equal(f.state.inserts.length,0);
});

test('revogação pausa a automação, expira fila pendente e preserva o registro histórico',async()=>{
  const f=fixture({approvalRows:[{number_id:'forp_01',approver_role:'Diretoria FORP',document_date:'2026-12-01',recorded_at:'2026-12-02T10:00:00Z'}]});
  const result=await f.manager.revokeAuthorization('forp_01',{reason:'Autorização retirada pela FORP',confirmation:'forp_01'});
  assert.equal(result.approvalReferenceRecorded,false);
  assert.equal(result.automationEnabled,false);
  assert.equal(f.state.revoked.length,1);
  assert.ok(f.state.queries.some(q=>q.includes('pg_advisory_lock(40400302)')));
  assert.ok(f.state.queries.some(q=>q.includes('pg_advisory_xact_lock(40400303)')));
  assert.ok(f.state.queries.some(q=>q.includes("UPDATE connect_events")));
  const lines=await f.manager.list();
  assert.equal(lines.find(x=>x.numberId==='forp_01').approvalReferenceRecorded,false);
});

test('API administrativa de autorização exige login, CSRF e confirmação da linha',async()=>{
  const password='authorization-test-admin-password';const calls=[];
  const manager={
    recordAuthorization:async(id,body)=>{calls.push(['record',id,body]);return {numberId:id,approvalReferenceRecorded:true};},
    revokeAuthorization:async(id,body)=>{calls.push(['revoke',id,body]);return {numberId:id,approvalReferenceRecorded:false};}
  };
  const admin=createAdmin({pool:{},password,appSecret:'authorization-test-app-secret',wahaMultiSessions:manager});
  const server=createApp({waha:{},admin,log:()=>{}});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${server.address().port}/admin/api/`;
  const payload={approvalReference:'FORP-2026-007',approverRole:'Diretoria FORP',documentDate:'2026-12-01',acknowledged:true,confirmation:'forp_01'};
  try{
    assert.equal((await fetch(base+'waha-numbers/forp_01/authorization',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)})).status,403);
    const login=await fetch(base+'login',{method:'POST',headers:{'X-Connect-Admin':'1','Content-Type':'application/json'},body:JSON.stringify({password})});
    const cookie=login.headers.get('set-cookie').split(';')[0];
    assert.equal((await fetch(base+'waha-numbers/forp_01/authorization',{method:'POST',headers:{cookie,'Content-Type':'application/json'},body:JSON.stringify(payload)})).status,403);
    const response=await fetch(base+'waha-numbers/forp_01/authorization',{method:'POST',headers:{cookie,'X-Connect-Admin':'1','Content-Type':'application/json'},body:JSON.stringify(payload)});
    assert.equal(response.status,201);
    const revoke=await fetch(base+'waha-numbers/forp_01/authorization/revoke',{method:'POST',headers:{cookie,'X-Connect-Admin':'1','Content-Type':'application/json'},body:JSON.stringify({reason:'Cancelada pela FORP',confirmation:'forp_01'})});
    assert.equal(revoke.status,200);
    assert.deepEqual(calls.map(x=>x[0]),['record','revoke']);
  }finally{await new Promise(resolve=>server.close(resolve));}
});

const sharedInput={approvalReference:'FORP-2026-ALL',approverRole:'Diretoria FORP',documentDate:'2026-12-01',confirmation:'all',acknowledged:true};
test('documento único registra as três autorizações com um único INSERT sem conectar ou ativar',async()=>{
  const f=fixture();
  const result=await f.manager.recordAllAuthorizations(sharedInput);
  assert.deepEqual(result.lines.map(x=>x.numberId),['forp_01','forp_02','forp_03']);
  assert.equal(f.state.inserts.length,1);
  assert.deepEqual(f.state.inserts[0],[['forp_01','forp_02','forp_03'],sharedInput.approvalReference,sharedInput.approverRole,sharedInput.documentDate]);
  assert.equal(f.state.approvalRows.length,3);
  assert.ok((await f.manager.list()).every(line=>line.approvalReferenceRecorded&&!line.automationEnabled&&!line.connectionEnabled));
  assert.ok(!JSON.stringify(result).includes(sharedInput.approvalReference));
});
test('registro conjunto exige confirmação dos três números e motores desligados',async()=>{
  const f=fixture();
  await assert.rejects(f.manager.recordAllAuthorizations({...sharedInput,confirmation:'forp_01'}),{status:400});
  await assert.rejects(f.manager.recordAllAuthorizations({...sharedInput,acknowledged:false}),{status:400});
  assert.equal(f.state.inserts.length,0);
  await assert.rejects(fixture({master:true}).manager.recordAllAuthorizations(sharedInput),{status:423});
});
test('conflito em uma das linhas rejeita o lote inteiro, sem sobrescrever autorização ativa',async()=>{
  const original={number_id:'forp_02',approver_role:'Diretoria FORP',document_date:'2026-12-01',recorded_at:'2026-12-02T10:00:00Z'};
  const f=fixture({approvalRows:[original]});
  await assert.rejects(f.manager.recordAllAuthorizations(sharedInput),{status:409});
  assert.deepEqual(f.state.approvalRows,[original]);
});
test('API de autorização conjunta exige sessão administrativa e proteção CSRF',async()=>{
  const password='authorization-test-admin-password';let received;
  const admin=createAdmin({pool:{},password,appSecret:'authorization-test-app-secret',wahaMultiSessions:{recordAllAuthorizations:async body=>{received=body;return {lines:[]};}}});
  const server=createApp({waha:{},admin,log:()=>{}});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${server.address().port}/admin/api/`,path=base+'waha-numbers/authorization-all',body=JSON.stringify(sharedInput);
  const headers={'X-Connect-Admin':'1','Content-Type':'application/json'};
  try{
    assert.equal((await fetch(path,{method:'POST',headers,body})).status,401);
    const login=await fetch(base+'login',{method:'POST',headers,body:JSON.stringify({password})});
    const cookie=login.headers.get('set-cookie').split(';')[0];
    assert.equal((await fetch(path,{method:'POST',headers:{cookie,'Content-Type':'application/json'},body})).status,403);
    assert.equal((await fetch(path,{method:'POST',headers:{...headers,cookie},body})).status,201);
    assert.deepEqual(received,sharedInput);
  }finally{await new Promise(resolve=>server.close(resolve));}
});
