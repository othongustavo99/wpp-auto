import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createWahaCommercialWebhook } from '../src/waha-commercial-webhook.js';
import { forpWahaSessionDefinitions } from '../src/waha-registry.js';
import { createApp } from '../src/server.js';

const secret = 'c'.repeat(64);
const owner = '40hz-connect-forp';

function fixture({connectionEnabled = true, automationEnabled = false, status = 'WORKING'} = {}) {
  const rows = new Map(forpWahaSessionDefinitions.map(def => [def.numberId, {
    number_id: def.numberId,
    session_name: def.sessionName,
    expected_number: def.expectedNumber,
    profile_id: def.profileId,
    connection_enabled: connectionEnabled,
    automation_enabled: automationEnabled,
    status,
    display_number: def.expectedNumber,
    company_id: 'forp',
    is_test: false,
  }]));
  const inserts = new Set();
  const diagnostics = [];
  const updates = [];
  const logs = [];
  const pool = { query: async (sql, args = []) => {
    if (sql.includes('FROM connect_waha_sessions ws')) {
      const row = rows.get(args[0]);
      return { rows: row ? [row] : [] };
    }
    if (sql.includes('INSERT INTO connect_diagnostics')) {
      const [key, scope] = args;
      if (inserts.has(key)) return { rowCount: 0 };
      inserts.add(key);
      diagnostics.push({ key, scope });
      return { rowCount: 1 };
    }
    if (sql.includes('UPDATE connect_waha_sessions') && sql.includes('connect_waha_session_events')) {
      const [numberId, connectionEnabled, nextStatus, errorCode, source] = args;
      updates.push({ kind: nextStatus === 'FAILED' && errorCode === 'identity_mismatch' ? 'identity_mismatch' : 'status', numberId, disable: connectionEnabled === false, status: nextStatus, source });
      const row = rows.get(numberId);
      if (row) Object.assign(row, {
        connection_enabled: connectionEnabled === false ? false : row.connection_enabled,
        automation_enabled: connectionEnabled === false || ['STOPPED','FAILED','NOT_CONFIGURED'].includes(nextStatus) ? false : row.automation_enabled,
        status: nextStatus ?? row.status
      });
      return { rowCount: 1, rows: [{number_id:numberId}] };
    }
    throw new Error(`Unexpected SQL in test: ${sql.slice(0, 80)}`);
  }};
  const receiver = createWahaCommercialWebhook({ pool, config: { secret }, log: raw => logs.push(JSON.parse(raw)) });
  const eventFor = (numberId, overrides = {}) => {
    const def = forpWahaSessionDefinitions.find(item => item.numberId === numberId);
    return {
      id: `evt-${numberId}-1`,
      event: 'message',
      session: def.sessionName,
      metadata: { 'connect.owner': owner, 'connect.number_id': numberId },
      me: { id: `${def.expectedNumber}@c.us` },
      payload: {
        id: `false_123456789@c.us_${numberId}_message`,
        from: '5511999990000@c.us',
        fromMe: false,
        hasMedia: false,
        type: 'chat',
        body: 'conteúdo privado que não pode ir para o banco ou log',
        timestamp: Math.floor(Date.now() / 1000),
      },
      ...overrides,
    };
  };
  return { receiver, rows, diagnostics, updates, logs, eventFor };
}

test('roteia somente as três sessões comerciais registradas e confirma proprietário', async () => {
  const f = fixture();
  for (const def of forpWahaSessionDefinitions) {
    const event = f.eventFor(def.numberId);
    assert.equal(f.receiver.handles(event), true);
    assert.equal(await f.receiver.receive(event), true);
  }
  assert.equal(f.diagnostics.length, 3);
  assert.deepEqual(f.diagnostics.map(x => x.scope).sort(), ['forp_01', 'forp_02', 'forp_03']);
  const wrongOwner = f.eventFor('forp_01', { metadata: { 'connect.owner': 'other', 'connect.number_id': 'forp_01' } });
  assert.equal(await f.receiver.receive(wrongOwner), false);
  assert.equal(f.diagnostics.length, 3);
});

test('deduplica evento por HMAC e não grava telefone ou conteúdo da mensagem', async () => {
  const f = fixture();
  const event = f.eventFor('forp_02');
  assert.equal(await f.receiver.receive(event), true);
  assert.equal(await f.receiver.receive(event), false);
  assert.equal(f.diagnostics.length, 1);
  assert.match(f.diagnostics[0].key, /^[a-f0-9]{64}$/);
  const persistedAndLogged = JSON.stringify({ diagnostics: f.diagnostics, logs: f.logs });
  assert.equal(persistedAndLogged.includes('5511999990000'), false);
  assert.equal(persistedAndLogged.includes('conteúdo privado'), false);
  assert.equal(persistedAndLogged.includes(event.payload.id), false);
});

test('classifica primeira mensagem com mídia sem baixar nem guardar o arquivo', async () => {
  const f = fixture();
  const event = f.eventFor('forp_01', { payload: {
    id: 'false_media_01', from: '5511999990000@c.us', fromMe: false,
    hasMedia: true, type: 'image', media: { mimetype: 'image/jpeg', filename: 'documento.jpg', url: 'http://private/file' },
    body: '', timestamp: Math.floor(Date.now() / 1000),
  }});
  assert.equal(await f.receiver.receive(event), true);
  assert.equal(f.logs[0].messageType, 'image');
  assert.equal(f.logs[0].hasMedia, true);
  assert.equal(JSON.stringify(f.logs).includes('documento.jpg'), false);
  assert.equal(JSON.stringify(f.logs).includes('private/file'), false);
});

test('ignora grupos e conexão desativada; automação comercial aguarda worker explícito', async () => {
  const group = fixture();
  assert.equal(await group.receiver.receive(group.eventFor('forp_01', { payload: { id: 'x', from: '123@g.us', fromMe: false } })), false);
  assert.equal(await group.receiver.receive(group.eventFor('forp_01', { payload: { id: 'y', from: '5511999990000@c.us', fromMe: true } })), false);
  assert.equal(group.diagnostics.length, 0);

  const disabled = fixture({ connectionEnabled: false });
  assert.equal(await disabled.receiver.receive(disabled.eventFor('forp_01')), false);
  assert.equal(disabled.diagnostics.length, 0);

  const enabled = fixture({ automationEnabled: true });
  assert.equal(await enabled.receiver.receive(enabled.eventFor('forp_01')), true);
  assert.equal(enabled.diagnostics.length, 1);
});

test('session.status atualiza status, nunca habilita automação e bloqueia identidade divergente', async () => {
  const f = fixture();
  const def = forpWahaSessionDefinitions.find(item => item.numberId === 'forp_03');
  const statusEvent = {
    event: 'session.status', session: def.sessionName,
    metadata: { 'connect.owner': owner, 'connect.number_id': def.numberId },
    me: { id: `${def.expectedNumber}@c.us` }, payload: { status: 'STOPPED' },
  };
  assert.equal(await f.receiver.receive(statusEvent), true);
  assert.equal(f.rows.get('forp_03').status, 'STOPPED');
  assert.equal(f.rows.get('forp_03').connection_enabled, false);
  assert.equal(f.rows.get('forp_03').automation_enabled, false);

  const wrong = { ...statusEvent, payload: { status: 'WORKING' }, me: { id: '5511888887777@c.us' } };
  assert.equal(await f.receiver.receive(wrong), false);
  assert.equal(f.rows.get('forp_03').status, 'FAILED');
  assert.equal(f.rows.get('forp_03').automation_enabled, false);
  assert.ok(f.logs.some(row => row.reason === 'identity_mismatch'));
});

test('webhook HTTP direciona sessão comercial ao router comercial e mantém connect_test no transporte de teste', async () => {
  const secretKey = 'hook-secret';
  const called = [];
  const waha = { hookSecret: secretKey, receive: async event => called.push(`test:${event.session}`) };
  const commercialWaha = {
    handles: event => event.session === 'forp_braganca',
    receive: async event => called.push(`commercial:${event.session}`),
  };
  const server = createApp({ waha, commercialWaha, log: () => {} });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async session => {
    const body = JSON.stringify({ event: 'message', session });
    const signature = createHmac('sha512', secretKey).update(body).digest('hex');
    return fetch(`${base}/webhook/waha`, { method: 'POST', body, headers: {
      'content-type': 'application/json', 'x-webhook-hmac-algorithm': 'sha512', 'x-webhook-hmac': signature,
    }});
  };
  try {
    assert.equal((await post('forp_braganca')).status, 200);
    assert.equal((await post('connect_test')).status, 200);
    assert.deepEqual(called, ['commercial:forp_braganca', 'test:connect_test']);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});


test('evento comercial encaminha entrada para a fila somente pelo worker injetado e detecta takeover humano', async () => {
  const calls=[];
  const automation={
    enqueue:async(numberId,payload)=>{calls.push(['enqueue',numberId,payload.id]);return true;},
    handleOwnMessage:async(numberId,payload)=>{calls.push(['human',numberId,payload.id]);return true;},
  };
  const f=fixture({automationEnabled:true});
  const receiver=createWahaCommercialWebhook({
    pool:f.receiverPool ?? makePoolForReceiver(f),config:{secret},automation,log:raw=>f.logs.push(JSON.parse(raw))
  });
  const inbound=f.eventFor('forp_02');
  assert.equal(await receiver.receive(inbound),true);
  assert.deepEqual(calls[0],['enqueue','forp_02',inbound.payload.id]);
  const human=f.eventFor('forp_02',{event:'message.any',payload:{id:'human-msg-01',from:'5535988850459@c.us',to:'5511999990000@c.us',fromMe:true}});
  assert.equal(await receiver.receive(human),true);
  assert.deepEqual(calls[1],['human','forp_02','human-msg-01']);
});

function makePoolForReceiver(f) {
  // Reuses the fixture's in-memory registry and diagnostics by forwarding its private query behavior.
  const rows=f.rows;
  return {query:async(sql,args=[])=>{
    if(sql.includes('FROM connect_waha_sessions ws')){const row=rows.get(args[0]);return {rows:row?[row]:[]};}
    if(sql.includes('INSERT INTO connect_diagnostics'))return {rowCount:1};
    if(sql.includes('UPDATE connect_waha_sessions') && sql.includes('connect_waha_session_events'))return {rowCount:1,rows:[{number_id:args[0]}]};
    throw new Error('Unexpected SQL in receiver injection test');
  }};
}

test('session.status WORKING preserva ativação já configurada; STOPPED desativa a linha',async()=>{
  const f=fixture({automationEnabled:true});
  const def=forpWahaSessionDefinitions.find(item=>item.numberId==='forp_01');
  const working={event:'session.status',session:def.sessionName,metadata:{'connect.owner':owner,'connect.number_id':def.numberId},me:{id:`${def.expectedNumber}@c.us`},payload:{status:'WORKING'}};
  assert.equal(await f.receiver.receive(working),true);
  assert.equal(f.rows.get('forp_01').automation_enabled,true);
  const stopped={...working,payload:{status:'STOPPED'}};
  assert.equal(await f.receiver.receive(stopped),true);
  assert.equal(f.rows.get('forp_01').automation_enabled,false);
});

test('WAHA message.any também aceita entrada direta e mensagens fromMe para takeover',async()=>{
 const calls=[];
 const automation={
  enqueue:async(numberId,payload)=>{calls.push(['enqueue',numberId,payload.id]);return true;},
  handleOwnMessage:async(numberId,payload)=>{calls.push(['human',numberId,payload.id]);return true;},
 };
 const f=fixture({automationEnabled:true});
 const receiver=createWahaCommercialWebhook({pool:makePoolForReceiver(f),config:{secret},automation,log:()=>{}});
 const incoming=f.eventFor('forp_01',{event:'message.any'});
 assert.equal(await receiver.receive(incoming),true);
 const human=f.eventFor('forp_01',{event:'message.any',payload:{id:'manual-message-any',from:'5511999903346@c.us',to:'5511999990000@c.us',fromMe:true}});
 assert.equal(await receiver.receive(human),true);
 assert.deepEqual(calls,[['enqueue','forp_01',incoming.payload.id],['human','forp_01','manual-message-any']]);
});


test('status STOPPED/FAILED é delegado ao controle de sessão para pausa segura', async () => {
  const f = fixture();
  const handled = [];
  const receiver = createWahaCommercialWebhook({
    pool: f.receiverPool ?? makePoolForReceiver(f),
    config: {secret},
    onSessionStatus: async (numberId, status, identityOk) => {
      handled.push({numberId, status, identityOk});
      return true;
    },
    log: raw => f.logs.push(JSON.parse(raw))
  });
  const definition = forpWahaSessionDefinitions.find(item => item.numberId === 'forp_01');
  const stopped = {
    event: 'session.status', session: definition.sessionName,
    metadata: {'connect.owner': owner, 'connect.number_id': definition.numberId},
    me: {id: `${definition.expectedNumber}@c.us`}, payload: {status: 'STOPPED'}
  };
  const failed = {...stopped, payload: {status: 'FAILED'}};

  assert.equal(await receiver.receive(stopped), true);
  assert.equal(await receiver.receive(failed), true);
  assert.deepEqual(handled, [
    {numberId: 'forp_01', status: 'STOPPED', identityOk: true},
    {numberId: 'forp_01', status: 'FAILED', identityOk: true}
  ]);
});
