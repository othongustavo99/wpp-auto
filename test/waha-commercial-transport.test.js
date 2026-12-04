import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWahaClient } from '../src/waha.js';

const payload={type:'text',text:{body:'Olá, teste.'}};

test('envio comercial usa a sessão correta e revalida identidade antes de enviar',async()=>{
 const calls=[];
 const client=createWahaClient({base:'http://waha.railway.internal:3000',key:'secret',expected:'55119988402678',fetchImpl:async(url,options)=>{
  calls.push([url,options]);
  if(url.endsWith('/api/sessions/forp_demais'))return new Response(JSON.stringify({name:'forp_demais',status:'WORKING',me:{id:'5535988850459@c.us'},config:{metadata:{'connect.owner':'40hz-connect-forp','connect.number_id':'forp_02'}}}),{headers:{'Content-Type':'application/json'}});
  return new Response(JSON.stringify({id:'wamid.commercial.123456789'}),{headers:{'Content-Type':'application/json'}});
 }});
 const id=await client.sendToSession('forp_demais','5511999990000@c.us','5535988850459',payload);
 assert.equal(id,'wamid.commercial.123456789');assert.equal(calls.length,2);
 assert.equal(calls[1][0],'http://waha.railway.internal:3000/api/sendText');
 const body=JSON.parse(calls[1][1].body);assert.equal(body.session,'forp_demais');assert.equal(body.chatId,'5511999990000@c.us');
});

test('envio comercial aceita LID validado no webhook e recusa grupo, sessão errada ou identidade divergente',async()=>{
 let sends=0;
 const good=createWahaClient({base:'http://waha.railway.internal:3000',key:'secret',fetchImpl:async(url)=>{
  if(url.endsWith('/api/sessions/forp_braganca'))return new Response(JSON.stringify({name:'forp_braganca',status:'WORKING',me:{id:'5511999903346@c.us'},metadata:{'connect.owner':'40hz-connect-forp','connect.number_id':'forp_01'}}),{headers:{'Content-Type':'application/json'}});
  if(url.endsWith('/api/sendText'))sends++;return new Response(JSON.stringify({id:'wamid.test123456'}),{headers:{'Content-Type':'application/json'}});
 }});
 assert.match(await good.sendToSession('forp_braganca','123456789012345@lid','5511999903346',payload),/^wamid/);
 await assert.rejects(()=>good.sendToSession('forp_braganca','123456789-123456@g.us','5511999903346',payload));
 await assert.rejects(()=>good.sendToSession('connect_test','5511999990000@c.us','5511999903346',payload));
 const wrong=createWahaClient({base:'http://waha.railway.internal:3000',key:'secret',fetchImpl:async()=>new Response(JSON.stringify({name:'forp_braganca',status:'WORKING',me:{id:'5511888887777@c.us'}}),{headers:{'Content-Type':'application/json'}})});
 await assert.rejects(()=>wrong.sendToSession('forp_braganca','5511999990000@c.us','5511999903346',payload));
 assert.equal(sends,1);
});


test('envio comercial bloqueia sessão sem propriedade confirmada, mesmo com número correto',async()=>{
 for(const metadata of [undefined,{'connect.owner':'other','connect.number_id':'forp_01'},{'connect.owner':'40hz-connect-forp','connect.number_id':'forp_02'}]){
  const calls=[];
  const client=createWahaClient({base:'http://waha.railway.internal:3000',key:'secret',fetchImpl:async(url)=>{
   calls.push(url);return new Response(JSON.stringify({name:'forp_braganca',status:'WORKING',me:{id:'5511999903346@c.us'},metadata}));
  }});
  await assert.rejects(()=>client.sendToSession('forp_braganca','5511999990000@c.us','5511999903346',payload),e=>e.safeReason==='session_owner_mismatch');
  assert.equal(calls.length,1);assert.match(calls[0],/api\/sessions\/forp_braganca$/);
 }
});

test('envio comercial recusa alias desconhecido e associação errada antes de consultar WAHA',async()=>{
 const client=createWahaClient({base:'http://waha.railway.internal:3000',key:'secret',fetchImpl:async()=>{assert.fail('Não pode consultar WAHA');}});
 for(const [name,number] of [['connect_test','5511999903346'],['forp_braganca','5535988850459'],['outra_sessao','5511999903346']]){
  await assert.rejects(()=>client.sendToSession(name,'5511999990000@c.us',number,payload),/destination invalid/);
 }
});

test('envio comercial não chama sendText quando WAHA está indisponível ou em transição',async()=>{
 const metadata={'connect.owner':'40hz-connect-forp','connect.number_id':'forp_01'};
 for(const status of ['STOPPED','STARTING','SCAN_QR_CODE','FAILED','UNKNOWN','api_unavailable']){
  const calls=[];
  const client=createWahaClient({base:'http://waha.railway.internal:3000',key:'secret',fetchImpl:async(url)=>{
   calls.push(url);
   if(status==='api_unavailable')return new Response(JSON.stringify({error:'unavailable'}),{status:503});
   return new Response(JSON.stringify({name:'forp_braganca',status,me:{id:'5511999903346@c.us'},metadata}));
  }});
  await assert.rejects(()=>client.sendToSession('forp_braganca','5511999990000@c.us','5511999903346',payload));
  assert.equal(calls.length,1);assert.match(calls[0],/api\/sessions\/forp_braganca$/);
 }
});

test('Bragança e Joanópolis recusam o telefone invertido e aceitam somente a identidade corrigida',async()=>{
 for(const [name,id,correct,wrong] of [
  ['forp_braganca','forp_01','5511999903346','5511914622444'],
  ['forp_joanopolis','forp_03','5511914622444','5511999903346']
 ]){
  let actual=wrong;let sends=0;
  const client=createWahaClient({base:'http://waha.railway.internal:3000',key:'secret',fetchImpl:async url=>{
   if(url.endsWith('/api/sendText')){sends++;return new Response(JSON.stringify({id:'wamid.correct-number'}));}
   return new Response(JSON.stringify({name,status:'WORKING',me:{id:actual+'@c.us'},metadata:{'connect.owner':'40hz-connect-forp','connect.number_id':id}}));
  }});
  await assert.rejects(()=>client.sendToSession(name,'5511999990000@c.us',wrong,payload),/destination invalid/);
  await assert.rejects(()=>client.sendToSession(name,'5511999990000@c.us',correct,payload),e=>e.safeReason==='identity_not_confirmed');
  assert.equal(sends,0);
  actual=correct;
  assert.equal(await client.sendToSession(name,'5511999990000@c.us',correct,payload),'wamid.correct-number');
  assert.equal(sends,1);
 }
});
