import {test} from 'node:test';
import assert from 'node:assert/strict';
import {forpWahaSessionDefinitions} from '../src/waha-registry.js';
import {createWahaMultiSessionManager} from '../src/waha-multi-sessions.js';
import {createAdmin} from '../src/admin.js';
import {createApp} from '../src/server.js';

const hookSecret='waha-preflight-secret-'.padEnd(48,'x');
const owner='40hz-connect-forp';
const branches=[['braganca'],['cambui','monte_verde','camanducaia'],['joanopolis']];
const callback='http://wpp-auto.railway.internal:8080/webhook/waha';

function fixture({approval='',master=false,connected=true,identity='correct',profileEnabled=true,engine='NOWEB',storageStatus='up',healthStatus='ok',apiOnline=true,activeOther=false,testAutomation=false}={}){
  const rows=forpWahaSessionDefinitions.map((d,i)=>({
    number_id:d.numberId,session_name:d.sessionName,expected_number:d.expectedNumber,profile_id:d.profileId,
    connection_enabled:d.numberId==='forp_01'&&connected,automation_enabled:activeOther&&d.numberId==='forp_02',
    status:d.numberId==='forp_01'&&connected?'WORKING':'NOT_CONFIGURED',last_status_at:null,last_error_code:null,
    label:['Bragança Paulista','Demais localidades','Joanópolis'][i],display_number:d.expectedNumber,is_test:false,
    company_id:'forp',company_name:'FORP Segurança & Saúde do Trabalho',branch_ids:branches[i]
  }));
  const state={writes:[],calls:[],approvalRows:approval&&/^[A-Za-z0-9][A-Za-z0-9._/#-]{2,79}$/.test(approval)?[{number_id:'forp_01',approver_role:'Diretoria FORP',document_date:'2026-12-01',recorded_at:'2026-12-02T12:00:00Z'}]:[]};
  const pool={query:async(sql,params=[])=>{
    if(sql.includes('FROM connect_pilot_authorizations'))return {rows:state.approvalRows};
    if(sql.includes('WHERE ws.number_id=$1'))return {rows:rows.filter(row=>row.number_id===params[0])};
    if(sql.includes('SELECT ws.number_id'))return {rows};
    if(sql.includes('SELECT p.settings'))return {rows:[{settings:{automationEnabled:profileEnabled},branch_ids:branches[0]}]};
    if(sql.includes('UPDATE connect_waha_sessions')){state.writes.push(sql.trim());return {rowCount:1,rows:[]};}
    state.writes.push(sql.trim());
    return {rowCount:0,rows:[]};
  }};
  const sessions=[];
  if(connected){
    const d=forpWahaSessionDefinitions[0];
    sessions.push({name:d.sessionName,status:'WORKING',me:{id:(identity==='correct'?d.expectedNumber:'5511999999999')+'@c.us'},config:{metadata:{'connect.owner':owner,'connect.number_id':d.numberId},webhooks:[{url:callback,events:['message.any','session.status'],hmac:{key:hookSecret}}]}});
  }
  const client={
    list:async()=>{state.calls.push('list');return structuredClone(sessions);},
    ping:async()=>{state.calls.push('ping');if(!apiOnline)throw Error('offline');return {message:'pong'};},
    serverVersion:async()=>({version:'2026.11.1'}),
    health:async()=>({status:healthStatus,info:{'sessionsFiles.space':{status:storageStatus,path:'/app/.sessions',free:1000000000,threshold:100000000}}}),
    serverEnvironment:async()=>({WHATSAPP_DEFAULT_ENGINE:engine,WAHA_LOCAL_STORE_BASE_DIR:'/app/.sessions'})
  };
  const config={enabled:testAutomation,hookSecret,base:'http://waha.railway.internal:3000'};
  const manager=createWahaMultiSessionManager({pool,client,config,commercialAutomationEnabled:master});
  return {manager,pool,client,config,rows,sessions,state};
}

test('pré-verificação é somente leitura e não cria sessão nem envia mensagem',async()=>{
  const f=fixture();
  const report=await f.manager.preflight('forp_01');
  assert.equal(report.numberId,'forp_01');
  assert.equal(report.technicalReady,true);
  assert.equal(report.readyForActivation,false);
  assert.equal(report.approvalReferenceRecorded,false);
  assert.equal(report.status,'WAITING_FOR_AUTHORIZATION');
  assert.equal(report.checks.find(x=>x.id==='storage').status,'ok');
  assert.deepEqual(f.state.writes,[]);
  assert.deepEqual(f.state.calls,['list','ping']);
  assert.equal(f.sessions.length,1);
});

test('sem sessão comercial, preflight aponta conexão pendente sem executar conexão',async()=>{
  const f=fixture({approval:'FORP-AUTORIZACAO-2026-001',connected:false});
  const report=await f.manager.preflight('forp_01');
  assert.equal(report.readyToConnect,true);
  assert.equal(report.technicalReady,false);
  assert.equal(report.checks.find(x=>x.id==='session_owner').status,'pending');
  assert.equal(f.sessions.length,0);
});

test('as três linhas ficam aptas à preparação parada sem autorização e sem iniciar pareamento',async()=>{
  const f=fixture({connected:false});
  for (const numberId of ['forp_01','forp_02','forp_03']) {
    const report=await f.manager.preflight(numberId);
    assert.equal(report.numberId,numberId);
    assert.equal(report.readyToPrepare,true);
    assert.equal(report.readyToConnect,false);
    assert.equal(report.status,'READY_TO_PREPARE');
    assert.equal(report.checks.find(x=>x.id==='approval').status,'pending');
  }
  assert.deepEqual(f.state.writes,[]);
  assert.equal(f.sessions.length,0);
});

test('identidade divergente ou sessão de terceiro bloqueia o preflight',async()=>{
  const wrong=fixture({approval:'FORP-AUTORIZACAO-2026-001',identity:'wrong'});
  const report=await wrong.manager.preflight('forp_01');
  assert.equal(report.readyToConnect,false);
  assert.equal(report.checks.find(x=>x.id==='identity').status,'blocked');
  const foreign=fixture({approval:'FORP-AUTORIZACAO-2026-001'});
  foreign.sessions[0].config.metadata={};
  const reportForeign=await foreign.manager.preflight('forp_01');
  assert.equal(reportForeign.checks.find(x=>x.id==='session_owner').status,'blocked');
  assert.equal(reportForeign.readyForActivation,false);
});

test('WAHA indisponível, engine divergente, volume ruim e perfil pausado são bloqueios',async()=>{
  for(const options of [
    {apiOnline:false},
    {engine:'WEBJS'},
    {storageStatus:'error'},
    {healthStatus:'error'},
    {profileEnabled:false},
    {testAutomation:true}
  ]){
    const f=fixture(options);
    const report=await f.manager.preflight('forp_01');
    assert.equal(report.technicalReady,false,JSON.stringify(options));
    if(options.profileEnabled===false)assert.ok(report.pending>0,JSON.stringify(options));
    else assert.ok(report.blockers>0,JSON.stringify(options));
  }
});

test('piloto e conexão comercial exigem referência válida de autorização escrita',async()=>{
  const f=fixture({master:true,approval:''});
  const lines=await f.manager.list();
  assert.equal(lines.find(x=>x.numberId==='forp_01').canConnect,false);
  assert.equal(lines.find(x=>x.numberId==='forp_01').canEnableAutomation,false);
  await assert.rejects(f.manager.connect('forp_01'),{status:423});
  await assert.rejects(f.manager.connect('forp_02'),{status:423});
  await assert.rejects(f.manager.setAutomation('forp_01',true,'forp_01'),{status:423});
  const invalid=fixture({approval:'texto livre com dados pessoais'});
  assert.equal((await invalid.manager.preflight('forp_01')).approvalReferenceRecorded,false);
  const wrongLine=fixture({approval:'FORP-AUTORIZACAO-2026-001'});
  const secondLine=await wrongLine.manager.preflight('forp_02');
  assert.equal(secondLine.approvalReferenceRecorded,false);
  assert.equal(secondLine.readyToConnect,false);
});

test('preflight só libera ativação quando infraestrutura, sessão, identidade, autorização e master passam',async()=>{
  const f=fixture({approval:'FORP-AUTORIZACAO-2026-001',master:true});
  const report=await f.manager.preflight('forp_01');
  assert.equal(report.technicalReady,true);
  assert.equal(report.readyForActivation,true);
  assert.equal(report.status,'READY_FOR_ACTIVATION');
});

test('preflight não devolve telefone completo, segredo ou referência da autorização',async()=>{
  const approval='FORP-AUTORIZACAO-2026-001';
  const f=fixture({approval});
  const json=JSON.stringify(await f.manager.preflight('forp_01'));
  assert.ok(!json.includes('5511914622444'));
  assert.ok(!json.includes(hookSecret));
  assert.ok(!json.includes(approval));
});

test('endpoint administrativo de preflight exige sessão autenticada',async()=>{
  const password='test-password-24-characters';
  const manager={preflight:async numberId=>({numberId,status:'WAITING_FOR_AUTHORIZATION',checks:[]})};
  const admin=createAdmin({pool:{},password,appSecret:'preflight-app-secret',wahaMultiSessions:manager});
  const server=createApp({waha:{},admin,log:()=>{}});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${server.address().port}/admin/api/`;
  try{
    assert.equal((await fetch(base+'waha-numbers/forp_01/preflight')).status,401);
    const login=await fetch(base+'login',{method:'POST',headers:{'X-Connect-Admin':'1','Content-Type':'application/json'},body:JSON.stringify({password})});
    const cookie=login.headers.get('set-cookie').split(';')[0];
    const response=await fetch(base+'waha-numbers/forp_01/preflight',{headers:{cookie}});
    assert.equal(response.status,200);
    assert.equal((await response.json()).numberId,'forp_01');
  }finally{await new Promise(resolve=>server.close(resolve));}
});
