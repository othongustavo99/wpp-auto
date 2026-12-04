import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createWahaMultiSessionManager} from '../src/waha-multi-sessions.js';
import {forpWahaSessionDefinitions} from '../src/waha-registry.js';
import {createAdmin} from '../src/admin.js';
import {createApp} from '../src/server.js';

const hookSecret = 'h'.repeat(64);
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9V8AAAAASUVORK5CYII=';
const branchIds = [['braganca'], ['cambui', 'monte_verde', 'camanducaia'], ['joanopolis']];

function fixture(override = {}) {
  const {approvalNumberIds = ['forp_01'], master = false, ...configOverrides} = override;
  const rows = forpWahaSessionDefinitions.map((definition, index) => ({
    number_id: definition.numberId,
    session_name: definition.sessionName,
    expected_number: definition.expectedNumber,
    profile_id: definition.profileId,
    connection_enabled: false,
    automation_enabled: false,
    status: 'NOT_CONFIGURED',
    last_status_at: null,
    last_error_code: null,
    label: ['Bragança Paulista', 'Demais localidades', 'Joanópolis'][index],
    display_number: definition.expectedNumber,
    is_test: false,
    company_id: 'forp',
    company_name: 'FORP Segurança & Saúde do Trabalho',
    branch_ids: branchIds[index]
  }));
  const sessions = new Map();
  const calls = [];
  const dbCalls = [];
  const handleQuery = async (sql, params = []) => {
      dbCalls.push({sql, params});
      if (sql.includes('FROM connect_pilot_authorizations')) return {rows:approvalNumberIds.map(number_id=>({number_id,approver_role:'Diretoria FORP',document_date:'2026-12-01',recorded_at:'2026-12-02T12:00:00Z'}))};
      if (sql.includes('FROM connect_waha_session_events')) return {rows:[]};
      if (sql.includes('pg_advisory_lock') || sql.includes('pg_advisory_xact_lock') || sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK' || sql.includes('pg_advisory_unlock')) return {rows:[],rowCount:1};
      if (sql.includes('UPDATE connect_events')) return {rows:[],rowCount:1};
      if (sql.includes('WITH previous AS MATERIALIZED')) {
        const row = rows.find(item => item.number_id === params[0]);
        if (!row) return {rowCount: 0, rows: []};
        if (params[1] !== null && params[1] !== undefined) row.connection_enabled = params[1];
        if (params[2] !== null && params[2] !== undefined) row.status = params[2];
        if (params[1] === false || ['STOPPED', 'FAILED', 'NOT_CONFIGURED'].includes(params[2])) row.automation_enabled = false;
        row.last_error_code = params[3];
        row.last_status_at = new Date().toISOString();
        return {rowCount: 1, rows: [{number_id: row.number_id}]};
      }
      if (sql.includes('WHERE ws.number_id=$1')) return {rows: rows.filter(row => row.number_id === params[0])};
      if (sql.includes('SELECT ws.number_id')) return {rows};
      if (sql.includes('UPDATE connect_waha_sessions')) {
        const row = rows.find(item => item.number_id === params[0]);
        if (!row) return {rowCount: 0};
        // pauseAutomation uses this second statement only to force automation_enabled=false.
        row.automation_enabled = false;
        return {rowCount: 1,rows:[{number_id:row.number_id}]};
      }
      throw Error('SQL inesperado: ' + sql);
  };
  const pool = {query:handleQuery,connect:async()=>({query:handleQuery,release:()=>{}})};
  const client = {
    list: async () => [...sessions.values()].map(value => structuredClone(value)),
    createSession: async body => {
      calls.push(['create', body]);
      sessions.set(body.name, {name: body.name, status: body.start === false ? 'STOPPED' : 'SCAN_QR_CODE', config: structuredClone(body.config), me: null});
    },
    updateSession: async (name, body) => {
      calls.push(['update', name, body]);
      const session = sessions.get(name);
      session.config = structuredClone(body.config);
    },
    startSession: async name => {
      calls.push(['start', name]);
      const session = sessions.get(name);
      session.status = session.me ? 'WORKING' : 'SCAN_QR_CODE';
    },
    stopSession: async name => {
      calls.push(['stop', name]);
      sessions.get(name).status = 'STOPPED';
    },
    getQR: async name => { calls.push(['qr', name]); return {mimetype: 'image/png', data: png}; },
    requestPairingCode: async (name, phoneNumber) => { calls.push(['pairing-code', name, phoneNumber]); return {code:'ABCD-EFGH'}; }
  };
  const config = {enabled: false, hookSecret, base: 'http://waha.railway.internal:3000', ...configOverrides};
  Object.assign(client, {
    ping: async () => ({message: 'pong'}),
    serverVersion: async () => ({version: '2026.11.1'}),
    health: async () => ({status: 'ok', info: {'sessionsFiles.space': {status: 'up', path: '/app/.sessions'}}}),
    serverEnvironment: async () => ({WHATSAPP_DEFAULT_ENGINE: 'NOWEB', WAHA_LOCAL_STORE_BASE_DIR: '/app/.sessions'})
  });
  const manager = createWahaMultiSessionManager({pool, client, config, commercialAutomationEnabled: master});
  return {manager, pool, client, config, rows, sessions, calls, dbCalls};
}

test('lista as três linhas sem revelar telefone integral e sem criar sessões automaticamente', async () => {
  const f = fixture();
  const result = await f.manager.list();
  assert.equal(result.length, 3);
  assert.deepEqual(result.map(line => line.sessionName), ['forp_braganca', 'forp_demais', 'forp_joanopolis']);
  assert.ok(result.every(line => line.status === 'NOT_CONFIGURED' && !line.connectionEnabled && !line.automationEnabled));
  assert.ok(result.every(line => line.displayNumber.startsWith('••••')));
  assert.ok(!JSON.stringify(result).includes('5511999903346'));
  assert.equal(f.calls.length, 0);
  assert.equal(f.sessions.size, 0);
  assert.deepEqual(result[0].statusHistory, []);
  assert.equal(result[0].disconnectionAlert, false);
});

test('preparar cria apenas a sessão escolhida sem iniciar pareamento nem gerar QR', async () => {
  const f = fixture();
  const result = await f.manager.connect('forp_01');
  assert.equal(f.calls.filter(call => call[0] === 'create').length, 1);
  assert.equal(f.calls[0][1].name, 'forp_braganca');
  assert.equal(f.calls[0][1].start, false);
  assert.deepEqual(f.calls[0][1].config.webhooks[0].events, ['message.any', 'session.status']);
  assert.equal(f.calls[0][1].config.webhooks[0].hmac.key, hookSecret);
  assert.equal(f.calls[0][1].config.metadata['connect.owner'], '40hz-connect-forp');
  assert.equal(result.numberId, 'forp_01');
  assert.equal(result.status, 'STOPPED');
  assert.equal(result.pairingPrepared, true);
  assert.equal(result.canQr, false);
  assert.equal(result.canConnect, true);
  assert.equal(result.canReconnect, false);
  assert.equal(result.automationEnabled, false);
  assert.equal(f.rows[0].connection_enabled, false);
  assert.equal(f.rows[0].automation_enabled, false);
  assert.ok(!JSON.stringify(result).includes(hookSecret));
  assert.equal(f.sessions.size, 1);
});

test('segundo comando inicia a sessão preparada somente quando o pareamento deve começar', async () => {
  const f = fixture();
  const prepared = await f.manager.connect('forp_01');
  assert.equal(prepared.status, 'STOPPED');
  assert.equal(f.calls.some(call => call[0] === 'start'), false);
  const started = await f.manager.connect('forp_01');
  assert.equal(started.status, 'SCAN_QR_CODE');
  assert.equal(started.canQr, true);
  assert.equal(started.pairingPrepared, false);
  assert.ok(f.calls.some(call => call[0] === 'start' && call[1] === 'forp_braganca'));
  assert.equal(f.rows[0].connection_enabled, true);
});

test('as três linhas podem ser preparadas sem autorização, mas não iniciam pareamento', async () => {
  const f = fixture({approvalNumberIds:[]});
  const lines = await f.manager.list();
  assert.ok(lines.every(line => line.canConnect === true));
  for (const numberId of ['forp_01','forp_02','forp_03']) {
    const prepared = await f.manager.connect(numberId);
    assert.equal(prepared.status, 'STOPPED');
    assert.equal(prepared.pairingPrepared, true);
    await assert.rejects(f.manager.connect(numberId), {status: 423});
  }
  assert.deepEqual(f.calls.filter(call => call[0] === 'create').map(call=>call[1].name), ['forp_braganca','forp_demais','forp_joanopolis']);
  assert.equal(f.calls.filter(call => call[0] === 'start').length, 0);
  assert.equal(f.sessions.size, 3);
  assert.ok(f.rows.every(row => row.connection_enabled === false && row.automation_enabled === false));
});

test('as três sessões independentes podem coexistir; master ligado bloqueia nova preparação', async () => {
  const master = fixture({master: true, approvalNumberIds:[]});
  await assert.rejects(master.manager.connect('forp_01'), {status: 423});
  assert.equal(master.calls.filter(call => call[0] === 'create').length, 0);
  const other = fixture({approvalNumberIds:[]});
  other.sessions.set('forp_demais', {name: 'forp_demais', status: 'STOPPED', config: {metadata: {'connect.owner': '40hz-connect-forp', 'connect.number_id': 'forp_02'}}});
  const prepared = await other.manager.connect('forp_01');
  assert.equal(prepared.status,'STOPPED');
  assert.equal(other.calls.filter(call => call[0] === 'create').length,1);
});

test('cada linha autorizada pode iniciar sua própria sessão sem ativar automação', async () => {
  const f = fixture({approvalNumberIds:['forp_01','forp_02','forp_03']});
  for (const numberId of ['forp_01','forp_02','forp_03']) {
    await f.manager.connect(numberId);
    const started = await f.manager.connect(numberId);
    assert.equal(started.status,'SCAN_QR_CODE');
    assert.equal(started.automationEnabled,false);
  }
  assert.equal(f.calls.filter(call=>call[0]==='create').length,3);
  assert.equal(f.calls.filter(call=>call[0]==='start').length,3);
});

test('QR é entregue para qualquer linha autorizada, em SCAN_QR_CODE e PNG válido', async () => {
  const f = fixture();
  await f.manager.connect('forp_01');
  await f.manager.connect('forp_01');
  const image = await f.manager.qr('forp_01');
  assert.deepEqual(image, {mimetype: 'image/png', data: png});
  f.sessions.get('forp_braganca').status = 'WORKING';
  f.sessions.get('forp_braganca').me = {id: '5511999903346@c.us'};
  await assert.rejects(f.manager.qr('forp_01'), {status: 409});
});

test('código de vinculação usa endpoint WAHA apenas para sessão própria em SCAN_QR_CODE', async () => {
  const f = fixture();
  await f.manager.connect('forp_01');
  await f.manager.connect('forp_01');
  const result = await f.manager.requestPairingCode('forp_01', 'forp_01');
  assert.deepEqual(result, {numberId:'forp_01',sessionName:'forp_braganca',code:'ABCD-EFGH'});
  assert.deepEqual(f.calls.find(call => call[0] === 'pairing-code'), ['pairing-code','forp_braganca','5511999903346']);
  assert.equal(JSON.stringify(result).includes('5511999903346'), false);
  await assert.rejects(f.manager.requestPairingCode('forp_01', 'forp_01'), {status:429});
});

test('QR e código de vinculação também funcionam para as demais linhas quando autorizadas', async () => {
  const f = fixture({approvalNumberIds:['forp_02']});
  await f.manager.connect('forp_02');
  await f.manager.connect('forp_02');
  assert.deepEqual(await f.manager.qr('forp_02'), {mimetype:'image/png',data:png});
  const code = await f.manager.requestPairingCode('forp_02','forp_02');
  assert.equal(code.sessionName,'forp_demais');
  assert.equal(f.calls.some(call=>call[0]==='pairing-code'&&call[1]==='forp_demais'),true);
});

test('código de vinculação bloqueia outras linhas, confirmação incorreta e estado diferente de SCAN_QR_CODE', async () => {
  const f = fixture();
  await assert.rejects(f.manager.requestPairingCode('forp_02','forp_02'), {status:423});
  await f.manager.connect('forp_01');
  await f.manager.connect('forp_01');
  await assert.rejects(f.manager.requestPairingCode('forp_01','forp_02'), {status:400});
  f.sessions.get('forp_braganca').status='WORKING';
  f.sessions.get('forp_braganca').me={id:'5511999903346@c.us'};
  await assert.rejects(f.manager.requestPairingCode('forp_01','forp_01'), {status:409});
  assert.equal(f.calls.some(call=>call[0]==='pairing-code'),false);
});

test('confirma identidade exata e pausa Bragança sem apagar autenticação', async () => {
  const f = fixture();
  await f.manager.connect('forp_01');
  await f.manager.connect('forp_01');
  const session = f.sessions.get('forp_braganca');
  session.status = 'WORKING';
  session.me = {id: '5511999903346@c.us'};
  const working = await f.manager.status('forp_01');
  assert.equal(working.status, 'WORKING');
  assert.equal(working.identity, 'ok');
  assert.equal(working.connectedNumber, '••••3346');
  const stopped = await f.manager.disconnect('forp_01');
  assert.equal(stopped.status, 'STOPPED');
  assert.equal(stopped.connectionEnabled, false);
  assert.equal(session.me.id, '5511999903346@c.us');
  assert.ok(f.calls.some(call => call[0] === 'stop' && call[1] === 'forp_braganca'));
  assert.ok(!f.calls.some(call => call[0] === 'logout'));
});

test('reconexão de Bragança preserva credenciais e não faz logout', async () => {
  const f = fixture();
  await f.manager.connect('forp_01');
  await f.manager.connect('forp_01');
  const session = f.sessions.get('forp_braganca');
  session.status = 'WORKING';
  session.me = {id: '5511999903346@c.us'};
  const result = await f.manager.reconnect('forp_01');
  assert.equal(result.status, 'WORKING');
  assert.equal(result.identity, 'ok');
  assert.ok(f.calls.some(call => call[0] === 'stop'));
  assert.ok(f.calls.some(call => call[0] === 'update'));
  assert.ok(f.calls.some(call => call[0] === 'start'));
  assert.ok(!f.calls.some(call => call[0] === 'logout'));
});

test('não reinicia sessão que ainda está iniciando ou aguardando QR', async () => {
  const f = fixture();
  await f.manager.connect('forp_01');
  await f.manager.connect('forp_01');
  const before = f.calls.length;
  await assert.rejects(f.manager.reconnect('forp_01'), {status: 409});
  assert.equal(f.calls.length, before);
  assert.equal(f.sessions.get('forp_braganca').status, 'SCAN_QR_CODE');
});

test('recusa sessão WAHA existente de terceiro e não a altera', async () => {
  const f = fixture();
  f.sessions.set('forp_braganca', {name: 'forp_braganca', status: 'WORKING', me: {id: '5511999903346@c.us'}, config: {metadata: {}}});
  await assert.rejects(f.manager.connect('forp_01'), {status: 409});
  assert.equal(f.calls.length, 0);
  const result = await f.manager.list();
  assert.equal(result[0].status, 'FAILED');
  assert.equal(result[0].lastErrorCode, 'session_conflict');
  assert.equal(f.sessions.get('forp_braganca').status, 'WORKING');
});

test('identidade divergente é pausada e impede reconexão', async () => {
  const f = fixture();
  await f.manager.connect('forp_01');
  await f.manager.connect('forp_01');
  const session = f.sessions.get('forp_braganca');
  session.status = 'WORKING';
  session.me = {id: '5511999999999@c.us'};
  const result = await f.manager.list();
  assert.equal(result[0].identity, 'mismatch');
  assert.equal(result[0].status, 'FAILED');
  assert.equal(session.status, 'STOPPED');
  await assert.rejects(f.manager.reconnect('forp_01'), {status: 409});
  assert.equal(session.status, 'STOPPED');
  assert.equal(f.rows[0].connection_enabled, false);
  assert.equal(f.rows[0].last_error_code, 'identity_mismatch');
});

test('automação global ou por linha impede conexão e reconexão', async () => {
  const active = fixture({enabled: true});
  await assert.rejects(active.manager.connect('forp_01'), {status: 409});
  assert.equal(active.calls.length, 0);
  const f = fixture();
  f.rows[0].automation_enabled = true;
  await assert.rejects(f.manager.connect('forp_01'), {status: 409});
  assert.equal(f.calls.length, 0);
});

test('rotas multi-sessão exigem login e CSRF nas operações de alteração', async () => {
  const password = 'test-password-24-characters';
  const calls = [];
  const manager = {
    list: async () => [{numberId: 'forp_01', status: 'NOT_CONFIGURED'}],
    connect: async id => { calls.push(['connect', id]); return {numberId: id, status: 'SCAN_QR_CODE'}; },
    disconnect: async id => ({numberId: id, status: 'STOPPED'}),
    reconnect: async id => ({numberId: id, status: 'STARTING'}),
    qr: async id => ({mimetype: 'image/png', data: png}),
    requestPairingCode: async (id, confirmation) => { calls.push(['pairing-code', id, confirmation]); return {numberId:id,sessionName:'forp_braganca',code:'ABCD-EFGH'}; }
  };
  const admin = createAdmin({pool: {}, password, appSecret: 'secret', wahaMultiSessions: manager});
  const server = createApp({waha: {}, admin, log: () => {}});
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}/admin/api/`;
  try {
    assert.equal((await fetch(base + 'waha-numbers')).status, 401);
    const login = await fetch(base + 'login', {method: 'POST', headers: {'X-Connect-Admin': '1', 'Content-Type': 'application/json'}, body: JSON.stringify({password})});
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const list = await fetch(base + 'waha-numbers', {headers: {cookie}});
    assert.equal(list.status, 200);
    assert.equal((await list.json()).lines[0].numberId, 'forp_01');
    assert.equal((await fetch(base + 'waha-numbers/forp_01/connect', {method: 'POST', headers: {cookie}})).status, 403);
    const connect = await fetch(base + 'waha-numbers/forp_01/connect', {method: 'POST', headers: {cookie, 'X-Connect-Admin': '1'}});
    assert.equal(connect.status, 200);
    assert.deepEqual(calls, [['connect', 'forp_01']]);
    const qr = await fetch(base + 'waha-numbers/forp_01/qr', {headers: {cookie}});
    assert.equal(qr.status, 200);
    assert.equal(qr.headers.get('cache-control'), 'no-store');
    assert.equal((await qr.json()).data, png);
    const pairingPath=base+'waha-numbers/forp_01/pairing-code';
    assert.equal((await fetch(pairingPath,{method:'POST',headers:{cookie,'Content-Type':'application/json'},body:JSON.stringify({confirmation:'forp_01'})})).status,403);
    const pairing=await fetch(pairingPath,{method:'POST',headers:{cookie,'X-Connect-Admin':'1','Content-Type':'application/json'},body:JSON.stringify({confirmation:'forp_01'})});
    assert.equal(pairing.status,200);assert.equal(pairing.headers.get('cache-control'),'no-store');assert.equal((await pairing.json()).code,'ABCD-EFGH');
    assert.deepEqual(calls.at(-1),['pairing-code','forp_01','forp_01']);
    assert.equal((await fetch(base + 'waha-numbers/forp_99/connect', {method: 'POST', headers: {cookie, 'X-Connect-Admin': '1'}})).status, 404);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});


test('desconexão por webhook pausa com lock do worker e expira fila antes de qualquer retomada', async () => {
  const f = fixture();
  const row = f.rows[0];
  row.connection_enabled = true;
  row.automation_enabled = true;
  row.status = 'WORKING';

  const handled = await f.manager.handleSessionStatus('forp_01', 'STOPPED', true);

  assert.equal(handled, true);
  assert.equal(row.connection_enabled, false);
  assert.equal(row.automation_enabled, false);
  assert.equal(row.status, 'STOPPED');
  assert.ok(f.dbCalls.some(call => call.sql.includes('pg_advisory_lock(40400302)')));
  assert.ok(f.dbCalls.some(call => call.sql.includes("UPDATE connect_events") && call.sql.includes("status='expired'") && call.sql.includes("('pending','processing')")));
  assert.ok(f.dbCalls.some(call => call.sql.includes("connect_waha_session_events") && call.params[4] === 'webhook'));
});

test('identidade divergente em WORKING interrompe a sessão, pausa a linha e expira fila', async () => {
  const f = fixture();
  await f.manager.connect('forp_01');
  const session = f.sessions.get('forp_braganca');
  session.status = 'WORKING';
  session.me = {id: '5511888887777@c.us'};
  f.rows[0].connection_enabled = true;
  f.rows[0].automation_enabled = true;
  f.rows[0].status = 'WORKING';

  const accepted = await f.manager.handleSessionStatus('forp_01', 'WORKING', false);

  assert.equal(accepted, false);
  assert.equal(session.status, 'STOPPED');
  assert.equal(f.rows[0].connection_enabled, false);
  assert.equal(f.rows[0].automation_enabled, false);
  assert.equal(f.rows[0].status, 'FAILED');
  assert.ok(f.dbCalls.some(call => call.sql.includes("UPDATE connect_events") && call.sql.includes("status='expired'")));
});

test('monitoramento também expira fila quando detecta sessão desconectada sem webhook', async () => {
  const f = fixture();
  await f.manager.connect('forp_01');
  const session = f.sessions.get('forp_braganca');
  session.status = 'WORKING';
  session.me = {id: '5511999903346@c.us'};
  f.rows[0].connection_enabled = true;
  f.rows[0].automation_enabled = true;
  f.rows[0].status = 'WORKING';
  session.status = 'FAILED';

  const lines = await f.manager.monitor();
  const braganca = lines.find(item => item.numberId === 'forp_01');

  assert.equal(braganca.status, 'FAILED');
  assert.equal(f.rows[0].connection_enabled, false);
  assert.equal(f.rows[0].automation_enabled, false);
  assert.ok(f.dbCalls.some(call => call.sql.includes("UPDATE connect_events") && call.sql.includes("status='expired'")));
  assert.ok(f.dbCalls.some(call => call.sql.includes('pg_advisory_lock(40400302)')));
});

test('desconexão manual sempre expira fila sob lock e preserva autenticação WAHA', async () => {
  const f = fixture();
  await f.manager.connect('forp_01');
  const session = f.sessions.get('forp_braganca');
  session.status = 'WORKING';
  session.me = {id: '5511999903346@c.us'};
  f.rows[0].connection_enabled = true;
  f.rows[0].automation_enabled = false;
  f.rows[0].status = 'WORKING';

  const result = await f.manager.disconnect('forp_01');

  assert.equal(result.status, 'STOPPED');
  assert.equal(result.connectionEnabled, false);
  assert.equal(f.rows[0].automation_enabled, false);
  assert.ok(f.dbCalls.some(call => call.sql.includes('pg_advisory_lock(40400302)')));
  assert.ok(f.dbCalls.some(call => call.sql.includes("UPDATE connect_events") && call.sql.includes("status='expired'")));
  assert.ok(!f.calls.some(call => call[0] === 'logout'));
});


test('reconciliação de inicialização confirma as três linhas sem iniciar sessões paradas', async () => {
  const f = fixture({approvalNumberIds: []});
  for (const numberId of ['forp_01', 'forp_02', 'forp_03']) await f.manager.connect(numberId);
  const beforeStarts = f.calls.filter(call => call[0] === 'start').length;
  const lines = await f.manager.reconcileAtStartup();
  assert.equal(lines.length, 3);
  assert.deepEqual(lines.map(line => line.numberId), ['forp_01', 'forp_02', 'forp_03']);
  assert.ok(lines.every(line => line.status === 'STOPPED' && line.connectionEnabled === false && line.automationEnabled === false));
  assert.equal(f.calls.filter(call => call[0] === 'start').length, beforeStarts);
});

test('reconciliação de inicialização falha fechada quando WAHA não responde', async () => {
  const f = fixture();
  f.client.list = async () => { throw Error('WAHA offline'); };
  await assert.rejects(f.manager.reconcileAtStartup(), /WAHA offline/);
});

test('sessão preparada que desapareceu do WAHA volta a NOT_CONFIGURED e expira fila residual', async () => {
  const f = fixture({approvalNumberIds: []});
  await f.manager.connect('forp_01');
  f.sessions.delete('forp_braganca');
  const lines = await f.manager.monitor();
  const line = lines.find(item => item.numberId === 'forp_01');
  assert.equal(line.exists, false);
  assert.equal(line.status, 'NOT_CONFIGURED');
  assert.equal(line.pairingPrepared, false);
  assert.equal(f.rows[0].status, 'NOT_CONFIGURED');
  assert.equal(f.rows[0].connection_enabled, false);
  assert.equal(f.rows[0].automation_enabled, false);
  assert.ok(f.dbCalls.some(call => call.sql.includes("UPDATE connect_events") && call.sql.includes("status='expired'")));
});

test('monitor para sessão ativa sem autorização e exige pareamento administrativo', async () => {
  const f = fixture({approvalNumberIds: []});
  const definition = forpWahaSessionDefinitions[0];
  f.sessions.set(definition.sessionName, {
    name: definition.sessionName,
    status: 'WORKING',
    me: {id: definition.expectedNumber + '@c.us'},
    config: {metadata: {'connect.owner': '40hz-connect-forp', 'connect.number_id': definition.numberId}}
  });
  const lines = await f.manager.monitor();
  const line = lines.find(item => item.numberId === definition.numberId);
  assert.equal(f.sessions.get(definition.sessionName).status, 'STOPPED');
  assert.equal(line.status, 'STOPPED');
  assert.equal(line.connectionEnabled, false);
  assert.equal(line.automationEnabled, false);
  assert.equal(line.canConnect, false);
  assert.equal(f.rows[0].last_error_code, 'authorization_missing');
  assert.ok(f.calls.some(call => call[0] === 'stop' && call[1] === definition.sessionName));
  assert.ok(f.dbCalls.some(call => call.sql.includes("UPDATE connect_events") && call.sql.includes("status='expired'")));
});


test('status transitório em linha ativa pausa fila e não reativa automação após WORKING', async()=>{
 for(const status of ['STARTING','SCAN_QR_CODE','PASSKEY_REQUIRED','PASSKEY_CONFIRMATION_REQUIRED','unrecognized']){
  const f=fixture();const row=f.rows[0];
  Object.assign(row,{status:'WORKING',connection_enabled:true,automation_enabled:true});
  await f.manager.handleSessionStatus('forp_01',status,false);
  assert.equal(row.status,status==='unrecognized'?'UNKNOWN':status);
  assert.equal(row.connection_enabled,true);assert.equal(row.automation_enabled,false);
  assert.equal(row.last_error_code,'session_not_working');
  assert.ok(f.dbCalls.some(call=>call.sql.includes('pg_advisory_lock(40400302)')));
  assert.ok(f.dbCalls.some(call=>call.sql.includes('UPDATE connect_events')&&call.sql.includes("status='expired'")));
  await f.manager.handleSessionStatus('forp_01','WORKING',true);
  assert.equal(row.status,'WORKING');assert.equal(row.connection_enabled,true);assert.equal(row.automation_enabled,false);
  assert.equal(f.calls.length,0);
 }
});

test('monitor e reconciliação inicial desarmam automação em estado transitório, preservando conexão autorizada', async()=>{
 for(const method of ['monitor','reconcileAtStartup']){
  const f=fixture();const row=f.rows[0];
  Object.assign(row,{status:'WORKING',connection_enabled:true,automation_enabled:true});
  const session={name:'forp_braganca',status:'STARTING',config:{metadata:{'connect.owner':'40hz-connect-forp','connect.number_id':'forp_01'}}};
  f.sessions.set(session.name,session);
  const lines=await f.manager[method]();const line=lines.find(x=>x.numberId==='forp_01');
  assert.equal(line.status,'STARTING');assert.equal(line.automationEnabled,false);assert.equal(line.connectionEnabled,true);
  assert.equal(row.automation_enabled,false);assert.equal(row.connection_enabled,true);
  assert.ok(f.dbCalls.some(call=>call.sql.includes('UPDATE connect_events')&&call.sql.includes("status='expired'")));
  session.status='WORKING';session.me={id:'5511999903346@c.us'};
  const recovered=(await f.manager.monitor()).find(x=>x.numberId==='forp_01');
  assert.equal(recovered.status,'WORKING');assert.equal(recovered.identity,'ok');assert.equal(recovered.automationEnabled,false);
  assert.equal(row.automation_enabled,false);assert.equal(f.calls.length,0);
 }
});

test('pareamento autorizado sem automação ativa mantém conexão armada em SCAN_QR_CODE', async()=>{
 const f=fixture();const row=f.rows[0];Object.assign(row,{status:'STARTING',connection_enabled:true,automation_enabled:false});
 await f.manager.handleSessionStatus('forp_01','SCAN_QR_CODE',false);
 assert.equal(row.status,'SCAN_QR_CODE');assert.equal(row.connection_enabled,true);assert.equal(row.automation_enabled,false);
 assert.equal(f.dbCalls.some(call=>call.sql.includes('UPDATE connect_events')),false);
});
