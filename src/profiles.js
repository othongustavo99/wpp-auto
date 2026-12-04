import {branches} from './automation.js';

export const profileIds=Object.freeze(['forp_01','forp_02','forp_03']);
export const profileAssignments=Object.freeze({
 forp_01:['braganca'],
 forp_02:['cambui','monte_verde','camanducaia'],
 forp_03:['joanopolis'],
});
export function exactProfileBranches(id,ids){
 const expected=profileAssignments[id];
 return Array.isArray(expected)&&Array.isArray(ids)&&ids.length===expected.length&&new Set(ids).size===expected.length&&expected.every(x=>ids.includes(x));
}
export const defaults=Object.freeze({days:['Mon','Tue','Wed','Thu','Fri'],start:'08:00',end:'17:00',busy:false,automationEnabled:true,sessionTtlHours:24,maxSelectionAttempts:1,messages:{
 directOpen:'Olá! Você está falando diretamente com a unidade {unidade} da FORP Segurança & Saúde do Trabalho. Seja bem-vindo(a)! Recebemos seu contato e nossa equipe dará continuidade ao atendimento assim que possível.',
 directClosed:'Olá! Você está falando diretamente com a unidade {unidade} da FORP Segurança & Saúde do Trabalho. Seja bem-vindo(a)! No momento, estamos fora do expediente. Nosso horário de atendimento é {horario}. Retornaremos no próximo expediente.',
 menuOpen:'Olá! Seja bem-vindo(a) ao atendimento regional da FORP Segurança & Saúde do Trabalho. Este número atende Cambuí, Monte Verde e Camanducaia. Selecione a unidade relacionada ao seu atendimento. Você continuará nesta mesma conversa.',
 menuClosed:'Olá! Seja bem-vindo(a) ao atendimento regional da FORP Segurança & Saúde do Trabalho. Este número atende Cambuí, Monte Verde e Camanducaia. No momento, estamos fora do expediente ({horario}). Selecione a unidade relacionada ao seu atendimento. Você continuará nesta mesma conversa.',
 selectedOpen:'Perfeito! Você está falando com o atendimento da FORP referente à unidade {unidade}. Seu atendimento continuará por este mesmo WhatsApp. Nossa equipe dará continuidade assim que possível.',
 selectedClosed:'Perfeito! Você está falando com o atendimento da FORP referente à unidade {unidade}. Seu atendimento continuará por este mesmo WhatsApp. No momento, estamos fora do expediente ({horario}) e retornaremos no próximo horário de atendimento.',
 busy:'Nossa equipe está em atendimento no momento. Por gentileza, aguarde; retornaremos assim que possível.',
 prompt:'Para agilizar, informe seu nome, empresa e motivo do contato. Não envie dados médicos ou informações sensíveis por aqui.',
 invalid:'Não identificamos a unidade. Responda com 1, 2 ou 3, informe o nome da unidade ou digite MENU para abrir novamente.'
}});
const dayNames={Mon:'segunda',Tue:'terça',Wed:'quarta',Thu:'quinta',Fri:'sexta',Sat:'sábado',Sun:'domingo'};
const timeValid=s=>typeof s==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s);
const normalize=s=>String(s??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();
const compactWords=s=>` ${normalize(s).replace(/[^a-z0-9]+/g,' ').trim()} `;

/**
 * Resolves a branch mentioned in a natural-language reply. It accepts a branch
 * name inside a short phrase ("quero Cambuí", "atendimento em Monte Verde")
 * but fails closed when the text mentions more than one allowed branch.
 */
export function resolveProfileBranchText(value, allowedBranches) {
 const source=compactWords(value);
 if(!source.trim()||!Array.isArray(allowedBranches))return null;
 const aliases={
  cambui:['cambui'],
  monte_verde:['monte verde','monteverde'],
  camanducaia:['camanducaia'],
  braganca:['braganca','braganca paulista'],
  joanopolis:['joanopolis'],
 };
 const matches=allowedBranches.filter(branch=>{
  const names=[branch.name,...(aliases[branch.id]??[])].map(compactWords);
  return names.some(name=>name.trim()&&source.includes(name));
 });
 return matches.length===1?matches[0]:null;
}
export function validateSettings(raw={}){
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('Invalid profile settings');
 if(Object.keys(raw).some(k=>!Object.hasOwn(defaults,k))||('messages' in raw&&(!raw.messages||typeof raw.messages!=='object'||Array.isArray(raw.messages))))throw Error('Invalid profile fields');
 const s={...defaults,...raw,messages:{...defaults.messages,...raw.messages}};
 if(!Array.isArray(s.days)||!s.days.length||new Set(s.days).size!==s.days.length||!s.days.every(d=>Object.hasOwn(dayNames,d))||!timeValid(s.start)||!timeValid(s.end)||s.start>=s.end||typeof s.busy!=='boolean'||typeof s.automationEnabled!=='boolean'||!Number.isInteger(s.sessionTtlHours)||s.sessionTtlHours<1||s.sessionTtlHours>168||!Number.isInteger(s.maxSelectionAttempts)||s.maxSelectionAttempts<0||s.maxSelectionAttempts>5)throw Error('Invalid schedule');
 for(const [k,v] of Object.entries(s.messages))if(!Object.hasOwn(defaults.messages,k)||typeof v!=='string'||!v.trim()||v.length>700||/\{(?!unidade\}|horario\})/.test(v))throw Error('Invalid profile message');
 return s;
}
export function profileOpen(date,s,tz='America/Sao_Paulo'){
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:tz,weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(date).map(x=>[x.type,x.value]));
 const hm=`${p.hour}:${p.minute}`;return s.days.includes(p.weekday)&&hm>=s.start&&hm<s.end;
}
export function render(template,s,branch=''){
 const days=['Mon','Tue','Wed','Thu','Fri'].every(d=>s.days.includes(d))&&s.days.length===5?'de segunda a sexta-feira':s.days.map(d=>dayNames[d]).join(', ');
 return template.replaceAll('{unidade}',branch).replaceAll('{horario}',`${days}, das ${s.start} às ${s.end}`);
}
const text=body=>({type:'text',text:{body,preview_url:false}});
// The order of the regional menu is the order agreed with FORP. All units stay on the incoming WhatsApp number.
const order=['cambui','monte_verde','camanducaia','braganca','joanopolis'];
export const branchOrder=Object.freeze(order);
export function makeProfile(id,ids,raw={}){
 if(!profileIds.includes(id)||!exactProfileBranches(id,ids))throw Error('Invalid branch profile');
 const profileBranches=order.filter(x=>ids.includes(x)).map(x=>branches.find(b=>b.id===x));
 return {id,branches:profileBranches,settings:validateSettings(raw)};
}
export async function loadProfile(client,id){
 const r=await client.query(`SELECT p.settings,ARRAY(SELECT b.id FROM connect_branches b WHERE b.number_id=p.number_id ORDER BY b.id) AS branch_ids FROM connect_profiles p WHERE p.number_id=$1`,[id]);
 if(!r.rows[0])throw Error('Profile not configured');
 return makeProfile(id,r.rows[0].branch_ids,r.rows[0].settings);
}
function selectedBranchMessage(branch,kind,settings,open){
 const parts=[
  render(settings.messages[kind],settings,branch.name),
  open&&settings.busy?render(settings.messages.busy,settings,branch.name):'',
  render(settings.messages.prompt,settings,branch.name),
 ].filter(Boolean);
 return parts.join('\n\n');
}
export function decideProfile(msg,state,profile,open){
 const {settings:s,branches:units}=profile,m=s.messages;
 const session=typeof state==='string'?{state,attempts:state==='reminded'?1:0}:state??{state:null,attempts:0};
 const attempts=Number.isInteger(session.attempts)&&session.attempts>=0?session.attempts:0;
 if(!s.automationEnabled)return null;
 const typed=msg.type==='text'?normalize(msg.text?.body):'';
 const selected=msg.type==='interactive'&&msg.interactive?.type==='list_reply'?msg.interactive.list_reply?.id:'';
 const directWelcome=(branch,kind)=>({next:'handoff',branch:branch.id,payload:text([render(m[kind],s,branch.name),open&&s.busy?render(m.busy,s,branch.name):'',render(m.prompt,s,branch.name)].filter(Boolean).join('\n\n'))});
 // Bragança and Joanópolis have dedicated incoming numbers: one greeting only, no menu.
 if(units.length===1)return session.state?null:directWelcome(units[0],open?'directOpen':'directClosed');
 const show=()=>({next:'menu',attempts:0,payload:{type:'interactive',interactive:{type:'list',body:{text:render(m[open?'menuOpen':'menuClosed'],s)},footer:{text:'FORP | Atendimento'},action:{button:'Escolher unidade',sections:[{title:'Unidades FORP',rows:units.map(b=>({id:b.id,title:b.name}))}]}}}});
 // MENU deliberately restarts the selection flow, including after human handoff.
 if(typed==='menu'||!session.state)return show();
 if(session.state==='handoff')return null;
 const phraseBranch=resolveProfileBranchText(typed,units);
 const b=units.find((b,i)=>selected===b.id||typed===String(i+1)||phraseBranch?.id===b.id);
 if(b){
  return {next:'handoff',attempts,branch:b.id,routeStatus:'same_number',payload:text(selectedBranchMessage(b,open?'selectedOpen':'selectedClosed',s,open))};
 }
 if(['menu','reminded'].includes(session.state)&&['text','interactive'].includes(msg.type)&&attempts<s.maxSelectionAttempts)return {next:'reminded',attempts:attempts+1,payload:text(render(m.invalid,s))};
 return null;
}
