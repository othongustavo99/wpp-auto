import {forpWahaSessionDefinitions, listWahaSessionRegistry, getWahaSessionConfig, maskWahaPhone} from './waha-registry.js';

const allowedStatuses = new Set([
  'NOT_CONFIGURED', 'STOPPED', 'STARTING', 'SCAN_QR_CODE', 'WORKING',
  'FAILED', 'PASSKEY_REQUIRED', 'PASSKEY_CONFIRMATION_REQUIRED', 'UNKNOWN'
]);
const fail = (message, status = 409) => Object.assign(Error(message), {status});
const phoneFromJid = value => typeof value === 'string' && /^\d{8,15}@c\.us$/.test(value) ? value.slice(0, -5) : null;
const owner = '40hz-connect-forp';
const safeError = value => typeof value === 'string' && /^[a-z0-9_-]{1,64}$/.test(value) ? value : null;

function validateWebhookUrl(value) {
  const url = new URL(value);
  const privateRailway = url.protocol === 'http:' && url.hostname.endsWith('.railway.internal');
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/webhook/waha' || !(url.protocol === 'https:' || privateRailway)) {
    throw new Error('WAHA_WEBHOOK_URL inválida');
  }
  return url.href;
}

function sessionIdentity(session, expectedNumber) {
  const connected = phoneFromJid(session?.me?.id);
  if (!connected) return session?.status === 'WORKING' ? 'mismatch' : 'unknown';
  return connected === expectedNumber ? 'ok' : 'mismatch';
}

function isOwned(session, numberId) {
  const metadata = session?.config?.metadata ?? session?.metadata ?? {};
  return metadata['connect.owner'] === owner && metadata['connect.number_id'] === numberId;
}

function normalizeStatus(status) {
  return allowedStatuses.has(status) ? status : 'UNKNOWN';
}

export function createWahaMultiSessionManager({pool, client, config, webhookUrl = 'http://wpp-auto.railway.internal:8080/webhook/waha'}) {
  if (!pool || typeof pool.query !== 'function') throw new TypeError('PostgreSQL pool inválido');
  if (!client || typeof client.list !== 'function') throw new TypeError('Cliente WAHA inválido');
  if (!config?.hookSecret || config.hookSecret.length < 32) throw new Error('Segredo de webhook WAHA inválido');
  const callback = validateWebhookUrl(webhookUrl);
  const locks = new Set();

  const sessionConfig = numberId => ({
    metadata: {'connect.owner': owner, 'connect.number_id': numberId},
    webhooks: [{url: callback, events: ['message.any', 'session.status'], hmac: {key: config.hookSecret}}],
    ignore: {status: true, groups: true, broadcast: true, channels: true}
  });

  async function exclusive(numberId, fn) {
    if (locks.has(numberId)) throw fail('Já existe uma operação em andamento para esta linha.');
    locks.add(numberId);
    try { return await fn(); } finally { locks.delete(numberId); }
  }

  async function getSessionList() {
    const result = await client.list();
    if (!Array.isArray(result)) throw fail('Resposta inesperada do WAHA.', 502);
    return result;
  }

  async function persist(numberId, {connectionEnabled, status, errorCode = null}) {
    const safeStatus = normalizeStatus(status);
    const result = await pool.query(`
      UPDATE connect_waha_sessions
      SET connection_enabled=$2,
          automation_enabled=CASE WHEN $2=false OR $3 IN ('STOPPED','FAILED','NOT_CONFIGURED') THEN false ELSE automation_enabled END,
          status=$3,
          last_status_at=now(),
          last_error_code=$4,
          updated_at=now()
      WHERE number_id=$1
    `, [numberId, connectionEnabled === true, safeStatus, safeError(errorCode)]);
    if (result.rowCount !== 1) throw fail('Cadastro da sessão não encontrado no PostgreSQL.', 404);
  }

  async function configFor(numberId, {allowAutomation = false} = {}) {
    const session = await getWahaSessionConfig(pool, numberId);
    if (session.automationEnabled && !allowAutomation) throw fail('A automação desta linha não está autorizada nesta etapa.');
    return session;
  }

  async function assertConfigured(numberId) {
    const registry = await listWahaSessionRegistry(pool);
    const row = registry.find(item => item.numberId === numberId);
    if (!row) throw fail('Número FORP desconhecido.', 404);
    if (!row.configured) throw fail('O cadastro desta linha está incompleto ou divergente. Corrija a configuração antes de conectar.');
    return row;
  }

  function publicState(registry, session, definition) {
    const exists = !!session;
    const ownedByApp = exists && isOwned(session, definition.numberId);
    const storedStatus = normalizeStatus(registry.status);
    let status = exists ? normalizeStatus(session.status) : (registry.connectionEnabled ? 'NOT_CONFIGURED' : storedStatus);
    let identity = sessionIdentity(session, definition.expectedNumber);
    let errorCode = null;

    if (exists && !ownedByApp) {
      status = 'FAILED';
      identity = 'unknown';
      errorCode = 'session_conflict';
    } else if (identity === 'mismatch') {
      status = 'FAILED';
      errorCode = 'identity_mismatch';
    }

    const connectionEnabled = registry.connectionEnabled === true && ownedByApp && errorCode !== 'identity_mismatch' && status !== 'STOPPED';
    const automationEnabled = registry.automationEnabled === true;
    const canConnect = registry.configured && !config.enabled && !automationEnabled && (!exists || ownedByApp) && identity !== 'mismatch';
    const canQr = registry.configured && ownedByApp && status === 'SCAN_QR_CODE' && !automationEnabled;
    const canDisconnect = ownedByApp && status !== 'STOPPED';
    const canReconnect = registry.configured && ownedByApp && !config.enabled && !automationEnabled && status !== 'SCAN_QR_CODE' && status !== 'STARTING' && identity !== 'mismatch';

    return {
      numberId: registry.numberId,
      label: registry.label,
      sessionName: registry.sessionName,
      profileId: registry.profileId,
      displayNumber: maskWahaPhone(definition.expectedNumber),
      branches: registry.branches,
      configured: registry.configured,
      issues: registry.issues,
      exists,
      owned: ownedByApp,
      status,
      identity,
      connectedNumber: identity === 'ok' ? maskWahaPhone(definition.expectedNumber) : null,
      connectionEnabled,
      automationEnabled,
      lastStatusAt: registry.lastStatusAt,
      lastErrorCode: errorCode || (status === 'FAILED' ? registry.lastErrorCode : null),
      canConnect,
      canQr,
      canDisconnect,
      canReconnect
    };
  }

  async function refreshAll() {
    const [registry, sessions] = await Promise.all([listWahaSessionRegistry(pool), getSessionList()]);
    const byName = new Map(sessions.map(session => [session?.name, session]));
    const results = [];
    for (const definition of forpWahaSessionDefinitions) {
      const row = registry.find(item => item.numberId === definition.numberId);
      const session = byName.get(definition.sessionName) || null;
      const result = publicState(row, session, definition);
      if (session && result.owned) {
        if (result.identity === 'mismatch' && session.status !== 'STOPPED') {
          await client.stopSession(definition.sessionName).catch(() => {});
        }
        await persist(definition.numberId, {
          connectionEnabled: result.connectionEnabled,
          status: result.status,
          errorCode: result.lastErrorCode
        });
      } else if (session && !result.owned) {
        await persist(definition.numberId, {connectionEnabled: false, status: 'FAILED', errorCode: 'session_conflict'});
      } else if (!session && row.connectionEnabled) {
        await persist(definition.numberId, {connectionEnabled: false, status: 'NOT_CONFIGURED', errorCode: 'session_not_found'});
      }
      results.push(result);
    }
    return results;
  }

  async function current(numberId) {
    const results = await refreshAll();
    const result = results.find(item => item.numberId === numberId);
    if (!result) throw fail('Número FORP desconhecido.', 404);
    return result;
  }

  async function connect(numberId) {
    return exclusive(numberId, async () => {
      const row = await configFor(numberId);
      await assertConfigured(numberId);
      if (config.enabled) throw fail('Desative WAHA_AUTOMATION_ENABLED antes de conectar linhas comerciais.');
      const definition = forpWahaSessionDefinitions.find(item => item.numberId === numberId);
      const sessions = await getSessionList();
      const existing = sessions.find(item => item?.name === row.sessionName);
      if (existing && !isOwned(existing, numberId)) throw fail('Já existe uma sessão com esse nome que não pertence ao 40Hz Connect. Nenhuma alteração foi feita.');
      if (existing) {
        const identity = sessionIdentity(existing, row.expectedNumber);
        if (identity === 'mismatch') {
          await client.stopSession(row.sessionName).catch(() => {});
          await persist(numberId, {connectionEnabled: false, status: 'FAILED', errorCode: 'identity_mismatch'});
          throw fail('O WhatsApp conectado não corresponde ao número cadastrado. A sessão foi pausada; confira o aparelho antes de tentar novamente.');
        }
        if (existing.status === 'STOPPED' || existing.status === 'FAILED') {
          if (existing.status !== 'STOPPED') await client.stopSession(row.sessionName);
          await client.updateSession(row.sessionName, {name: row.sessionName, config: sessionConfig(numberId)});
          await client.startSession(row.sessionName);
        } else if (!['WORKING', 'STARTING', 'SCAN_QR_CODE'].includes(existing.status)) {
          throw fail('Estado atual da sessão não permite conexão segura.');
        }
      } else {
        if (!row.sessionName || !definition) throw fail('Definição oficial da sessão não encontrada.', 404);
        await client.createSession({name: row.sessionName, config: sessionConfig(numberId)});
      }
      const updatedList = await getSessionList();
      const updated = updatedList.find(item => item?.name === row.sessionName);
      if (updated && sessionIdentity(updated, row.expectedNumber) === 'mismatch') {
        await client.stopSession(row.sessionName).catch(() => {});
        await persist(numberId, {connectionEnabled: false, status: 'FAILED', errorCode: 'identity_mismatch'});
        throw fail('A identidade retornada pelo WAHA não corresponde ao número esperado. A sessão foi pausada.');
      }
      await persist(numberId, {connectionEnabled: true, status: updated ? normalizeStatus(updated.status) : 'STARTING'});
      return current(numberId);
    });
  }

  async function disconnect(numberId) {
    return exclusive(numberId, async () => {
      const definition = forpWahaSessionDefinitions.find(item => item.numberId === numberId);
      if (!definition) throw fail('Número FORP desconhecido.', 404);
      const sessions = await getSessionList();
      const existing = sessions.find(item => item?.name === definition.sessionName);
      if (existing && !isOwned(existing, numberId)) throw fail('A sessão existente não pertence ao 40Hz Connect. Nenhuma alteração foi feita.');
      if (existing && existing.status !== 'STOPPED') await client.stopSession(definition.sessionName);
      await persist(numberId, {connectionEnabled: false, status: existing ? 'STOPPED' : 'NOT_CONFIGURED'});
      // Deliberately do not call logout: credentials remain in the persistent WAHA volume.
      return current(numberId);
    });
  }

  async function reconnect(numberId) {
    return exclusive(numberId, async () => {
      const row = await configFor(numberId);
      await assertConfigured(numberId);
      if (config.enabled) throw fail('Desative WAHA_AUTOMATION_ENABLED antes de reconectar linhas comerciais.');
      const sessions = await getSessionList();
      const existing = sessions.find(item => item?.name === row.sessionName);
      if (!existing || !isOwned(existing, numberId)) throw fail('Sessão ainda não criada pelo 40Hz Connect. Use Conectar primeiro.');
      if (['STARTING', 'SCAN_QR_CODE'].includes(existing.status)) throw fail('A sessão ainda está iniciando ou aguarda QR. Atualize o estado antes de reconectar.');
      if (sessionIdentity(existing, row.expectedNumber) === 'mismatch') {
        await client.stopSession(row.sessionName).catch(() => {});
        await persist(numberId, {connectionEnabled: false, status: 'FAILED', errorCode: 'identity_mismatch'});
        throw fail('Identidade incorreta. A sessão foi pausada e não será reconectada.');
      }
      if (existing.status !== 'STOPPED') await client.stopSession(row.sessionName);
      await client.updateSession(row.sessionName, {name: row.sessionName, config: sessionConfig(numberId)});
      await client.startSession(row.sessionName);
      const updatedList = await getSessionList();
      const updated = updatedList.find(item => item?.name === row.sessionName);
      await persist(numberId, {connectionEnabled: true, status: updated ? normalizeStatus(updated.status) : 'STARTING'});
      return current(numberId);
    });
  }

  async function qr(numberId) {
    const row = await configFor(numberId);
    await assertConfigured(numberId);
    const sessions = await getSessionList();
    const existing = sessions.find(item => item?.name === row.sessionName);
    if (!existing || !isOwned(existing, numberId) || existing.status !== 'SCAN_QR_CODE') throw fail('QR indisponível. Atualize o estado e confirme se a sessão aguarda pareamento.');
    const image = await client.getQR(row.sessionName);
    const signature = Buffer.from([137,80,78,71,13,10,26,10]);
    if (image?.mimetype !== 'image/png' || typeof image.data !== 'string' || image.data.length > 400000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(image.data) || !Buffer.from(image.data, 'base64').subarray(0, 8).equals(signature)) {
      throw fail('Imagem QR inválida retornada pelo WAHA.', 502);
    }
    return {mimetype: 'image/png', data: image.data};
  }

  return {
    list: refreshAll,
    status: current,
    connect,
    disconnect,
    reconnect,
    qr
  };
}
