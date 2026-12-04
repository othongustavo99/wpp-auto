import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createWahaMultiSessionManager} from '../src/waha-multi-sessions.js';
import {forpWahaSessionDefinitions} from '../src/waha-registry.js';
import {createAdmin} from '../src/admin.js';
import {createApp} from '../src/server.js';

const hookSecret='pilot-hook-secret-'.padEnd(40,'x');
const branches=[['braganca'],['cambui','monte_verde','camanducaia'],['joanopolis']];
const owner='40hz-connect-forp';

function fixture({master=true, profileEnabled=true, activeLine=null, connectedLine='forp_01', identity='correct', approvalNumberId='forp_01'}={}) {
  const rows=forpWahaSessionDefinitions.map((d,i)=>({
    number_id:d.numberId,session_name:d.sessionName,expected_number:d.expectedNumber,profile_id:d.profileId,
    connection_enabled:d.numberId===connectedLine,automation_enabled:d.numberId===activeLine,
    status:d.numberId===connectedLine?'WORKING':'NOT_CONFIGURED',last_status_at:null,last_error_code:null,
    label:['Bragança Paulista','Demais localidades','Joanópolis'][i],display_number:d.expectedNumber,is_test:false,
    company_id:'forp',company_name:'FORP Segurança & Saúde do Trabalho',branch_ids:branches[i]
  }));
  const sessions=new Map();
  if(connectedLine){
    const d=forpWahaSessionDefinitions.find(x=>x.numberId===connectedLine);
    const jid=identity==='correct'?d.expectedNumber+'@c.us':'5511999999999@c.us';
    sessions.set(d.sessionName,{name:d.sessionName,status:'WORKING',me:{id:jid},config:{metadata:{'connect.owner':owner,'connect.number_id':connectedLine}}});
  }
  const state={rows,sessions,transactions:[],writes:[],approvalNumberId,revokeOnLock:false};
  const findRow=id=>rows.find(r=>r.number_id===id);
  const baseQuery=async(sql,params=[])=>{
    if(sql.includes('FROM connect_waha_session_events'))return {rows:[]};
    if(sql.includes('FROM connect_pilot_authorizations'))return {rows:state.approvalNumberId?[{number_id:state.approvalNumberId,approver_role:'Diretoria FORP',document_date:'2026-12-01',recorded_at:'2026-12-02T12:00:00Z'}]:[]};
    if(sql.includes('WHERE ws.number_id=$1')){
      const row=findRow(params[0]);
      return {rows:row?[{number_id:row.number_id,session_name:row.session_name,expected_number:row.expected_number,profile_id:row.profile_id,connection_enabled:row.connection_enabled,automation_enabled:row.automation_enabled,status:row.status,display_number:row.display_number,company_id:row.company_id,is_test:row.is_test}]:[]};
    }
    if(sql.includes('SELECT ws.number_id')) return {rows};
    if(sql.includes('SELECT p.settings')) {
      const id=params[0],i=forpWahaSessionDefinitions.findIndex(d=>d.profileId===id);
      return {rows:[{settings:{automationEnabled:profileEnabled},branch_ids:branches[i]}]};
    }
    if(sql.includes('UPDATE connect_waha_sessions')) {
      const row=findRow(params[0]);if(!row)return {rowCount:0};
      row.connection_enabled=params[1];
      if(params[1]===false || ['STOPPED','FAILED','NOT_CONFIGURED'].includes(params[2]))row.automation_enabled=false;
      row.status=params[2];row.last_error_code=params[3];row.last_status_at=new Date().toISOString();
      state.writes.push(['persist',params[0],row.automation_enabled]);return {rowCount:1};
    }
    throw Error('SQL inesperado no pool: '+sql);
  };
  const connection={
    query:async(sql,params=[])=>{
      state.transactions.push(sql.trim().split(/\s+/).slice(0,4).join(' '));
      if(state.revokeOnLock&&sql.includes('pg_advisory_xact_lock'))state.approvalNumberId=null;
      if(sql==='BEGIN'||sql==='COMMIT'||sql==='ROLLBACK'||sql.includes('pg_advisory_xact_lock')||sql.includes('pg_advisory_lock')||sql.includes('pg_advisory_unlock'))return {rowCount:1,rows:[]};
      if(sql.includes('SELECT number_id FROM connect_waha_sessions')&&sql.includes('automation_enabled IS TRUE')){
        return {rows:rows.filter(r=>r.automation_enabled===true&&r.number_id!==params[0]).map(r=>({number_id:r.number_id}))};
      }
      if(sql.includes('UPDATE connect_waha_sessions')&&sql.includes('SET automation_enabled=true')){
        const row=findRow(params[0]);if(!row||!row.connection_enabled||row.status!=='WORKING'||row.automation_enabled)return {rowCount:0,rows:[]};
        row.automation_enabled=true;state.writes.push(['enable',params[0]]);return {rowCount:1,rows:[{number_id:row.number_id}]};
      }
      if(sql.includes('UPDATE connect_waha_sessions')&&sql.includes('connect_waha_session_events')){
      const [id,connectionEnabled,nextStatus,errorCode]=params;const row=findRow(id);if(!row)return {rowCount:0,rows:[]};
      if(connectionEnabled!==null&&connectionEnabled!==undefined)row.connection_enabled=connectionEnabled;
      if(nextStatus!==null&&nextStatus!==undefined)row.status=nextStatus;
      if(connectionEnabled===false||['STOPPED','FAILED','NOT_CONFIGURED'].includes(nextStatus))row.automation_enabled=false;
      row.last_error_code=errorCode;state.writes.push(['status',id,nextStatus]);return {rowCount:1,rows:[{number_id:id}]};
    }
    if(sql.includes('UPDATE connect_waha_sessions')&&sql.includes('automation_enabled=false')){
        const row=findRow(params[0]);if(!row)return {rowCount:0};
        row.connection_enabled=params[1]??row.connection_enabled;
        row.automation_enabled=false;
        row.status=params[2]??row.status;
        row.last_error_code=params[3]??null;
        state.writes.push(['disable',params[0]]);
        return {rowCount:1,rows:[{number_id:row.number_id}]};
      }
      if(sql.includes('UPDATE connect_events')&&sql.includes("status='expired'")){state.writes.push(['expire-queue',params[0]]);return {rowCount:2};}
      return baseQuery(sql,params);
    },
    release:()=>{state.transactions.push('RELEASE');}
  };
  const pool={query:baseQuery,connect:async()=>connection};
  const client={list:async()=>[...sessions.values()].map(s=>structuredClone(s))};
  const manager=createWahaMultiSessionManager({pool,client,config:{enabled:false,hookSecret},commercialAutomationEnabled:master});
  return {manager,pool,client,rows,sessions,state};
}

test('master desligado impede habilitar piloto e é refletido no painel',async()=>{
  const f=fixture({master:false});
  const lines=await f.manager.list();
  assert.ok(lines.every(line=>line.pilotMasterEnabled===false&&line.canEnableAutomation===false));
  await assert.rejects(f.manager.setAutomation('forp_01',true,'forp_01'),{status:423});
  assert.ok(!f.state.writes.some(w=>w[0]==='enable'));
});

test('habilita somente linha WORKING, pertencente ao app, identidade exata e perfil habilitado',async()=>{
  const f=fixture({master:true,connectedLine:'forp_01'});
  const enabled=await f.manager.setAutomation('forp_01',true,'forp_01');
  assert.equal(f.rows[0].automation_enabled,true);
  assert.equal(enabled.automationEnabled,true);
  assert.ok(f.state.transactions.includes('SELECT pg_advisory_xact_lock(40400303)'));
  assert.ok(f.state.transactions.includes('COMMIT'));
  assert.equal(f.rows.filter(r=>r.automation_enabled).length,1);
});

test('mesmo conectado e autorizado, outra linha não pode ativar automação antes do piloto de Bragança',async()=>{
  const f=fixture({master:true,connectedLine:'forp_02',approvalNumberId:'forp_02'});
  await assert.rejects(f.manager.setAutomation('forp_02',true,'forp_02'),{status:423});
  assert.equal(f.rows.find(r=>r.number_id==='forp_02').automation_enabled,false);
  assert.ok(!f.state.writes.some(w=>w[0]==='enable'));
});

test('recusa ativação para sessão ausente, não pertencente ou com identidade divergente',async()=>{
  const missing=fixture({master:true,connectedLine:null});
  await assert.rejects(missing.manager.setAutomation('forp_01',true,'forp_01'),{status:409});
  const wrong=fixture({master:true,connectedLine:'forp_01',identity:'wrong'});
  await assert.rejects(wrong.manager.setAutomation('forp_01',true,'forp_01'),{status:409});
  const foreign=fixture({master:true,connectedLine:'forp_01'});
  foreign.sessions.get('forp_braganca').config.metadata={};
  await assert.rejects(foreign.manager.setAutomation('forp_01',true,'forp_01'),{status:409});
  assert.ok(foreign.state.writes.every(w=>w[0]!=='enable'));
});

test('recusa linha não conectada, status diferente de WORKING e perfil pausado',async()=>{
  const noConnection=fixture({master:true,connectedLine:null,approvalNumberId:'forp_02'});
  await assert.rejects(noConnection.manager.setAutomation('forp_02',true,'forp_02'),{status:423});
  const profilePaused=fixture({master:true,profileEnabled:false});
  await assert.rejects(profilePaused.manager.setAutomation('forp_01',true,'forp_01'),{status:409});
  const f=fixture({master:true});
  f.sessions.get('forp_braganca').status='STARTING';
  await assert.rejects(f.manager.setAutomation('forp_01',true,'forp_01'),{status:409});
});

test('impede segundo piloto e mantém a linha já ativa',async()=>{
  const f=fixture({master:true,activeLine:'forp_02',connectedLine:'forp_01'});
  await assert.rejects(f.manager.setAutomation('forp_01',true,'forp_01'),{status:409});
  assert.equal(f.rows.find(r=>r.number_id==='forp_02').automation_enabled,true);
  assert.equal(f.rows.find(r=>r.number_id==='forp_01').automation_enabled,false);
});


test('lista bloqueia o botão das outras linhas quando já existe um piloto ativo',async()=>{
  const f=fixture({master:true,activeLine:'forp_01',connectedLine:'forp_01'});
  const lines=await f.manager.list();
  assert.equal(lines.find(line=>line.numberId==='forp_01').automationEnabled,true);
  assert.equal(lines.find(line=>line.numberId==='forp_02').pilotActiveElsewhere,true);
  assert.equal(lines.find(line=>line.numberId==='forp_02').canEnableAutomation,false);
  assert.equal(lines.find(line=>line.numberId==='forp_03').canEnableAutomation,false);
});

test('pausar automação funciona mesmo com master desligado e mantém conexão',async()=>{
  const f=fixture({master:false,activeLine:'forp_01',connectedLine:'forp_01'});
  const result=await f.manager.setAutomation('forp_01',false,'forp_01');
  assert.equal(f.rows[0].automation_enabled,false);
  assert.equal(f.rows[0].connection_enabled,true);
  assert.equal(result.automationEnabled,false);
  assert.equal(result.connectionEnabled,true);
  assert.ok(f.state.writes.some(w=>w[0]==='expire-queue'));
});

test('confirmação deve identificar a linha exata antes de alterar o piloto',async()=>{
  const f=fixture({master:true});
  await assert.rejects(f.manager.setAutomation('forp_01',true,'forp_02'),{status:400});
  assert.ok(!f.state.writes.some(w=>w[0]==='enable'));
});

test('API administrativa do piloto exige login, CSRF e confirmação da linha',async()=>{
  const password='test-password-24-characters';const calls=[];
  const manager={setAutomation:async(id,enabled,confirmation)=>{calls.push([id,enabled,confirmation]);return {numberId:id,automationEnabled:enabled};}};
  const admin=createAdmin({pool:{},password,appSecret:'pilot-app-secret',wahaMultiSessions:manager});
  const server=createApp({waha:{},admin,log:()=>{}});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${server.address().port}/admin/api/`;
  try{
    assert.equal((await fetch(base+'waha-numbers/forp_01/automation',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({enabled:true,confirmation:'forp_01'})})).status,403);
    const login=await fetch(base+'login',{method:'POST',headers:{'X-Connect-Admin':'1','Content-Type':'application/json'},body:JSON.stringify({password})});
    const cookie=login.headers.get('set-cookie').split(';')[0];
    assert.equal((await fetch(base+'waha-numbers/forp_01/automation',{method:'POST',headers:{cookie,'Content-Type':'application/json'},body:JSON.stringify({enabled:true,confirmation:'forp_01'})})).status,403);
    assert.equal((await fetch(base+'waha-numbers/forp_01/automation',{method:'POST',headers:{cookie,'X-Connect-Admin':'1','Content-Type':'application/json'},body:JSON.stringify({enabled:true,confirmation:'forp_02'})})).status,400);
    const response=await fetch(base+'waha-numbers/forp_01/automation',{method:'POST',headers:{cookie,'X-Connect-Admin':'1','Content-Type':'application/json'},body:JSON.stringify({enabled:true,confirmation:'forp_01'})});
    assert.equal(response.status,200);assert.deepEqual(await response.json(),{numberId:'forp_01',automationEnabled:true});
    assert.deepEqual(calls,[['forp_01',true,'forp_01']]);
  }finally{await new Promise(resolve=>server.close(resolve));}
});

test('migration 010 instala trava de piloto único e é aplicada pelo migrador',async()=>{
  const fs=await import('node:fs/promises');
  const migration=await fs.readFile(new URL('../migrations/010_single_line_pilot.sql',import.meta.url),'utf8');
  assert.match(migration,/CREATE UNIQUE INDEX IF NOT EXISTS connect_waha_single_active_pilot/);
  assert.match(migration,/WHERE automation_enabled IS TRUE/);
  assert.match(migration,/010_single_line_pilot/);
  const authorizationMigration=await fs.readFile(new URL('../migrations/011_pilot_authorizations.sql',import.meta.url),'utf8');
  assert.match(authorizationMigration,/connect_pilot_authorizations/);
  assert.match(authorizationMigration,/connect_pilot_authorizations_one_active/);
});

test('ativação revalida autorização sob lock e recusa revogação concorrente',async()=>{const f=fixture();f.state.revokeOnLock=true;await assert.rejects(f.manager.setAutomation("forp_01",true,"forp_01"),{status:423});assert.equal(f.rows[0].automation_enabled,false);assert.ok(f.state.transactions.includes("ROLLBACK"));});
