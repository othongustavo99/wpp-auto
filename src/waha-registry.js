import {forpNumbers} from './numbers.js';
import {exactProfileBranches} from './profiles.js';

// Identidade lógica dos números FORP. Estes aliases não iniciam sessões WAHA.
export const forpWahaSessionDefinitions = Object.freeze([
  Object.freeze({numberId:'forp_01', sessionName:'forp_braganca', profileId:'forp_01', expectedNumber:forpNumbers.forp_01, order:1}),
  Object.freeze({numberId:'forp_02', sessionName:'forp_demais', profileId:'forp_02', expectedNumber:forpNumbers.forp_02, order:2}),
  Object.freeze({numberId:'forp_03', sessionName:'forp_joanopolis', profileId:'forp_03', expectedNumber:forpNumbers.forp_03, order:3}),
]);

const digits=value=>typeof value==='string'&&/^\d{8,15}$/.test(value);
const safeId=value=>typeof value==='string'&&/^[a-z0-9_]{2,64}$/.test(value);

export function maskWahaPhone(value){
  return digits(value)?`••••${value.slice(-4)}`:null;
}

function toRegistryItem(definition,row){
  if(!row){
    return {
      numberId:definition.numberId,
      sessionName:definition.sessionName,
      profileId:definition.profileId,
      expectedNumber:maskWahaPhone(definition.expectedNumber),
      companyId:'forp',
      label:null,
      branches:[],
      configured:false,
      connectionEnabled:false,
      automationEnabled:false,
      status:'MISSING',
      issues:['registry_row_missing'],
    };
  }

  const issues=[];
  if(row.session_name!==definition.sessionName)issues.push('session_name_mismatch');
  if(row.expected_number!==definition.expectedNumber)issues.push('expected_number_mismatch');
  if(row.display_number!==definition.expectedNumber)issues.push('registered_number_mismatch');
  if(row.profile_id!==definition.profileId)issues.push('profile_mismatch');
  if(row.company_id!=='forp')issues.push('company_mismatch');
  if(row.is_test!==false)issues.push('commercial_number_marked_as_test');
  if(typeof row.connection_enabled!=='boolean'||typeof row.automation_enabled!=='boolean')issues.push('invalid_activation_flags');
  if(row.automation_enabled===true&&row.connection_enabled!==true)issues.push('automation_without_connection');
  const branches=Array.isArray(row.branch_ids)?row.branch_ids.filter(x=>safeId(x)):[];
  if(!branches.length)issues.push('branches_not_assigned');
  else if(!exactProfileBranches(definition.profileId,row.branch_ids))issues.push('branch_assignment_mismatch');
  return {
    numberId:definition.numberId,
    sessionName:definition.sessionName,
    profileId:definition.profileId,
    expectedNumber:maskWahaPhone(definition.expectedNumber),
    registeredNumber:maskWahaPhone(row.display_number),
    companyId:row.company_id??null,
    companyName:typeof row.company_name==='string'?row.company_name:null,
    label:typeof row.label==='string'?row.label:null,
    branches,
    configured:issues.length===0,
    connectionEnabled:row.connection_enabled===true,
    automationEnabled:row.automation_enabled===true,
    status:typeof row.status==='string'?row.status:'UNKNOWN',
    lastStatusAt:row.last_status_at??null,
    lastErrorCode:typeof row.last_error_code==='string'?row.last_error_code:null,
    issues,
  };
}

const registrySql=`
  SELECT ws.number_id, ws.session_name, ws.expected_number, ws.profile_id,
         ws.connection_enabled, ws.automation_enabled, ws.status,
         ws.last_status_at, ws.last_error_code,
         n.label, n.display_number, n.is_test, n.company_id,
         c.name AS company_name,
         ARRAY(
           SELECT b.id FROM connect_branches b
           WHERE b.number_id = n.id
           ORDER BY CASE b.id
             WHEN 'cambui' THEN 1 WHEN 'monte_verde' THEN 2
             WHEN 'camanducaia' THEN 3 WHEN 'braganca' THEN 4
             WHEN 'joanopolis' THEN 5 ELSE 99 END, b.id
         ) AS branch_ids
  FROM connect_waha_sessions ws
  JOIN connect_numbers n ON n.id = ws.number_id
  LEFT JOIN connect_companies c ON c.id = n.company_id
  ORDER BY CASE ws.number_id
    WHEN 'forp_01' THEN 1 WHEN 'forp_02' THEN 2 WHEN 'forp_03' THEN 3 ELSE 99 END
`;

export async function listWahaSessionRegistry(pool){
  if(!pool||typeof pool.query!=='function')throw new TypeError('PostgreSQL pool inválido');
  const result=await pool.query(registrySql);
  const byId=new Map((Array.isArray(result?.rows)?result.rows:[]).map(row=>[row.number_id,row]));
  return forpWahaSessionDefinitions.map(definition=>toRegistryItem(definition,byId.get(definition.numberId)));
}

// Retorna o telefone completo somente para uso interno pelo backend. Nunca exponha este
// objeto diretamente em rotas administrativas ou logs.
export async function getWahaSessionConfig(pool,numberId){
  const definition=forpWahaSessionDefinitions.find(item=>item.numberId===numberId);
  if(!definition)throw Object.assign(Error('Número FORP desconhecido'),{status:404});
  if(!pool||typeof pool.query!=='function')throw new TypeError('PostgreSQL pool inválido');
  const result=await pool.query(`
    SELECT ws.number_id, ws.session_name, ws.expected_number, ws.profile_id,
           ws.connection_enabled, ws.automation_enabled, ws.status,
           n.display_number, n.company_id, n.is_test
    FROM connect_waha_sessions ws
    JOIN connect_numbers n ON n.id=ws.number_id
    WHERE ws.number_id=$1
  `,[numberId]);
  const row=result?.rows?.[0];
  const valid=row&&row.session_name===definition.sessionName&&
    row.expected_number===definition.expectedNumber&&row.display_number===definition.expectedNumber&&
    row.profile_id===definition.profileId&&row.company_id==='forp'&&row.is_test===false;
  if(!valid)throw Object.assign(Error('Cadastro da sessão não confere com a configuração oficial'),{status:409});
  return {
    numberId:definition.numberId,
    sessionName:definition.sessionName,
    expectedNumber:definition.expectedNumber,
    profileId:definition.profileId,
    connectionEnabled:row.connection_enabled===true,
    automationEnabled:row.automation_enabled===true,
    status:row.status,
  };
}
