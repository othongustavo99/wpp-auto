import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWahaClient } from '../src/waha.js';

const payload={type:'text',text:{body:'Olá, teste.'}};

test('envio comercial usa a sessão correta e revalida identidade antes de enviar',async()=>{
 const calls=[];
 const client=createWahaClient({base:'http://waha.railway.internal:3000',key:'secret',expected:'55119988402678',fetchImpl:async(url,options)=>{
  calls.push([url,options]);
  if(url.endsWith('/api/sessions/forp_demais'))return new Response(JSON.stringify({name:'forp_demais',status:'WORKING',me:{id:'5535988850459@c.us'}}),{headers:{'Content-Type':'application/json'}});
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
  if(url.endsWith('/api/sessions/forp_braganca'))return new Response(JSON.stringify({name:'forp_braganca',status:'WORKING',me:{id:'5511914622444@c.us'}}),{headers:{'Content-Type':'application/json'}});
  if(url.endsWith('/api/sendText'))sends++;return new Response(JSON.stringify({id:'wamid.test123456'}),{headers:{'Content-Type':'application/json'}});
 }});
 assert.match(await good.sendToSession('forp_braganca','123456789012345@lid','5511914622444',payload),/^wamid/);
 await assert.rejects(()=>good.sendToSession('forp_braganca','123456789-123456@g.us','5511914622444',payload));
 await assert.rejects(()=>good.sendToSession('connect_test','5511999990000@c.us','5511914622444',payload));
 const wrong=createWahaClient({base:'http://waha.railway.internal:3000',key:'secret',fetchImpl:async()=>new Response(JSON.stringify({name:'forp_braganca',status:'WORKING',me:{id:'5511888887777@c.us'}}),{headers:{'Content-Type':'application/json'}})});
 await assert.rejects(()=>wrong.sendToSession('forp_braganca','5511999990000@c.us','5511914622444',payload));
 assert.equal(sends,1);
});
