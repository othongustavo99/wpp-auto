import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createWahaClient,createWahaDiagnostics} from '../src/waha.js';

const config={
  base:'http://waha.internal:3000',
  key:'waha-api-key-test-only',
  secret:'s'.repeat(64),
  session:'connect_test',
  expected:'5511999991111',
  recipients:['5511999992222']
};
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});
const pool={query:async()=>({rows:[]})};

test('WAHA runtime diagnostics usa apenas GET nos endpoints de leitura',async()=>{
  const calls=[];
  const responses={
    '/ping':{message:'pong'},
    '/health':{status:'ok',details:{'sessionsFiles.space':{status:'up',path:'/app/.sessions',free:5000000000,threshold:104857600}}},
    '/api/server/version':{version:'2026.11.1',engine:'NOWEB',tier:'CORE'},
    '/api/server/status':{startTimestamp:1764660000000,uptime:120000},
    '/api/server/environment?all=false':{WHATSAPP_DEFAULT_ENGINE:'NOWEB',WAHA_NOWEB_WA_VERSION:'auto-web',WAHA_NOWEB_WA_VERSION_FORCE:'false'}
  };
  const client=createWahaClient({...config,fetchImpl:async(url,options)=>{
    const path=url.replace(config.base,'');calls.push({path,method:options.method,apiKey:options.headers['X-Api-Key']});
    if(path==='/api/sessions?all=true')return json([{name:'connect_test',status:'WORKING',me:{id:config.expected+'@c.us'},config:{webhooks:[{hmac:{key:'do-not-expose-this'}}]}}]);
    return json(responses[path]);
  }});
  const report=await createWahaDiagnostics({pool,client,config}).report();
  assert.deepEqual(calls.map(x=>x.method),Array(calls.length).fill('GET'));
  assert.ok(calls.every(x=>x.apiKey===config.key));
  assert.equal(report.api.connection.state,'ok');
  assert.equal(report.runtime.server.version,'2026.11.1');
  assert.equal(report.runtime.server.engine,'NOWEB');
  assert.equal(report.runtime.health.sessionsStorage.path,'/app/.sessions');
  assert.equal(report.runtime.engineConfig.defaultEngine,'NOWEB');
  assert.equal(report.runtime.engineConfig.nowebWaVersion,'auto-web');
});

test('diagnóstico lista somente as quatro sessões conhecidas com estado e propriedade redigidos',async()=>{
  const secret='session-secret-must-not-appear';
  const client={
    list:async()=>[
      {name:'connect_test',status:'STOPPED',me:{id:config.expected+'@c.us'},config:{apiKey:secret}},
      {name:'forp_braganca',status:'STOPPED',config:{metadata:{'connect.owner':'40hz-connect-forp','connect.number_id':'forp_01'},webhooks:[{hmac:{key:secret}}]},me:{id:'5511999993333@c.us'}},
      {name:'forp_demais',status:'WORKING',metadata:{'connect.owner':'third-party','connect.number_id':'forp_02'},me:{id:'5511999994444@c.us'}},
      {name:'forp_joanopolis',status:'WAITING_FOR_SOMETHING',metadata:{'connect.owner':'40hz-connect-forp','connect.number_id':'forp_03'}},
      {name:'unrelated_session',status:'WORKING',me:{id:'5511999995555@c.us'}}
    ]
  };
  const report=await createWahaDiagnostics({pool,client,config}).report();
  assert.equal(report.sessions.state,'ok');
  assert.deepEqual(report.sessions.items.map(x=>x.name),['connect_test','forp_braganca','forp_demais','forp_joanopolis']);
  assert.deepEqual(report.sessions.items.map(x=>x.status),['STOPPED','STOPPED','WORKING','UNKNOWN']);
  assert.equal(report.sessions.items[0].identity,'unknown');
  assert.equal(report.sessions.items[1].owned,true);
  assert.equal(report.sessions.items[2].owned,false);
  assert.equal(report.sessions.items[3].owned,true);
  const serialized=JSON.stringify(report);
  for(const forbidden of [secret,config.expected,'5511999993333','5511999994444','5511999995555','unrelated_session','connect.owner','connect.number_id','webhooks','apiKey'])assert.ok(!serialized.includes(forbidden),`diagnóstico expôs ${forbidden}`);
});

test('falha ao listar sessões não inventa estados nem interrompe o restante do diagnóstico',async()=>{
  const error=Error('private detail');error.httpStatus=503;
  const report=await createWahaDiagnostics({pool,client:{list:async()=>{throw error;}} ,config}).report();
  assert.equal(report.sessions.state,'error');
  assert.equal(report.sessions.httpStatus,503);
  assert.deepEqual(report.sessions.items,[]);
  assert.equal(report.api.connection.state,'error');
});

test('runtime diagnostics nunca devolve chaves, URLs de banco, webhook ou telefone completo',async()=>{
  const secret='secret-that-must-not-appear';
  const client={
    list:async()=>[{name:'connect_test',status:'WORKING',me:{id:config.expected+'@c.us'},config:{webhooks:[{hmac:{key:secret}}]}}],
    serverVersion:async()=>({version:'2026.11.1',engine:'NOWEB',tier:'CORE'}),
    serverStatus:async()=>({startTimestamp:1764660000000,uptime:7200000}),
    health:async()=>({status:'ok',details:{'sessionsFiles.space':{status:'up',path:'/app/.sessions',free:5000000000,threshold:104857600}}}),
    serverEnvironment:async()=>({
      WHATSAPP_DEFAULT_ENGINE:'NOWEB',
      WAHA_NOWEB_WA_VERSION:'auto-web',
      WAHA_NOWEB_WA_VERSION_FORCE:'false',
      WAHA_API_KEY:secret,
      DATABASE_URL:`postgres://user:${secret}@db.internal:5432/app`,
      WHATSAPP_SESSIONS_POSTGRESQL_URL:`postgres://user:${secret}@db.internal:5432/waha`
    })
  };
  const report=await createWahaDiagnostics({pool,client,config}).report();
  const serialized=JSON.stringify(report);
  assert.ok(!serialized.includes(secret));
  assert.ok(!serialized.includes(config.expected));
  assert.ok(!serialized.includes('postgres://'));
  assert.equal(report.runtime.engineConfig.sessionStorageBackend,'postgresql');
  assert.equal(report.runtime.engineConfig.localStoreBaseDir,'/app/.sessions');
  assert.equal(report.runtime.engineConfig.nowebWaVersionForce,false);
});

test('diagnóstico identifica health 503 e volume com indicador em estado down sem quebrar o painel',async()=>{
  const client={
    list:async()=>[],
    serverVersion:async()=>({version:'2026.8.1',engine:'NOWEB',tier:'CORE'}),
    serverStatus:async()=>({startTimestamp:1764660000000,uptime:1000}),
    health:async()=>{const error=Error('WAHA request failed');error.httpStatus=503;error.responseData={status:'error',error:{'sessionsFiles.space':{status:'down',path:'/app/.sessions',free:1000,threshold:104857600}}};throw error;},
    serverEnvironment:async()=>({WHATSAPP_DEFAULT_ENGINE:'NOWEB'})
  };
  const report=await createWahaDiagnostics({pool,client,config}).report();
  assert.equal(report.runtime.health.state,'error');
  assert.equal(report.runtime.health.httpStatus,503);
  assert.equal(report.runtime.health.sessionsStorage.state,'down');
  assert.equal(report.runtime.health.sessionsStorage.path,'/app/.sessions');
});
