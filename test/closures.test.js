import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validDay,localDay,validateClosure,closureFor,decideClosureAware,planForDate,saveClosure,activeClosures} from '../src/closures.js';
import {makeProfile,profileAssignments,decideProfile} from '../src/profiles.js';
import {createAdmin} from '../src/admin.js';
import {createApp} from '../src/server.js';
const text=body=>({type:'text',text:{body}});
const profile=(id,s={})=>makeProfile(id,profileAssignments[id],s);
const input=(scope='all',message='Hoje não haverá atendimento devido à confraternização.',other={})=>({title:'Confraternização',scope,startsOn:'2026-12-15',endsOn:'2026-12-15',message,enabled:true,...other});
const date=new Date('2026-12-15T15:00:00Z');
const regional=profile('forp_02');
test('calendário valida datas reais, intervalo inclusivo, escopo, mensagem e booleano',()=>{
 assert.equal(validDay('2028-02-29'),true);assert.equal(validDay('2026-02-29'),false);assert.equal(validDay('2026-02-30'),false);
 assert.equal(localDay(new Date('2026-12-15T02:59:59Z')),'2026-12-14');assert.equal(localDay(new Date('2026-12-15T03:00:00Z')),'2026-12-15');
 assert.deepEqual(validateClosure(input()),{...input(),startTime:'00:00',endTime:'24:00'});
 for(const bad of [{scope:'rj'},{enabled:'true'},{endsOn:'2026-12-14'},{startsOn:'15/12/2026'},{title:' '},{message:'x'.repeat(701)},{message:' '}])assert.throws(()=>validateClosure(input('all','Fechado',bad)),e=>e.status===400);
});
test('prioridade unidade > estado > empresa; SP e MG separados; registros desativados ignorados',()=>{
 const rows=[input(),input('mg','Feriado MG'),input('cambui','Aviso exclusivo Cambuí'),input('joanopolis','Desativada',{enabled:false})];
 assert.equal(closureFor(rows,'cambui').message,'Aviso exclusivo Cambuí');assert.equal(closureFor(rows,'monte_verde').message,'Feriado MG');assert.equal(closureFor(rows,'camanducaia').message,'Feriado MG');assert.equal(closureFor(rows,'braganca').scope,'all');assert.equal(closureFor(rows,'joanopolis').scope,'all');
 assert.equal(closureFor([input('sp')],'cambui'),null);assert.equal(closureFor([input('mg')],'joanopolis'),null);
});
test('sem exceção mantém exatamente o plano semanal; com exceção substitui aviso fechado/aberto e espera',()=>{
 const direct=profile('forp_01',{busy:true});
 for(const open of [true,false])assert.deepEqual(decideClosureAware(text('oi'),null,direct,open,[]),decideProfile(text('oi'),null,direct,open));
 const p=decideClosureAware(text('oi'),null,direct,true,[input('sp','Hoje {unidade} está fechada.')]);
 assert.equal(p.branch,'braganca');assert.match(p.payload.text.body,/Hoje Bragança Paulista está fechada/);assert.doesNotMatch(p.payload.text.body,/fora do expediente|equipe está em atendimento no momento/);
 assert.equal(decideClosureAware(text('oi'),null,profile('forp_01',{automationEnabled:false}),true,[input()]),null);
});
test('menu regional preserva as três escolhas e só aplica aviso específico à unidade correta',()=>{
 const rows=[input('cambui','Fechamento exclusivo Cambuí')];
 const menu=decideClosureAware(text('oi'),null,regional,true,rows);
 assert.deepEqual(menu.payload.interactive.action.sections[0].rows.map(x=>x.id),['cambui','monte_verde','camanducaia']);
 assert.match(menu.payload.interactive.body.text,/alteração no funcionamento/);assert.doesNotMatch(menu.payload.interactive.body.text,/Fechamento exclusivo/);
 for(const [choice,closed] of [['1',true],['2',false],['3',false]]){
  const p=decideClosureAware(text(choice),'menu',regional,true,rows);assert.equal(p.payload.text.body.includes('Fechamento exclusivo Cambuí'),closed);assert.match(p.payload.text.body,/mesmo WhatsApp/);
 }
 const all=decideClosureAware(text('oi'),null,regional,true,[input('mg','Todas as unidades de MG fechadas.')]);assert.match(all.payload.interactive.body.text,/Todas as unidades de MG fechadas/);
 const paused=decideClosureAware(text('MENU'),{state:'PAUSED',branch_id:'cambui'},regional,true,rows);assert.equal(paused,null);
 const unknown=decideClosureAware(text('oi'),{state:'handoff',branch_id:null},regional,true,rows);assert.equal(unknown,null);
});
test('consulta por dia inclusivo; conversa anterior recebe aviso uma vez por dia; sem exceção volta ao fluxo normal',async()=>{
 const rows=[input('mg','Confraternização',{endsOn:'2026-12-16'})],marks=new Set();
 const db={query:async(sql,args)=>{if(sql.includes('FROM connect_closures')){assert.match(sql,/starts_on<=\$1::date AND ends_on>=\$1::date/);return {rows:rows.filter(c=>c.enabled&&c.startsOn<=args[0]&&c.endsOn>=args[0])};}if(sql.includes('INSERT INTO connect_closure_notices')){const key=args.join('|');if(marks.has(key))return {rowCount:0};marks.add(key);return {rowCount:1};}throw Error('unexpected query');}};
 const base={msg:text('oi'),state:{state:'handoff',branch_id:'cambui'},profile:regional,date,numberId:'waha_test',contactHash:'hash'};
 assert.equal((await planForDate(db,base)).noticeOnly,true);assert.equal(await planForDate(db,base),null);
 assert.equal((await planForDate(db,{...base,date:new Date('2026-12-16T12:00:00Z')})).noticeOnly,true);
 assert.equal(await planForDate(db,{...base,date:new Date('2026-12-17T12:00:00Z')}),null);
 const fresh={...base,state:{state:'menu'},msg:text('2')};assert.match((await planForDate(db,fresh)).payload.text.body,/Confraternização/);
 assert.equal(await planForDate(db,{...base,state:{state:'handoff',branch_id:'monte_verde'}}),null,'seleção já marcou o aviso');
 assert.equal((await activeClosures(db,'2026-12-14')).length,0);assert.equal((await activeClosures(db,'2026-12-16')).length,1);
});
test('gravação transacional rejeita conflito de mesmo escopo e libera conexão',async()=>{
 const calls=[];let conflict=true,releases=0;
 const pool={connect:async()=>({query:async(sql,args)=>{calls.push([sql,args]);if(sql.includes('SELECT id FROM'))return {rows:conflict?[{id:1}]:[]};if(sql.includes('INSERT INTO connect_closures')||sql.includes('UPDATE connect_closures'))return {rows:[{id:'2',...input()}]};return {rows:[]};},release:()=>releases++})};
 await assert.rejects(()=>saveClosure(pool,input()),e=>e.status===409);assert.ok(calls.some(([q])=>q==='ROLLBACK'));assert.ok(!calls.some(([q])=>q.includes('INSERT INTO connect_closures')));
 conflict=false;assert.equal((await saveClosure(pool,input())).id,'2');assert.ok(calls.some(([q])=>q==='COMMIT'));assert.equal(releases,2);
 await saveClosure(pool,input('all','Atualizada',{enabled:false}),'2');assert.ok(calls.some(([q,a])=>q.includes('UPDATE connect_closures')&&a[5]===false&&a[8]==='2'));
});
test('rotas autenticadas de calendário, conflito, edição, prévia por data sem enviar mensagem',async()=>{
 const password='a-long-admin-password-for-tests';let closures=[];
 const query=async(sql,args=[])=>{
  if(sql.includes('SELECT p.settings'))return {rows:[{branch_ids:profileAssignments[args[0]],settings:{}}]};
  if(sql.includes('SELECT id FROM connect_closures'))return {rows:closures.filter(c=>c.enabled&&c.scope===args[0]&&c.startsOn<=args[2]&&c.endsOn>=args[1]&&c.id!==args[3])};
  if(sql.includes('INSERT INTO connect_closures')||sql.includes('UPDATE connect_closures')){const id=String(args[8]??closures.length+1);if(args[8]&&!closures.some(c=>c.id===id))return {rows:[]};const c={id,title:args[0],scope:args[1],startsOn:args[2],endsOn:args[3],message:args[4],enabled:args[5],startTime:args[6],endTime:args[7]};closures=[...closures.filter(x=>x.id!==id),c];return {rows:[c]};}
  if(sql.includes('FROM connect_closures'))return {rows:args.length?closures.filter(c=>c.enabled&&c.startsOn<=args[0]&&c.endsOn>=args[0]):closures};
  return {rows:[]};
 };
 const pool={query,connect:async()=>({query,release:()=>{}})};
 const app=createApp({verifyToken:'x',appSecret:'y',admin:createAdmin({pool,password,appSecret:'y',now:()=>date.getTime(),log:()=>{}}),log:()=>{}});
 await new Promise(r=>app.listen(0,'127.0.0.1',r));
 try{
  const url=`http://127.0.0.1:${app.address().port}/admin/api/`;
  let cookie='';const req=(path,method='GET',body,csrf=true)=>fetch(url+path,{method,headers:{Cookie:cookie,...(csrf?{'X-Connect-Admin':'1'}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  assert.equal((await req('closures')).status,401);const login=await req('login','POST',{password});cookie=login.headers.get('set-cookie').split(';')[0];
  assert.equal((await req('closures','POST',input(),false)).status,403);assert.equal((await req('closures','POST',input('bad'))).status,400);
  assert.equal((await req('closures','POST',input('cambui','Fechamento Cambuí'))).status,201);assert.equal((await req('closures','POST',input('cambui'))).status,409);
  const r=await (await req('closures')).json();assert.equal(r.today,'2026-12-15');assert.equal(r.closures.length,1);
  const preview=await (await req('profiles/forp_02/preview','POST',{settings:{},date:'2026-12-15',open:true,branch:'cambui'})).json();assert.match(preview.second.text.body,/Fechamento Cambuí/);
  const before=await (await req('profiles/forp_02/preview','POST',{settings:{},date:'2026-12-14',open:true,branch:'cambui'})).json();assert.doesNotMatch(before.second.text.body,/Fechamento Cambuí/);
  assert.equal((await req('closures/1','PUT',input('cambui','Fechamento Cambuí',{startTime:'11:00',endTime:'24:00'}))).status,200);
  for(const [clock,expected] of [['10:59',false],['11:00',true],['23:59',true]]){
   const resp=await req('profiles/forp_02/preview','POST',{settings:{},date:'2026-12-15',clock,open:true,branch:'cambui'});assert.equal(resp.status,200);const result=await resp.json();assert.equal(result.second.text.body.includes('Fechamento Cambuí'),expected);
  }
  assert.equal((await req('profiles/forp_02/preview','POST',{settings:{},date:'2026-12-15',clock:'24:00'})).status,400);
  assert.equal((await req('closures/1','PUT',input('cambui','Fechamento Cambuí',{enabled:false,startTime:'11:00',endTime:'24:00'}))).status,200);
  const saved=(await (await req('closures')).json()).closures[0];assert.equal(saved.startTime,'11:00');assert.equal(saved.endTime,'24:00');assert.equal(saved.enabled,false);
  assert.equal((await req('closures/999','PUT',input())).status,404);assert.equal((await req('profiles/forp_02/preview','POST',{settings:{},date:'2026-12-99'})).status,400);
 }finally{await new Promise(r=>app.close(r));}
});


test('fechamento parcial: antes das 11h segue expediente, início inclusivo e fim exclusivo',async()=>{
 const c={...input('mg','Confraternização'),startTime:'11:00',endTime:'15:00'};
 const db={query:async(sql,args)=>({rows:sql.includes('FROM connect_closures')?[c].filter(r=>r.startsOn<=args[0]&&r.endsOn>=args[0]):[],rowCount:1})};
 const base={msg:text('1'),state:{state:'menu'},profile:regional,numberId:'waha_test',contactHash:'hash'};
 for(const [stamp,expected] of [['2026-12-15T13:59:00Z',false],['2026-12-15T14:00:00Z',true],['2026-12-15T17:59:00Z',true],['2026-12-15T18:00:00Z',false],['2026-12-16T14:00:00Z',false]]){
  const plan=await planForDate(db,{...base,date:new Date(stamp)});assert.equal(plan.payload.text.body.includes('Confraternização'),expected,stamp);
 }
 assert.throws(()=>validateClosure({...c,startTime:'15:00',endTime:'15:00'}),e=>e.status===400);
 assert.throws(()=>validateClosure({...c,startTime:'24:00'}),e=>e.status===400);
 assert.throws(()=>validateClosure({...c,endTime:'24:01'}),e=>e.status===400);
 assert.equal(validateClosure({...c,endTime:'24:00'}).endTime,'24:00');
});
test('intervalo contínuo entre datas respeita hora inicial e final inclusive/exclusivo',async()=>{
 const c={...input('all','Fechado',{endsOn:'2026-12-17'}),startTime:'11:00',endTime:'08:00'};
 const db={query:async(sql,args)=>({rows:[c].filter(r=>r.startsOn<=args[0]&&r.endsOn>=args[0])})};
 for(const [d,h,n] of [['2026-12-15','10:59',0],['2026-12-15','11:00',1],['2026-12-16','00:00',1],['2026-12-17','07:59',1],['2026-12-17','08:00',0]])assert.equal((await activeClosures(db,d,h)).length,n);
});
