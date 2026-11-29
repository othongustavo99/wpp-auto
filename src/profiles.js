import {branches} from './automation.js';

export const confirmedRoutes=Object.freeze({cambui:'forp_02',camanducaia:'forp_02',monte_verde:'forp_02',joanopolis:'forp_03',braganca:'forp_01'});
export const profileIds=Object.freeze(['forp_01','forp_02','forp_03']);
export const defaults=Object.freeze({days:['Mon','Tue','Wed','Thu','Fri'],start:'08:00',end:'17:00',busy:false,automationEnabled:true,messages:{
 directOpen:'Olá! Você está falando diretamente com a unidade {unidade} da FORP Segurança & Saúde do Trabalho. Seja bem-vindo(a)! Recebemos seu contato e nossa equipe dará continuidade ao atendimento assim que possível.',
 directClosed:'Olá! Você está falando diretamente com a unidade {unidade} da FORP Segurança & Saúde do Trabalho. Seja bem-vindo(a)! No momento, estamos fora do expediente. Nosso horário de atendimento é {horario}. Retornaremos no próximo expediente.',
 menuOpen:'Olá! Seja bem-vindo à FORP Segurança & Saúde do Trabalho. Para encaminhar você diretamente ao WhatsApp da unidade desejada, selecione uma das opções abaixo.',
 menuClosed:'Olá! Seja bem-vindo à FORP Segurança & Saúde do Trabalho. No momento, estamos fora do expediente ({horario}). Selecione a unidade desejada para adiantar seu atendimento.',
 selectedOpen:'Você selecionou a unidade FORP — {unidade}.',
 selectedClosed:'Você selecionou a unidade FORP — {unidade}. No momento, estamos fora do expediente ({horario}).',
 busy:'Nossa equipe está em atendimento no momento. Por gentileza, aguarde; retornaremos assim que possível.',
 prompt:'Para agilizar, informe seu nome, empresa e motivo do contato, sem enviar dados médicos ou informações sensíveis.',
 invalid:'Não identificamos a unidade. Selecione uma opção na lista ou digite MENU para abrir novamente.'
}});
const dayNames={Mon:'segunda',Tue:'terça',Wed:'quarta',Thu:'quinta',Fri:'sexta',Sat:'sábado',Sun:'domingo'};
const timeValid=s=>typeof s==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s);
const normalize=s=>String(s??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();
export function validateSettings(raw={}){
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('Invalid profile settings');
 if(Object.keys(raw).some(k=>!Object.hasOwn(defaults,k))||('messages' in raw&&(!raw.messages||typeof raw.messages!=='object'||Array.isArray(raw.messages))))throw Error('Invalid profile fields');
 const s={...defaults,...raw,messages:{...defaults.messages,...raw.messages}};
 if(!Array.isArray(s.days)||!s.days.length||new Set(s.days).size!==s.days.length||!s.days.every(d=>Object.hasOwn(dayNames,d))||!timeValid(s.start)||!timeValid(s.end)||s.start>=s.end||typeof s.busy!=='boolean'||typeof s.automationEnabled!=='boolean')throw Error('Invalid schedule');
 for(const [k,v] of Object.entries(s.messages))if(!Object.hasOwn(defaults.messages,k)||typeof v!=='string'||!v.trim()||v.length>700||/\{(?!unidade\}|horario\})/.test(v))throw Error('Invalid profile message');
 return s;
}
export function profileOpen(date,s,tz='America/Sao_Paulo'){
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:tz,weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(date).map(x=>[x.type,x.value]));
 const hm=`${p.hour}:${p.minute}`;return s.days.includes(p.weekday)&&hm>=s.start&&hm<s.end;
}
function render(template,s,branch=''){
 const days=['Mon','Tue','Wed','Thu','Fri'].every(d=>s.days.includes(d))&&s.days.length===5?'de segunda a sexta-feira':s.days.map(d=>dayNames[d]).join(', ');
 return template.replaceAll('{unidade}',branch).replaceAll('{horario}',`${days}, das ${s.start} às ${s.end}`);
}
const text=body=>({type:'text',text:{body,preview_url:false}});
const order=['monte_verde','camanducaia','cambui','braganca','joanopolis'];
export function normalizeDestinationPhone(value){
 if(value===null||value===undefined||value==='')return null;
 if(typeof value!=='string')throw Error('Telefone de destino inválido');
 const digits=value.replace(/\D/g,'');
 const full=digits.startsWith('55')?digits:`55${digits}`;
 if(!/^55\d{10,11}$/.test(full)||full.slice(2,4)==='00'||/^0+$/.test(full.slice(4)))throw Error('Informe DDD e telefone brasileiro válido com 10 ou 11 dígitos');
 return full;
}
export const branchOrder=Object.freeze(order);
export function makeProfile(id,ids,raw={},destinations={}){
 if(!profileIds.includes(id)||!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length||ids.some(x=>!branches.some(b=>b.id===x)))throw Error('Invalid branch profile');
 if(!destinations||typeof destinations!=='object'||Array.isArray(destinations))throw Error('Invalid branch destinations');
 const profileBranches=order.filter(x=>ids.includes(x)).map(x=>{
  const b=branches.find(b=>b.id===x);
  return {...b,destinationPhone:normalizeDestinationPhone(destinations[x]??null)};
 });
 return {id,branches:profileBranches,settings:validateSettings(raw)};
}
export async function loadProfile(client,id){
 const r=await client.query(`SELECT p.settings,ARRAY(SELECT b.id FROM connect_branches b WHERE b.number_id=p.number_id ORDER BY b.id) AS branch_ids,COALESCE((SELECT jsonb_object_agg(b.id,b.destination_phone) FROM connect_branches b WHERE b.number_id=p.number_id),'{}'::jsonb) AS branch_destinations FROM connect_profiles p WHERE p.number_id=$1`,[id]);
 if(!r.rows[0])throw Error('Profile not configured');
 return makeProfile(id,r.rows[0].branch_ids,r.rows[0].settings,r.rows[0].branch_destinations??{});
}
export async function updateBranchDestinations(pool,destinations){
 if(!destinations||typeof destinations!=='object'||Array.isArray(destinations)||Object.keys(destinations).length===0)throw Error('Informe ao menos um destino');
 const allowed=new Set(branches.map(b=>b.id));
 const normalized=Object.entries(destinations).map(([id,value])=>{
  if(!allowed.has(id))throw Error('Unidade inválida');
  return [id,normalizeDestinationPhone(value)];
 });
 const c=await pool.connect();
 try{
  await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(40400301)');
  for(const [id,phone] of normalized){const r=await c.query('UPDATE connect_branches SET destination_phone=$2 WHERE id=$1',[id,phone]);if(r.rowCount!==1)throw Error('Unidade ausente no banco');}
  await c.query('COMMIT');return normalized.map(([id,phone])=>({id,phone}));
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
function selectedBranchMessage(branch,kind,settings,open){
 const heading=render(settings.messages[kind],settings,branch.name);
 if(branch.destinationPhone){
  const prefill=`Olá! Fui direcionado pelo atendimento da FORP e gostaria de falar com a unidade ${branch.name}.`;
  const url=`https://wa.me/${branch.destinationPhone}?text=${encodeURIComponent(prefill)}`;
  return `${heading}\n\nPara continuar diretamente com a equipe de ${branch.name}, toque no link abaixo. O WhatsApp abrirá uma nova conversa com a unidade e a mensagem ficará pronta para você enviar:\n${url}\n\n${open?'':'A equipe responderá no próximo expediente.'} Por favor, não envie dados médicos ou informações sensíveis por este canal.`;
 }
 return `${heading}\n\nO número exclusivo de WhatsApp desta unidade ainda está sendo confirmado. Para não direcionar você incorretamente, digite MENU para voltar às opções ou aguarde nosso retorno neste canal.\nPor favor, não envie dados médicos ou informações sensíveis por aqui.`;
}
export function decideProfile(msg,state,profile,open){
 const {settings:s,branches:units}=profile,m=s.messages;
 if(!s.automationEnabled)return null;
 const typed=msg.type==='text'?normalize(msg.text?.body):'';
 const selected=msg.type==='interactive'&&msg.interactive?.type==='list_reply'?msg.interactive.list_reply?.id:'';
 const directWelcome=(branch,kind)=>({next:'handoff',branch:branch.id,routeStatus:'same_number',payload:text([render(m[kind],s,branch.name),open&&s.busy?render(m.busy,s,branch.name):'',render(m.prompt,s,branch.name)].filter(Boolean).join('\n\n'))});
 if(units.length===1){if(!state||typed==='menu')return directWelcome(units[0],open?'directOpen':'directClosed');return null;}
 const show=()=>({next:'menu',payload:{type:'interactive',interactive:{type:'list',body:{text:render(m[open?'menuOpen':'menuClosed'],s)},footer:{text:'FORP | Atendimento'},action:{button:'Escolher unidade',sections:[{title:'Unidades FORP',rows:units.map(b=>({id:b.id,title:b.name}))}]}}}});
 if(typed==='menu'||!state)return show();
 if(state==='handoff')return null;
 const b=units.find((b,i)=>selected===b.id||typed===String(i+1)||typed===normalize(b.name));
 if(b){
  const payload=text(selectedBranchMessage(b,open?'selectedOpen':'selectedClosed',s,open));
  return {next:'handoff',branch:b.id,routeStatus:b.destinationPhone?'link_offered':'destination_pending',payload};
 }
 if(state==='menu'&&['text','interactive'].includes(msg.type))return {next:'reminded',payload:text(render(m.invalid,s))};
 return null;
}
