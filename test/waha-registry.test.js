import {test} from 'node:test';
import assert from 'node:assert/strict';
import {forpWahaSessionDefinitions,listWahaSessionRegistry,getWahaSessionConfig,maskWahaPhone} from '../src/waha-registry.js';

const rows=()=>forpWahaSessionDefinitions.map((definition,index)=>({
 number_id:definition.numberId,
 session_name:definition.sessionName,
 expected_number:definition.expectedNumber,
 profile_id:definition.profileId,
 connection_enabled:false,
 automation_enabled:false,
 status:'NOT_CONFIGURED',
 last_status_at:null,
 last_error_code:null,
 label:['FORP 01','FORP 02','FORP 03'][index],
 display_number:definition.expectedNumber,
 is_test:false,
 company_id:'forp',
 company_name:'FORP Segurança & Saúde do Trabalho',
 branch_ids:[['braganca'],['cambui','monte_verde','camanducaia'],['joanopolis']][index],
}));

test('cadastro contém três sessões independentes, com nomes e perfis definitivos',()=>{
 assert.deepEqual(forpWahaSessionDefinitions.map(x=>x.sessionName),['forp_braganca','forp_demais','forp_joanopolis']);
 assert.deepEqual(forpWahaSessionDefinitions.map(x=>x.expectedNumber),['5511999903346','5535988850459','5511914622444']);
 assert.equal(new Set(forpWahaSessionDefinitions.map(x=>x.sessionName)).size,3);
 assert.equal(new Set(forpWahaSessionDefinitions.map(x=>x.profileId)).size,3);
});

test('listagem mascara telefones e mantém as três linhas desligadas por padrão',async()=>{
 let sql='';const registry=await listWahaSessionRegistry({query:async(statement)=>{sql=statement;return {rows:rows()};}});
 assert.match(sql,/connect_waha_sessions/);
 assert.deepEqual(registry.map(x=>x.numberId),['forp_01','forp_02','forp_03']);
 assert.deepEqual(registry.map(x=>x.sessionName),['forp_braganca','forp_demais','forp_joanopolis']);
 assert.ok(registry.every(x=>x.configured&&x.connectionEnabled===false&&x.automationEnabled===false&&x.status==='NOT_CONFIGURED'));
 assert.equal(registry[0].expectedNumber,'••••3346');
 assert.ok(!JSON.stringify(registry).includes('5511999903346'));
 assert.deepEqual(registry[1].branches,['cambui','monte_verde','camanducaia']);
});

test('registro ausente ou divergente fica sinalizado e não é considerado pronto',async()=>{
 const list=rows();list[0].session_name='connect_test';list.pop();
 const registry=await listWahaSessionRegistry({query:async()=>({rows:list})});
 assert.equal(registry[0].configured,false);assert.ok(registry[0].issues.includes('session_name_mismatch'));
 assert.equal(registry[2].configured,false);assert.deepEqual(registry[2].issues,['registry_row_missing']);
});

test('configuração interna exige correspondência exata e não aceita IDs arbitrários',async()=>{
 const row=rows()[0];
 const config=await getWahaSessionConfig({query:async(_sql,args)=>{assert.deepEqual(args,['forp_01']);return {rows:[row]};}},'forp_01');
 assert.equal(config.sessionName,'forp_braganca');assert.equal(config.expectedNumber,'5511999903346');assert.equal(config.connectionEnabled,false);
 await assert.rejects(()=>getWahaSessionConfig({query:async()=>({rows:[{...row,expected_number:'5511999999999'}]})},'forp_01'),{status:409});
 await assert.rejects(()=>getWahaSessionConfig({query:async()=>({rows:[]})},'connect_test'),{status:404});
});

test('mascaramento rejeita entradas que não são telefones normalizados',()=>{
 assert.equal(maskWahaPhone('5511999903346'),'••••3346');
 assert.equal(maskWahaPhone('5511 99990-3346'),null);
 assert.equal(maskWahaPhone(null),null);
});

test('cadastro rejeita unidades ausentes, extras, duplicadas ou atribuídas à linha errada',async()=>{
 for(const ids of [['cambui'],['cambui','monte_verde','joanopolis'],['cambui','monte_verde','camanducaia','braganca'],['cambui','cambui','camanducaia'],['cambui','monte_verde','camanducaia',null]]){
  const list=rows();list[1].branch_ids=ids;
  const registry=await listWahaSessionRegistry({query:async()=>({rows:list})});
  assert.equal(registry[1].configured,false);assert.ok(registry[1].issues.includes('branch_assignment_mismatch'));
 }
});

test('cadastro anterior invertido é rejeitado para Bragança e Joanópolis',async()=>{
 const list=rows();
 [list[0].expected_number,list[2].expected_number]=[list[2].expected_number,list[0].expected_number];
 [list[0].display_number,list[2].display_number]=[list[2].display_number,list[0].display_number];
 const registry=await listWahaSessionRegistry({query:async()=>({rows:list})});
 for(const i of [0,2]){
  assert.equal(registry[i].configured,false);
  assert.ok(registry[i].issues.includes('expected_number_mismatch'));
  assert.ok(registry[i].issues.includes('registered_number_mismatch'));
 }
 assert.equal(registry[1].configured,true);
});
