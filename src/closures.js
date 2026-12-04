import {decideProfile, profileOpen, render} from './profiles.js';

const region = Object.freeze({braganca:'sp',joanopolis:'sp',cambui:'mg',monte_verde:'mg',camanducaia:'mg'});
const scopes = new Set(['all','sp','mg',...Object.keys(region)]);
const bad = message => Object.assign(new Error(message), {status:400});
export function validDay(value) {
  return typeof value==='string' && /^[1-9]\d{3}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0,10)===value;
}
export function localDay(date,tz='America/Sao_Paulo') {
  const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(date).map(x=>[x.type,x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
export function validClock(value, end=false) {
  return typeof value==='string' && (/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)||(end&&value==='24:00'));
}
export function localClock(date,tz='America/Sao_Paulo') {
  const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:tz,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(date).map(x=>[x.type,x.value]));
  return `${p.hour}:${p.minute}`;
}
export function validateClosure(raw) {
  if(!raw || typeof raw!=='object' || Array.isArray(raw))throw bad('Informe os dados da exceção.');
  const {scope,startsOn,endsOn,enabled,startTime='00:00',endTime='24:00'}=raw;
  const title=typeof raw.title==='string'?raw.title.trim():'';
  const message=typeof raw.message==='string'?raw.message.trim():'';
  if(!title||title.length>100||!message||message.length>700||!scopes.has(scope)||typeof enabled!=='boolean'||!validDay(startsOn)||!validDay(endsOn)||endsOn<startsOn||!validClock(startTime)||!validClock(endTime,true)||(startsOn===endsOn&&startTime>=endTime))throw bad('Confira o nome, abrangência, datas, horários e mensagem (até 700 caracteres).');
  return {title,scope,startsOn,endsOn,message,enabled,startTime,endTime};
}
const columns='id::text AS id,title,scope,starts_on::text AS "startsOn",ends_on::text AS "endsOn",message,enabled,start_time AS "startTime",end_time AS "endTime"';
export async function listClosures(db) {
  return (await db.query(`SELECT ${columns} FROM connect_closures ORDER BY starts_on DESC,id DESC`)).rows;
}
export async function activeClosures(db,day,clock='12:00') {
  if(!validDay(day)||!validClock(clock))throw bad('Data ou horário inválido.');
  const rows=(await db.query(`SELECT ${columns} FROM connect_closures WHERE enabled AND starts_on<=$1::date AND ends_on>=$1::date ORDER BY id DESC`,[day])).rows;
  return rows.filter(c=>(day>c.startsOn||clock>=(c.startTime??'00:00'))&&(day<c.endsOn||clock<(c.endTime??'24:00')));
}
export async function saveClosure(pool,raw,id=null) {
  const c=validateClosure(raw);
  if(id!==null && !/^[1-9]\d{0,17}$/.test(id))throw bad('Identificador inválido.');
  const db=await pool.connect();let begun=false;
  try {
    await db.query('BEGIN');begun=true;
    await db.query('SELECT pg_advisory_xact_lock(40400313)');
    if(c.enabled){
      const conflict=await db.query(`SELECT id FROM connect_closures WHERE enabled AND scope=$1 AND starts_on<=$3::date AND ends_on>=$2::date AND ($4::bigint IS NULL OR id<>$4::bigint) LIMIT 1`,[c.scope,c.startsOn,c.endsOn,id]);
      if(conflict.rows.length)throw Object.assign(new Error('Já existe uma exceção ativa com a mesma abrangência nesse período. Edite ou desative a anterior.'),{status:409});
    }
    const args=[c.title,c.scope,c.startsOn,c.endsOn,c.message,c.enabled,c.startTime,c.endTime];
    const result=id===null?await db.query(`INSERT INTO connect_closures(title,scope,starts_on,ends_on,message,enabled,start_time,end_time) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING ${columns}`,args):await db.query(`UPDATE connect_closures SET title=$1,scope=$2,starts_on=$3,ends_on=$4,message=$5,enabled=$6,start_time=$7,end_time=$8,updated_at=now() WHERE id=$9 RETURNING ${columns}`,[...args,id]);
    if(!result.rows[0])throw Object.assign(new Error('Exceção não encontrada.'),{status:404});
    await db.query('COMMIT');begun=false;return result.rows[0];
  }catch(e){if(begun)await db.query('ROLLBACK').catch(()=>{});throw e;}finally{db.release();}
}
export function closureFor(rows,branchId) {
  if(!Object.hasOwn(region,branchId))return null;
  // Same-scope overlaps are rejected on write; narrower scope always wins.
  for(const scope of [branchId,region[branchId],'all']){
    const found=rows.find(row=>row.enabled===true&&row.scope===scope);
    if(found)return found;
  }
  return null;
}
const text=body=>({type:'text',text:{body,preview_url:false}});
const substitute=(message,branch)=>message.replaceAll('{unidade}',branch.name);

// Keep the existing weekly and handoff rules intact when no exception applies.
// The regional menu stays available even if every unit is closed.
export function decideClosureAware(msg,state,profile,open,rows=[]) {
  const session=typeof state==='string'?{state}:state??{};
  if(!profile.settings.automationEnabled||['PAUSED','CLOSED'].includes(session.state))return null;
  const plan=decideProfile(msg,state,profile,open);
  if(plan?.next==='menu'){
    const applicable=profile.branches.map(b=>closureFor(rows,b.id));
    if(applicable.some(Boolean)){
      const common=applicable.every(c=>c&&c.message===applicable[0]?.message)&&!applicable[0].message.includes('{unidade}')?applicable[0].message:null;
      const body=['Olá! Seja bem-vindo(a) ao atendimento regional da FORP.',common??'Hoje há alteração no funcionamento de uma ou mais unidades.','Selecione a unidade para conferir o aviso. Seu atendimento continua neste mesmo WhatsApp.'].join('\n\n');
      return {...plan,payload:{...plan.payload,interactive:{...plan.payload.interactive,body:{text:body}}}};
    }
    return plan;
  }
  const known=plan?.branch??(session.state==='handoff'?session.branch_id??(profile.branches.length===1?profile.branches[0].id:null):null);
  const branch=profile.branches.find(b=>b.id===known);
  const exception=branch&&closureFor(rows,branch.id);
  if(!exception)return plan;
  const heading=`Olá! Você está falando com o atendimento da FORP referente à unidade ${branch.name}. Seu atendimento continua neste mesmo WhatsApp.`;
  const body=[heading,substitute(exception.message,branch),plan?render(profile.settings.messages.prompt,profile.settings,branch.name):''].filter(Boolean).join('\n\n');
  return {...(plan??{next:'handoff',branch:branch.id,attempts:session.attempts??0}),payload:text(body),closureBranch:branch.id,noticeOnly:!plan};
}

export async function planForDate(db,{msg,state,profile,date,tz='America/Sao_Paulo',numberId,contactHash}) {
  const day=localDay(date,tz);
  const rows=await activeClosures(db,day,localClock(date,tz));
  const plan=decideClosureAware(msg,state,profile,profileOpen(date,profile.settings,tz),rows);
  if(!plan?.closureBranch)return plan;
  // Mark before sending, matching the existing at-most-once policy on uncertain sends.
  const mark=await db.query(`INSERT INTO connect_closure_notices(number_id,contact_hash,branch_id,notice_day) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`,[numberId,contactHash,plan.closureBranch,day]);
  if(plan.noticeOnly && mark.rowCount!==1)return null;
  return plan;
}
