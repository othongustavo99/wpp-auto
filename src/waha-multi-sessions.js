import {forpWahaSessionDefinitions, listWahaSessionRegistry, getWahaSessionConfig, maskWahaPhone} from './waha-registry.js';
import {loadProfile} from './profiles.js';
import {updateWahaSessionState, readWahaSessionHistory} from './waha-session-history.js';

const allowedStatuses = new Set([
  'NOT_CONFIGURED', 'STOPPED', 'STARTING', 'SCAN_QR_CODE', 'WORKING',
  'FAILED', 'PASSKEY_REQUIRED', 'PASSKEY_CONFIRMATION_REQUIRED', 'UNKNOWN'
]);
const fail = (message, status = 409) => Object.assign(Error(message), {status});
const phoneFromJid = value => typeof value === 'string' && /^\d{8,15}@c\.us$/.test(value) ? value.slice(0, -5) : null;
const owner = '40hz-connect-forp';
const FIRST_PILOT_NUMBER_ID = 'forp_01';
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

export function createWahaMultiSessionManager({pool, client, config, webhookUrl = 'http://wpp-auto.railway.internal:8080/webhook/waha', commercialAutomationEnabled = false}) {
  if (!pool || typeof pool.query !== 'function') throw new TypeError('PostgreSQL pool inválido');
  if (!client || typeof client.list !== 'function') throw new TypeError('Cliente WAHA inválido');
  if (!config?.hookSecret || config.hookSecret.length < 32) throw new Error('Segredo de webhook WAHA inválido');
  const callback = validateWebhookUrl(webhookUrl);
  const locks = new Set();
  const pairingCodeLastRequestedAt = new Map();
  const pilotMasterEnabled = commercialAutomationEnabled === true;
  // Authorization is recorded in PostgreSQL per commercial line. Only the document
  // reference and approver role are stored; the document/email itself is never uploaded.
  async function activeApprovals(db = pool) {
    const result = await db.query(`
      SELECT number_id, approver_role, document_date, recorded_at
      FROM connect_pilot_authorizations
      WHERE revoked_at IS NULL
    `);
    return new Map((result.rows || []).map(row => [row.number_id, row]));
  }
  async function hasApprovalFor(numberId, db = pool) {
    const approvals = await activeApprovals(db);
    return approvals.has(numberId);
  }
  function validApprovalInput({approvalReference, approverRole, documentDate, acknowledged, confirmation}, numberId) {
    const reference = typeof approvalReference === 'string' ? approvalReference.trim() : '';
    const role = typeof approverRole === 'string' ? approverRole.trim().replace(/\s+/g, ' ') : '';
    const date = typeof documentDate === 'string' ? documentDate.trim() : '';
    if (confirmation !== numberId || acknowledged !== true) throw fail(numberId === 'all' ? 'Confirme expressamente que recebeu a autorização escrita e que ela cobre os três números.' : 'Confirme expressamente que recebeu a autorização escrita e que ela cobre esta linha.', 400);
    if (!/^[A-Za-z0-9][A-Za-z0-9._/#-]{2,79}$/.test(reference)) throw fail('Informe somente o identificador/protocolo do documento, com 3 a 80 caracteres.', 400);
    if (!/^[\p{L}\p{N}][\p{L}\p{N} .,'()/&_-]{1,79}$/u.test(role)) throw fail('Informe o cargo ou área responsável pela autorização (2 a 80 caracteres).', 400);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) throw fail('Informe a data real do documento no formato AAAA-MM-DD.', 400);
    const today = new Date().toISOString().slice(0, 10);
    if (date > today) throw fail('A data do documento não pode estar no futuro.', 400);
    return {reference, role, date};
  }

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

  async function persist(numberId, {connectionEnabled = null, status = null, errorCode = null, source = 'monitor'}, db = pool) {
    return updateWahaSessionState(db, {
      numberId,
      connectionEnabled,
      status: status === null ? null : normalizeStatus(status),
      errorCode: safeError(errorCode),
      source
    });
  }

  async function configFor(numberId, {allowAutomation = false} = {}) {
    const session = await getWahaSessionConfig(pool, numberId);
    if (session.automationEnabled && !allowAutomation) throw fail('A automação desta linha não está autorizada nesta etapa.');
    return session;
  }

  // Wait for the commercial worker to finish before pausing a line. This avoids
  // a claimed job being sent after the administrator has confirmed the pause.
  async function pauseAutomation(numberId, {connectionEnabled = null, status = null, errorCode = null, source = 'admin'} = {}) {
    const connection = await pool.connect();
    let workerLocked = false;
    let transactionOpen = false;
    try {
      await connection.query('SELECT pg_advisory_lock(40400302)');
      workerLocked = true;
      await connection.query('BEGIN');
      transactionOpen = true;
      await connection.query('SELECT pg_advisory_xact_lock(40400303)');
      await persist(numberId, {connectionEnabled, status, errorCode, source}, connection);
      await connection.query(`
        UPDATE connect_waha_sessions
        SET automation_enabled=false, updated_at=now()
        WHERE number_id=$1
      `, [numberId]);
      await connection.query(`
        UPDATE connect_events
        SET status='expired',recipient=NULL,intent=NULL,finished_at=now()
        WHERE number_id=$1 AND status IN ('pending','processing')
      `, [numberId]);
      await connection.query('COMMIT');
      transactionOpen = false;
    } catch (error) {
      if (transactionOpen) await connection.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      if (workerLocked) await connection.query('SELECT pg_advisory_unlock(40400302)').catch(() => {});
      connection.release();
    }
  }

  async function assertConfigured(numberId) {
    const registry = await listWahaSessionRegistry(pool);
    const row = registry.find(item => item.numberId === numberId);
    if (!row) throw fail('Número FORP desconhecido.', 404);
    if (!row.configured) throw fail('O cadastro desta linha está incompleto ou divergente. Corrija a configuração antes de conectar.');
    return row;
  }

  function assertFirstPilotLine(numberId, action = 'conexão') {
    if (numberId !== FIRST_PILOT_NUMBER_ID) {
      throw fail(`Nesta fase, somente Bragança Paulista (${FIRST_PILOT_NUMBER_ID}) pode realizar ${action}. As demais linhas permanecem bloqueadas.`, 423);
    }
  }

  async function assertCommercialSessionIsolation(sessions = null) {
    const currentSessions = sessions || await getSessionList();
    for (const definition of forpWahaSessionDefinitions) {
      const existing = currentSessions.find(session => session?.name === definition.sessionName);
      if (existing && !isOwned(existing, definition.numberId)) {
        throw fail(`A sessão ${definition.sessionName} já existe, mas não pertence ao 40Hz Connect ou tem metadados divergentes. Nenhuma sessão comercial foi alterada.`, 409);
      }
    }
    return currentSessions;
  }

  function publicState(registry, session, definition, activePilotNumberId = null, approval = null, sessionIsolationConflictNumberId = null) {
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

    const connectionEnabled = registry.connectionEnabled === true && ownedByApp && errorCode !== 'identity_mismatch' && !['STOPPED', 'FAILED', 'NOT_CONFIGURED'].includes(status);
    const automationEnabled = registry.automationEnabled === true && connectionEnabled && status === 'WORKING' && identity === 'ok';
    const pilotActiveElsewhere = !!activePilotNumberId && activePilotNumberId !== registry.numberId;
    const approvalReferenceRecorded = !!approval;
    const pilotScopeAllowed = registry.numberId === FIRST_PILOT_NUMBER_ID;
    const sessionIsolationReady = !sessionIsolationConflictNumberId;
    const commonConnectionGuard = sessionIsolationReady && !pilotMasterEnabled && !config.enabled && registry.configured && registry.automationEnabled !== true && !automationEnabled && identity !== 'mismatch';
    const canPrepare = !exists && commonConnectionGuard;
    const canStartPairing = exists && ownedByApp && ['STOPPED', 'FAILED'].includes(status) && approvalReferenceRecorded && commonConnectionGuard;
    const canConnect = canPrepare || canStartPairing;
    const canQr = sessionIsolationReady && approvalReferenceRecorded && !pilotMasterEnabled && !config.enabled && registry.automationEnabled !== true && registry.configured && ownedByApp && status === 'SCAN_QR_CODE' && !automationEnabled;
    const canDisconnect = ownedByApp && status !== 'STOPPED';
    const canReconnect = sessionIsolationReady && approvalReferenceRecorded && !pilotMasterEnabled && registry.configured && ownedByApp && !config.enabled && registry.automationEnabled !== true && !automationEnabled && !['STOPPED', 'FAILED', 'SCAN_QR_CODE', 'STARTING'].includes(status) && identity !== 'mismatch';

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
      pairingPrepared: ownedByApp && status === 'STOPPED',
      status,
      identity,
      connectedNumber: identity === 'ok' ? maskWahaPhone(definition.expectedNumber) : null,
      connectionEnabled,
      automationEnabled,
      lastStatusAt: registry.lastStatusAt,
      lastErrorCode: errorCode || registry.lastErrorCode || null,
      canConnect,
      canQr,
      canPairingCode: canQr,
      canDisconnect,
      canReconnect,
      pilotScopeAllowed,
      pilotScopeMessage: pilotScopeAllowed ? 'Bragança será a primeira linha elegível para ativação comercial. As três sessões podem ser preparadas e conectadas após autorização.' : 'Esta linha pode ser preparada e conectada após autorização. A ativação comercial permanece restrita ao piloto inicial de Bragança.',
      otherCommercialSessionNumberId: sessionIsolationConflictNumberId,
      pilotMasterEnabled,
      approvalReferenceRecorded,
      approvalRecordedAt: approval?.recorded_at ?? null,
      approvalDocumentDate: approval?.document_date ?? null,
      approvalAuthorityRole: approval?.approver_role ?? null,
      canRecordAuthorization: !approvalReferenceRecorded && !pilotMasterEnabled && !config.enabled,
      canRevokeAuthorization: approvalReferenceRecorded,
      pilotActiveElsewhere,
      activePilotNumberId: pilotActiveElsewhere ? activePilotNumberId : null,
      canEnableAutomation: pilotScopeAllowed && pilotMasterEnabled && approvalReferenceRecorded && !pilotActiveElsewhere && sessionIsolationReady && registry.configured && ownedByApp && identity === 'ok' && status === 'WORKING' && connectionEnabled && !automationEnabled,
      canDisableAutomation: automationEnabled
    };
  }

  async function refreshAll() {
    const [registry, sessions, approvals] = await Promise.all([listWahaSessionRegistry(pool), getSessionList(), activeApprovals()]);
    const byName = new Map(sessions.map(session => [session?.name, session]));
    const activePilotNumberId = registry.find(item => {
      if (item.automationEnabled !== true || item.connectionEnabled !== true) return false;
      const definition = forpWahaSessionDefinitions.find(candidate => candidate.numberId === item.numberId);
      const session = byName.get(definition?.sessionName);
      return !!session && isOwned(session, item.numberId) && session.status === 'WORKING' && sessionIdentity(session, definition.expectedNumber) === 'ok';
    })?.numberId ?? null;
    const results = [];
    for (const definition of forpWahaSessionDefinitions) {
      const row = registry.find(item => item.numberId === definition.numberId);
      const session = byName.get(definition.sessionName) || null;
      const isolationConflict = forpWahaSessionDefinitions.find(candidate => {
        const candidateSession = byName.get(candidate.sessionName);
        return !!candidateSession && !isOwned(candidateSession, candidate.numberId);
      });
      const approval = approvals.get(definition.numberId) || null;
      const result = publicState(row, session, definition, activePilotNumberId, approval, isolationConflict?.numberId ?? null);
      // An admin action already owns this line. Do not race its start/stop sequence
      // with a dashboard refresh or the periodic monitor.
      if (locks.has(definition.numberId)) {
        results.push(result);
        continue;
      }
      if (session && result.owned) {
        const identityMismatch = result.identity === 'mismatch';
        const runningWithoutApproval = session.status !== 'STOPPED' && !approval;
        const runningWithoutArmedConnection = session.status !== 'STOPPED' && row.connectionEnabled !== true;
        if (identityMismatch) {
          await pauseAutomation(definition.numberId, {
            connectionEnabled: false,
            status: 'FAILED',
            errorCode: 'identity_mismatch',
            source: 'monitor'
          });
          if (session.status !== 'STOPPED') await client.stopSession(definition.sessionName).catch(() => {});
          result.status = 'FAILED';
          result.lastErrorCode = 'identity_mismatch';
          result.connectionEnabled = false;
          result.automationEnabled = false;
          const effectiveSession = {...session, status: 'FAILED'};
          const effectiveRow = {...row, connectionEnabled: false, automationEnabled: false, status: 'FAILED', lastErrorCode: 'identity_mismatch'};
          Object.assign(result, publicState(effectiveRow, effectiveSession, definition, activePilotNumberId, approval, isolationConflict?.numberId ?? null));
        } else if (runningWithoutApproval || runningWithoutArmedConnection) {
          const errorCode = runningWithoutApproval ? 'authorization_missing' : 'connection_not_armed';
          await pauseAutomation(definition.numberId, {
            connectionEnabled: false,
            status: 'STOPPED',
            errorCode,
            source: 'monitor'
          });
          try {
            if (session.status !== 'STOPPED') await client.stopSession(definition.sessionName);
            result.status = 'STOPPED';
            result.lastErrorCode = errorCode;
          } catch {
            await persist(definition.numberId, {
              connectionEnabled: false,
              status: 'FAILED',
              errorCode: 'waha_stop_failed',
              source: 'monitor'
            });
            result.status = 'FAILED';
            result.lastErrorCode = 'waha_stop_failed';
          }
          result.connectionEnabled = false;
          result.automationEnabled = false;
          const effectiveSession = {...session, status: result.status};
          const effectiveRow = {...row, connectionEnabled: false, automationEnabled: false, status: result.status, lastErrorCode: errorCode};
          Object.assign(result, publicState(effectiveRow, effectiveSession, definition, activePilotNumberId, approval, isolationConflict?.numberId ?? null));
        } else {
          const statusNeedsSafePause = (result.connectionEnabled !== true
            && (row.connectionEnabled === true || row.automationEnabled === true))
            || (row.automationEnabled === true && result.status !== 'WORKING');
          if (statusNeedsSafePause) {
            // A connection loss must wait for the outbound worker lock and expire
            // queued/claimed work before a later reconnection can resume service.
            await pauseAutomation(definition.numberId, {
              // Transitional states may recover their connection, but never their
              // automation. Preserve an authorized armed connection for pairing.
              connectionEnabled: result.connectionEnabled,
              status: result.status,
              errorCode: result.lastErrorCode || (result.connectionEnabled ? 'session_not_working' : null),
              source: 'monitor'
            });
            result.automationEnabled = false;
            result.lastErrorCode = result.lastErrorCode || (result.connectionEnabled ? 'session_not_working' : null);
          } else {
            await persist(definition.numberId, {
              connectionEnabled: result.connectionEnabled,
              status: result.status,
              errorCode: result.lastErrorCode,
              source: 'monitor'
            });
          }
          if (result.identity === 'mismatch' && session.status !== 'STOPPED') {
            await client.stopSession(definition.sessionName).catch(() => {});
          }
        }
      } else if (session && !result.owned) {
        if (row.connectionEnabled === true || row.automationEnabled === true) {
          await pauseAutomation(definition.numberId, {
            connectionEnabled: false, status: 'FAILED', errorCode: 'session_conflict', source: 'monitor'
          });
        } else {
          await persist(definition.numberId, {connectionEnabled: false, status: 'FAILED', errorCode: 'session_conflict', source: 'monitor'});
        }
      } else if (!session && row.configured && (row.status !== 'NOT_CONFIGURED' || row.connectionEnabled === true || row.automationEnabled === true)) {
        // A previously prepared/connected WAHA session disappeared. Correct the
        // persisted state and expire any residual queue before it can be reused.
        await pauseAutomation(definition.numberId, {
          connectionEnabled: false, status: 'NOT_CONFIGURED', errorCode: 'session_not_found', source: 'monitor'
        });
        result.status = 'NOT_CONFIGURED';
        result.connectionEnabled = false;
        result.automationEnabled = false;
        result.pairingPrepared = false;
        result.lastErrorCode = 'session_not_found';
      }
      results.push(result);
    }
    const history = await readWahaSessionHistory(pool);
    for (const result of results) {
      const statusHistory = history.get(result.numberId) || [];
      const latest = statusHistory[0] || null;
      result.statusHistory = statusHistory;
      result.disconnectionAlert = !!latest && latest.previousStatus === 'WORKING' && latest.status !== 'WORKING';
    }
    return results;
  }

  async function current(numberId) {
    const results = await refreshAll();
    const result = results.find(item => item.numberId === numberId);
    if (!result) throw fail('Número FORP desconhecido.', 404);
    return result;
  }

  // Called before the HTTP server and queue workers start. If WAHA/PostgreSQL
  // cannot be reconciled, startup fails closed instead of processing stale work.
  async function reconcileAtStartup() {
    const results = await refreshAll();
    const ids = new Set(results.map(item => item.numberId));
    if (results.length !== forpWahaSessionDefinitions.length
      || forpWahaSessionDefinitions.some(definition => !ids.has(definition.numberId))) {
      throw fail('Não foi possível reconciliar todas as sessões comerciais antes de iniciar os workers.', 503);
    }
    return results;
  }

  async function connect(numberId) {
    return exclusive(numberId, async () => {
      const row = await configFor(numberId);
      await assertConfigured(numberId);
      if (config.enabled) throw fail('Desative WAHA_AUTOMATION_ENABLED antes de preparar ou conectar linhas comerciais.', 409);
      if (pilotMasterEnabled) throw fail('Mantenha FORP_WAHA_AUTOMATION_ENABLED=false durante a preparação, pareamento e validação.', 423);
      const definition = forpWahaSessionDefinitions.find(item => item.numberId === numberId);
      if (!definition || !row.sessionName) throw fail('Definição oficial da sessão não encontrada.', 404);
      const sessions = await getSessionList();
      const existing = sessions.find(item => item?.name === row.sessionName);
      await assertCommercialSessionIsolation(sessions);

      if (existing && !isOwned(existing, numberId)) throw fail('Já existe uma sessão com esse nome que não pertence ao 40Hz Connect. Nenhuma alteração foi feita.');
      if (existing && sessionIdentity(existing, row.expectedNumber) === 'mismatch') {
        await client.stopSession(row.sessionName).catch(() => {});
        await persist(numberId, {connectionEnabled: false, status: 'FAILED', errorCode: 'identity_mismatch', source: 'connect'});
        throw fail('O WhatsApp conectado não corresponde ao número cadastrado. A sessão foi pausada; confira o aparelho antes de tentar novamente.');
      }

      if (!existing) {
        // Preparation only: creating an owned STOPPED session does not access
        // the WhatsApp account, request a QR, or require the signed approval.
        const readiness = await preflight(numberId);
        if (!readiness.readyToPrepare) throw fail('Pré-verificação bloqueou a preparação. Resolva os itens bloqueados no relatório antes de criar a sessão.', 423);
        await client.createSession({name: row.sessionName, start: false, config: sessionConfig(numberId)});
        const updatedList = await getSessionList();
        const updated = updatedList.find(item => item?.name === row.sessionName);
        if (!updated || !isOwned(updated, numberId) || updated.status !== 'STOPPED') {
          throw fail('A sessão preparada não foi confirmada como STOPPED e pertencente ao 40Hz Connect. Nenhum pareamento foi iniciado.', 502);
        }
        await persist(numberId, {connectionEnabled: false, status: 'STOPPED', source: 'connect'});
        return current(numberId);
      }

      if (!(await hasApprovalFor(numberId))) throw fail('A sessão está preparada, mas o pareamento está bloqueado até receber e registrar a autorização escrita da FORP para esta linha.', 423);
      const readiness = await preflight(numberId);
      if (!readiness.readyToConnect) throw fail('Pré-verificação bloqueou o pareamento. Resolva os itens bloqueados no relatório antes de iniciar a sessão.', 423);

      if (existing.status === 'STOPPED' || existing.status === 'FAILED') {
        if (existing.status !== 'STOPPED') await client.stopSession(row.sessionName);
        await client.updateSession(row.sessionName, {name: row.sessionName, config: sessionConfig(numberId)});
        await client.startSession(row.sessionName);
      } else if (!['WORKING', 'STARTING', 'SCAN_QR_CODE'].includes(existing.status)) {
        throw fail('Estado atual da sessão não permite conexão segura.');
      }
      const updatedList = await getSessionList();
      const updated = updatedList.find(item => item?.name === row.sessionName);
      if (updated && sessionIdentity(updated, row.expectedNumber) === 'mismatch') {
        await client.stopSession(row.sessionName).catch(() => {});
        await persist(numberId, {connectionEnabled: false, status: 'FAILED', errorCode: 'identity_mismatch', source: 'connect'});
        throw fail('A identidade retornada pelo WAHA não corresponde ao número esperado. A sessão foi pausada.');
      }
      await persist(numberId, {connectionEnabled: true, status: updated ? normalizeStatus(updated.status) : 'STARTING', source: 'connect'});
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
      // Pause and expire queued work before asking WAHA to stop the session.
      await pauseAutomation(numberId, {
        connectionEnabled: false,
        status: existing ? 'STOPPED' : 'NOT_CONFIGURED',
        source: 'admin'
      });
      if (existing && existing.status !== 'STOPPED') await client.stopSession(definition.sessionName);
      // Deliberately do not call logout: credentials remain in the persistent WAHA volume.
      return current(numberId);
    });
  }

  async function reconnect(numberId) {
    return exclusive(numberId, async () => {
      const row = await configFor(numberId);
      await assertConfigured(numberId);
      if (!(await hasApprovalFor(numberId))) throw fail('Reconexão comercial bloqueada: a autorização escrita desta linha não está ativa.', 423);
      if (config.enabled) throw fail('Desative WAHA_AUTOMATION_ENABLED antes de reconectar linhas comerciais.');
      if (pilotMasterEnabled) throw fail('Mantenha FORP_WAHA_AUTOMATION_ENABLED=false durante o pareamento e a validação da conexão.', 423);
      const sessions = await getSessionList();
      const existing = sessions.find(item => item?.name === row.sessionName);
      if (!existing || !isOwned(existing, numberId)) throw fail('Sessão ainda não criada pelo 40Hz Connect. Use Conectar primeiro.');
      if (sessionIdentity(existing, row.expectedNumber) === 'mismatch') {
        await client.stopSession(row.sessionName).catch(() => {});
        await persist(numberId, {connectionEnabled: false, status: 'FAILED', errorCode: 'identity_mismatch', source: 'reconnect'});
        throw fail('Identidade incorreta. A sessão foi pausada e não será reconectada.');
      }
      if (['STARTING', 'SCAN_QR_CODE'].includes(existing.status)) throw fail('A sessão ainda está iniciando ou aguarda QR. Atualize o estado antes de reconectar.');
      const readiness = await preflight(numberId);
      if (!readiness.readyToConnect) throw fail('Pré-verificação bloqueou a reconexão. Resolva os itens bloqueados no relatório antes de continuar.', 423);
      await assertCommercialSessionIsolation();
      if (existing.status !== 'STOPPED') await client.stopSession(row.sessionName);
      await client.updateSession(row.sessionName, {name: row.sessionName, config: sessionConfig(numberId)});
      await client.startSession(row.sessionName);
      const updatedList = await getSessionList();
      const updated = updatedList.find(item => item?.name === row.sessionName);
      await persist(numberId, {connectionEnabled: true, status: updated ? normalizeStatus(updated.status) : 'STARTING', source: 'reconnect'});
      return current(numberId);
    });
  }

  async function handleSessionStatus(numberId, statusValue, identityOk) {
    if (!forpWahaSessionDefinitions.some(item => item.numberId === numberId)) throw fail('Número FORP desconhecido.', 404);
    const status = normalizeStatus(statusValue);
    return exclusive(numberId, async () => {
      if (status === 'WORKING' && identityOk !== true) {
        await pauseAutomation(numberId, {
          connectionEnabled: false,
          status: 'FAILED',
          errorCode: 'identity_mismatch',
          source: 'webhook'
        });
        const definition = forpWahaSessionDefinitions.find(item => item.numberId === numberId);
        const sessions = await getSessionList().catch(() => []);
        const session = sessions.find(item => item?.name === definition.sessionName);
        if (session && isOwned(session, numberId) && session.status !== 'STOPPED') {
          await client.stopSession(definition.sessionName).catch(() => {});
        }
        return false;
      }
      if (status === 'STOPPED' || status === 'FAILED') {
        await pauseAutomation(numberId, {
          connectionEnabled: false,
          status,
          errorCode: status === 'FAILED' ? 'waha_session_failed' : null,
          source: 'webhook'
        });
        return true;
      }
      // STARTING, SCAN_QR_CODE, passkey and unknown states are also a loss
      // of usable transport. Keep an authorized connection armed if present,
      // but require a deliberate administrative action to resume automation.
      if (status !== 'WORKING') {
        const current = await getWahaSessionConfig(pool, numberId);
        if (current.automationEnabled) {
          await pauseAutomation(numberId, {
            status,
            errorCode: 'session_not_working',
            source: 'webhook'
          });
          return true;
        }
      }
      await persist(numberId, {status, source: 'webhook'});
      return true;
    });
  }

  async function setAutomation(numberId, enabled, confirmation) {
    return exclusive(numberId, async () => {
      if (!forpWahaSessionDefinitions.some(item => item.numberId === numberId)) throw fail('Número FORP desconhecido.', 404);
      if (enabled === true) assertFirstPilotLine(numberId, 'ativar automação comercial');
      if (typeof enabled !== 'boolean') throw fail('Informe enabled como booleano.', 400);
      if (confirmation !== numberId) throw fail('Confirmação da linha inválida. Informe o identificador exato do número.', 400);

      if (!enabled) {
        await pauseAutomation(numberId);
        return current(numberId);
      }

      if (!(await hasApprovalFor(numberId))) throw fail('Piloto comercial bloqueado: registre no painel a autorização escrita da FORP para esta linha.', 423);
      if (!pilotMasterEnabled) throw fail('Piloto comercial bloqueado. A variável mestre FORP_WAHA_AUTOMATION_ENABLED permanece desativada.', 423);
      if (config.enabled) throw fail('Desative WAHA_AUTOMATION_ENABLED antes de habilitar o piloto comercial.', 423);
      await assertConfigured(numberId);
      await assertCommercialSessionIsolation();
      const row = await getWahaSessionConfig(pool, numberId);
      if (!row.connectionEnabled || row.status !== 'WORKING') throw fail('Conecte e confirme a identidade desta linha antes de habilitar o piloto.', 409);

      const definition = forpWahaSessionDefinitions.find(item => item.numberId === numberId);
      const sessions = await getSessionList();
      const session = sessions.find(item => item?.name === definition.sessionName);
      if (!session || !isOwned(session, numberId)) throw fail('A sessão WAHA não existe ou não pertence ao 40Hz Connect.', 409);
      if (session.status !== 'WORKING' || sessionIdentity(session, definition.expectedNumber) !== 'ok') {
        throw fail('A sessão precisa estar WORKING e com o número exato confirmado no WAHA.', 409);
      }

      const profile = await loadProfile(pool, row.profileId);
      if (profile.settings.automationEnabled !== true) throw fail('A automação deste perfil está pausada no painel. Habilite o perfil antes de ativar o piloto.', 409);

      const connection = await pool.connect();
      let committed = false;
      try {
        await connection.query('BEGIN');
        await connection.query('SELECT pg_advisory_xact_lock(40400303)');
        // Revalidate under the same transaction lock used for revocation.
        if (!(await hasApprovalFor(numberId, connection))) throw fail('A autorização desta linha não está mais ativa.', 423);
        const active = await connection.query(`
          SELECT number_id FROM connect_waha_sessions
          WHERE automation_enabled IS TRUE AND number_id<>$1
          ORDER BY number_id LIMIT 1 FOR UPDATE
        `, [numberId]);
        if (active.rows?.length) throw fail('Já existe outro piloto comercial ativo (' + active.rows[0].number_id + '). Pause-o antes de ativar esta linha.', 409);
        const updated = await connection.query(`
          UPDATE connect_waha_sessions
          SET automation_enabled=true, updated_at=now()
          WHERE number_id=$1 AND connection_enabled=true AND status='WORKING' AND automation_enabled=false
          RETURNING number_id
        `, [numberId]);
        if (updated.rowCount !== 1) {
          const currentRow = await getWahaSessionConfig(connection, numberId);
          if (!(currentRow.connectionEnabled && currentRow.status === 'WORKING' && currentRow.automationEnabled)) {
            throw fail('A linha deixou de atender aos critérios de ativação. Atualize o estado e tente novamente.', 409);
          }
        }
        await connection.query('COMMIT');
        committed = true;
      } catch (error) {
        if (!committed) await connection.query('ROLLBACK').catch(() => {});
        if (error?.code === '23505') throw fail('Outra linha comercial foi ativada simultaneamente. Atualize o painel.', 409);
        throw error;
      } finally { connection.release(); }
      return current(numberId);
    });
  }

  async function requestPairingCode(numberId, confirmation) {
    if (confirmation !== numberId) throw fail('Confirme o identificador exato da linha antes de solicitar o código.', 400);
    return exclusive(numberId, async () => {
      const row = await configFor(numberId);
      await assertConfigured(numberId);
      if (!(await hasApprovalFor(numberId))) throw fail('Código de vinculação bloqueado: a autorização escrita desta linha não está ativa.', 423);
      if (config.enabled || pilotMasterEnabled) throw fail('Mantenha os interruptores mestres desligados durante o pareamento.', 423);
      if (!row.connectionEnabled) throw fail('Crie/inicie primeiro a sessão e aguarde SCAN_QR_CODE antes de solicitar o código.', 409);
      if (typeof client.requestPairingCode !== 'function') throw fail('Esta versão do cliente WAHA não oferece código de vinculação. Use QR Code como alternativa.', 501);
      await assertCommercialSessionIsolation();
      const sessions = await getSessionList();
      const existing = sessions.find(item => item?.name === row.sessionName);
      if (!existing || !isOwned(existing, numberId) || existing.status !== 'SCAN_QR_CODE') {
        throw fail('Código indisponível. A sessão precisa pertencer ao 40Hz Connect e estar em SCAN_QR_CODE.', 409);
      }
      if (sessionIdentity(existing, row.expectedNumber) === 'mismatch') {
        await client.stopSession(row.sessionName).catch(() => {});
        await persist(numberId, {connectionEnabled: false, status: 'FAILED', errorCode: 'identity_mismatch', source: 'pairing'});
        throw fail('O número esperado diverge da sessão. Ela foi pausada; confira o aparelho oficial antes de tentar novamente.', 409);
      }
      const now = Date.now();
      const last = pairingCodeLastRequestedAt.get(numberId) || 0;
      if (now - last < 30000) throw fail('Aguarde 30 segundos antes de solicitar outro código de vinculação.', 429);
      pairingCodeLastRequestedAt.set(numberId, now);
      let result;
      try {
        result = await client.requestPairingCode(row.sessionName, row.expectedNumber);
      } catch {
        throw fail('O WAHA não conseguiu gerar o código de vinculação. Aguarde ou use o QR Code como alternativa.', 502);
      }
      const code = typeof result?.code === 'string' ? result.code.trim().toUpperCase() : '';
      if (!/^[A-Z0-9]{4,8}(?:-[A-Z0-9]{4,8})?$/.test(code) || code.length > 20) {
        throw fail('O WAHA retornou um código inválido. Use o QR Code como alternativa.', 502);
      }
      // Pairing codes are returned once to the authenticated admin and are never logged or persisted.
      return {numberId, sessionName: row.sessionName, code};
    });
  }

  async function preflight(numberId) {
    const definition = forpWahaSessionDefinitions.find(item => item.numberId === numberId);
    if (!definition) throw fail('Número FORP desconhecido.', 404);
    const pilotScopeAllowed = numberId === FIRST_PILOT_NUMBER_ID;

    const read = async fn => {
      if (typeof fn !== 'function') return {ok: false, value: null};
      try { return {ok: true, value: await fn()}; }
      catch { return {ok: false, value: null}; }
    };
    const [registryRead, sessionsRead, pingRead, versionRead, healthRead, environmentRead, profileRead, approvalsRead] = await Promise.all([
      read(() => listWahaSessionRegistry(pool)),
      read(() => getSessionList()),
      read(typeof client.ping === 'function' ? () => client.ping() : null),
      read(typeof client.serverVersion === 'function' ? () => client.serverVersion() : null),
      read(typeof client.health === 'function' ? () => client.health() : null),
      read(typeof client.serverEnvironment === 'function' ? () => client.serverEnvironment() : null),
      read(() => loadProfile(pool, definition.profileId)),
      read(() => activeApprovals())
    ]);

    const registry = registryRead.ok ? registryRead.value.find(item => item.numberId === numberId) : null;
    const sessions = sessionsRead.ok ? sessionsRead.value : [];
    const session = sessions.find(item => item?.name === definition.sessionName) || null;
    const owned = !!session && isOwned(session, numberId);
    const identity = sessionIdentity(session, definition.expectedNumber);
    const sessionStatus = session?.status || 'NOT_CONFIGURED';
    const profileEnabled = profileRead.ok && profileRead.value?.settings?.automationEnabled === true;
    const activeElsewhere = registryRead.ok && registryRead.value.some(item => item.numberId !== numberId && item.automationEnabled === true);
    const sessionIsolationConflict = sessionsRead.ok ? forpWahaSessionDefinitions.find(candidate => {
      const candidateSession = sessions.find(item => item?.name === candidate.sessionName);
      return !!candidateSession && !isOwned(candidateSession, candidate.numberId);
    }) : null;
    const sessionIsolationReady = sessionsRead.ok && !sessionIsolationConflict;

    const env = environmentRead.value && typeof environmentRead.value === 'object' ? environmentRead.value : {};
    const engine = typeof env.WHATSAPP_DEFAULT_ENGINE === 'string' ? env.WHATSAPP_DEFAULT_ENGINE.toUpperCase() : '';
    const isEnabledEnv = value => value === true || ['true', '1', 'yes'].includes(String(value ?? '').trim().toLowerCase());
    // WAHA documents both names in its configuration guidance; reject either
    // spelling when enabled so STOPPED commercial lines cannot be force-started.
    const restartAllSessions = isEnabledEnv(env.WHATSAPP_RESTART_ALL_SESSIONS)
      || isEnabledEnv(env.WAHA_RESTART_ALL_SESSIONS);
    const forcedStartNames = String(env.WHATSAPP_START_SESSION ?? '')
      .split(/[\s,]+/).map(value => value.trim().toLowerCase()).filter(Boolean);
    const forcedCommercialStart = forpWahaSessionDefinitions.some(definition => forcedStartNames.includes(definition.sessionName.toLowerCase()));
    const sessionAutostartSafe = !restartAllSessions && !forcedCommercialStart;
    const storageBackend = env.WHATSAPP_SESSIONS_POSTGRESQL_URL ? 'postgresql' : env.WHATSAPP_SESSIONS_MONGODB_URL ? 'mongodb' : 'local';
    const storagePath = typeof env.WAHA_LOCAL_STORE_BASE_DIR === 'string' ? env.WAHA_LOCAL_STORE_BASE_DIR : '/app/.sessions';
    const health = healthRead.value && typeof healthRead.value === 'object' ? healthRead.value : {};
    const healthParts = {...(health.info || {}), ...(health.error || {}), ...(health.details || {})};
    const storageHealth = healthParts['sessionsFiles.space'] && typeof healthParts['sessionsFiles.space'] === 'object' ? healthParts['sessionsFiles.space'] : null;
    const storageHealthPath = typeof storageHealth?.path === 'string' ? storageHealth.path : storagePath;
    const storageHealthOk = health.status === 'ok' && ['ok', 'up'].includes(storageHealth?.status) && storageHealthPath === '/app/.sessions';
    const privateApi = (() => {
      try { const url = new URL(config.base); return url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname.endsWith('.railway.internal')); }
      catch { return false; }
    })();
    const webhookSecure = typeof config.hookSecret === 'string' && config.hookSecret.length >= 32 && !!callback;
    const apiReady = sessionsRead.ok && pingRead.ok;
    const infrastructureReady = registry?.configured === true && apiReady && privateApi && engine === 'NOWEB' && storageBackend === 'local' && storagePath === '/app/.sessions' && storageHealthOk && webhookSecure && sessionAutostartSafe && config.enabled === false;
    const sessionReady = owned && sessionStatus === 'WORKING' && identity === 'ok' && registry?.connectionEnabled === true;
    const noOtherPilot = !activeElsewhere;
    const technicalReady = infrastructureReady && sessionReady && profileEnabled && noOtherPilot && sessionIsolationReady;
    const approval = approvalsRead.ok ? approvalsRead.value.get(numberId) : null;
    const approvalReferenceRecorded = !!approval;
    const readyToPrepare = registry?.configured === true && infrastructureReady && (!session || owned) && identity !== 'mismatch' && sessionIsolationReady && !pilotMasterEnabled;
    const readyToConnect = readyToPrepare && approvalReferenceRecorded && (!session || owned) && identity !== 'mismatch';
    const preparedForAuthorization = infrastructureReady && sessionIsolationReady && owned && sessionStatus === 'STOPPED' && identity !== 'mismatch' && registry?.connectionEnabled === false && registry?.automationEnabled === false && profileRead.ok && profileEnabled && noOtherPilot && approvalsRead.ok && !pilotMasterEnabled;
    const readyForActivation = technicalReady && approvalReferenceRecorded && pilotMasterEnabled && pilotScopeAllowed;

    const checks = [
      {id: 'pilot_scope', label: 'Escopo das três linhas', status: 'ok', detail: 'As três linhas FORP estão cadastradas de forma independente. O primeiro piloto de automação permanece restrito a Bragança Paulista.'},
      {id: 'registry', label: 'Cadastro PostgreSQL da linha', status: registry?.configured ? 'ok' : 'blocked', detail: registry?.configured ? 'Empresa, número, sessão, perfil e unidades correspondem ao cadastro oficial.' : 'Cadastro ausente ou divergente; revise números, sessões e a associação exata das unidades.'},
      {id: 'api', label: 'API WAHA e conectividade', status: apiReady && privateApi ? 'ok' : 'blocked', detail: apiReady && privateApi ? 'API responde pela rede privada ou HTTPS.' : 'WAHA indisponível ou endereço não privado.'},
      {id: 'server_version', label: 'Versão do WAHA', status: versionRead.ok && typeof versionRead.value?.version === 'string' ? 'ok' : 'pending', detail: versionRead.ok && typeof versionRead.value?.version === 'string' ? 'Versão identificada pela API.' : 'A versão não foi retornada pelo endpoint de diagnóstico.'},
      {id: 'engine', label: 'Motor configurado', status: engine === 'NOWEB' ? 'ok' : 'blocked', detail: engine === 'NOWEB' ? 'NOWEB confirmado.' : 'O motor não foi confirmado como NOWEB.'},
      {id: 'storage', label: 'Persistência das credenciais', status: storageHealthOk && storageBackend === 'local' && storagePath === '/app/.sessions' ? 'ok' : 'blocked', detail: storageHealthOk && storageBackend === 'local' && storagePath === '/app/.sessions' ? 'Armazenamento local saudável em /app/.sessions. A persistência entre deploys depende do volume Railway montado neste caminho.' : 'Não foi possível confirmar o armazenamento local saudável em /app/.sessions.'},
      {id: 'session_autostart', label: 'Inicialização automática das sessões paradas', status: sessionAutostartSafe ? 'ok' : 'blocked', detail: sessionAutostartSafe ? 'As variáveis de início forçado não apontam para as linhas comerciais; sessões preparadas permanecem paradas após reinicialização.' : restartAllSessions ? 'WHATSAPP_RESTART_ALL_SESSIONS ou WAHA_RESTART_ALL_SESSIONS está ativa e iniciaria sessões STOPPED. Defina false ou remova a variável no serviço WAHA.' : 'WHATSAPP_START_SESSION inclui uma sessão comercial e iniciaria essa linha no boot. Remova o nome comercial dessa variável no serviço WAHA.'},
      {id: 'webhook', label: 'Webhook assinado', status: webhookSecure ? 'ok' : 'blocked', detail: webhookSecure ? 'Segredo HMAC presente e callback validado.' : 'Configuração HMAC/callback incompleta.'},
      {id: 'session_owner', label: 'Propriedade da sessão', status: !session ? 'pending' : owned ? 'ok' : 'blocked', detail: !session ? 'Sessão comercial ainda não criada.' : owned ? 'Sessão identificada como pertencente ao 40Hz Connect.' : 'Já existe uma sessão com esse nome que não pertence ao 40Hz Connect.'},
      {id: 'session_status', label: 'Estado da sessão', status: sessionStatus === 'WORKING' ? 'ok' : 'pending', detail: sessionStatus === 'WORKING' ? 'WAHA informa WORKING.' : `Estado atual: ${sessionStatus}.`},
      {id: 'identity', label: 'Identidade do WhatsApp', status: identity === 'ok' ? 'ok' : identity === 'mismatch' ? 'blocked' : 'pending', detail: identity === 'ok' ? 'Número conectado corresponde ao número cadastrado.' : identity === 'mismatch' ? 'Identidade divergente. Não pareie nem envie mensagens.' : 'A identidade ainda não pode ser confirmada.'},
      {id: 'connection_flag', label: 'Conexão registrada no sistema', status: registry?.connectionEnabled === true ? 'ok' : 'pending', detail: registry?.connectionEnabled === true ? 'Conexão administrativa habilitada.' : 'Conecte e confirme a sessão antes de ativar o atendimento.'},
      {id: 'profile', label: 'Perfil de atendimento', status: !profileRead.ok ? 'blocked' : profileEnabled ? 'ok' : 'pending', detail: !profileRead.ok ? 'Não foi possível consultar o perfil.' : profileEnabled ? 'Automação do perfil habilitada.' : 'Perfil pausado no painel.'},
      {id: 'single_pilot', label: 'Piloto único', status: noOtherPilot ? 'ok' : 'blocked', detail: noOtherPilot ? 'Nenhuma outra linha está com automação habilitada.' : 'Outra linha comercial já está marcada como piloto.'},
      {id: 'other_connection', label: 'Isolamento das sessões', status: sessionIsolationReady ? 'ok' : 'blocked', detail: sessionIsolationReady ? 'Cada linha possui nome e metadados próprios; sessões legítimas das outras unidades são permitidas.' : `A sessão ${sessionIsolationConflict?.numberId || 'comercial'} tem metadados divergentes ou não pertence ao 40Hz Connect. Revise antes de continuar.`},
      {id: 'approval', label: 'Autorização escrita da FORP', status: approvalReferenceRecorded ? 'ok' : 'pending', detail: approvalReferenceRecorded ? 'Autorização registrada no PostgreSQL para esta linha; o documento não é armazenado.' : 'Aguardando autorização escrita; registre no painel somente o identificador do documento/protocolo e a área responsável.'},
      {id: 'test_engine', label: 'Automação da sessão de teste', status: config.enabled === false ? 'ok' : 'blocked', detail: config.enabled === false ? 'WAHA_AUTOMATION_ENABLED está desligada.' : 'Desligue a automação da sessão de teste antes do piloto comercial.'},
      {id: 'master_guard', label: 'Proteção durante o pareamento', status: pilotMasterEnabled && !session ? 'blocked' : 'ok', detail: pilotMasterEnabled && !session ? 'Desligue FORP_WAHA_AUTOMATION_ENABLED antes de criar a sessão e parear o WhatsApp.' : 'O interruptor mestre não libera envios durante a validação da conexão.'},
      {id: 'master', label: 'Interruptor mestre comercial', status: pilotMasterEnabled ? 'ok' : 'pending', detail: pilotMasterEnabled ? 'Interruptor mestre ligado.' : 'Permanece desligado durante a conexão e os testes.'}
    ];
    const blockers = checks.filter(item => item.status === 'blocked').length;
    const pending = checks.filter(item => item.status === 'pending').length;
    const serverVersion = versionRead.ok && versionRead.value && typeof versionRead.value.version === 'string' ? versionRead.value.version.slice(0, 40) : null;
    return {
      numberId,
      sessionName: definition.sessionName,
      checkedAt: new Date().toISOString(),
      sessionStatus,
      identity: identity === 'ok' ? 'confirmed' : identity === 'mismatch' ? 'mismatch' : 'unconfirmed',
      engine: engine || 'unknown',
      serverVersion,
      technicalReady,
      preparedForAuthorization,
      readyToPrepare,
      readyToConnect,
      readyForActivation,
      blockers,
      pending,
      status: readyForActivation ? 'READY_FOR_ACTIVATION' : blockers > 0 ? 'NOT_READY' : !approvalReferenceRecorded && (sessionReady || session) ? 'WAITING_FOR_AUTHORIZATION' : sessionReady ? 'WAITING_FOR_MASTER' : session && readyToConnect && ['STOPPED', 'FAILED'].includes(sessionStatus) ? 'READY_TO_START_PAIRING' : !session && readyToPrepare ? 'READY_TO_PREPARE' : !approvalReferenceRecorded ? 'WAITING_FOR_AUTHORIZATION' : 'NOT_READY',
      approvalReferenceRecorded,
      approvalDocumentDate: approval?.document_date ?? null,
      approvalAuthorityRole: approval?.approver_role ?? null,
      pilotMasterEnabled,
      pilotScopeAllowed,
      sessionIsolationReady,
      checks
    };
  }

  async function recordAuthorization(numberId, input = {}) {
    if (!forpWahaSessionDefinitions.some(item => item.numberId === numberId)) throw fail('Número FORP desconhecido.', 404);
    if (pilotMasterEnabled || config.enabled) throw fail('Desligue os interruptores mestres antes de registrar a autorização do piloto.', 423);
    await assertConfigured(numberId);
    const values = validApprovalInput(input, numberId);
    try {
      const result = await pool.query(`
        INSERT INTO connect_pilot_authorizations(number_id, approval_reference, approver_role, document_date, recorded_by)
        VALUES($1,$2,$3,$4::date,'admin')
        RETURNING recorded_at, document_date, approver_role
      `, [numberId, values.reference, values.role, values.date]);
      const row = result.rows?.[0];
      if (!row) throw fail('Não foi possível registrar a autorização.', 500);
      return {numberId, approvalReferenceRecorded: true, recordedAt: row.recorded_at, documentDate: row.document_date, approverRole: row.approver_role};
    } catch (error) {
      if (error?.code === '23505') throw fail('Já existe uma autorização ativa para esta linha. Revogue-a antes de registrar outra.', 409);
      throw error;
    }
  }

  async function recordAllAuthorizations(input = {}) {
    if (pilotMasterEnabled || config.enabled) throw fail('Desligue os interruptores mestres antes de registrar a autorização.', 423);
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail('Informe os dados da autorização conjunta.', 400);
    const values = validApprovalInput(input, 'all');
    const ids = forpWahaSessionDefinitions.map(item => item.numberId);
    for (const numberId of ids) await assertConfigured(numberId);
    // One atomic INSERT; the unique active-authorization index prevents a
    // partially saved batch if any of the three lines already has an approval.
    try {
      const result = await pool.query(`
        INSERT INTO connect_pilot_authorizations(number_id, approval_reference, approver_role, document_date, recorded_by)
        SELECT line_id,$2,$3,$4::date,'admin' FROM unnest($1::text[]) AS lines(line_id)
        RETURNING number_id, recorded_at, document_date, approver_role
      `, [ids, values.reference, values.role, values.date]);
      return {lines: result.rows.map(row => ({numberId:row.number_id, approvalReferenceRecorded:true, recordedAt:row.recorded_at, documentDate:row.document_date, approverRole:row.approver_role}))};
    } catch (error) {
      if (error?.code === '23505') throw fail('Já existe autorização ativa em pelo menos uma linha. Nenhuma autorização do lote foi registrada. Confira os cartões.', 409);
      throw error;
    }
  }

  async function revokeAuthorization(numberId, {reason, confirmation} = {}) {
    if (!forpWahaSessionDefinitions.some(item => item.numberId === numberId)) throw fail('Número FORP desconhecido.', 404);
    if (confirmation !== numberId) throw fail('Confirmação da linha inválida.', 400);
    const safeReason = typeof reason === 'string' ? reason.trim().replace(/\s+/g, ' ') : '';
    if (safeReason.length < 5 || safeReason.length > 240) throw fail('Informe um motivo de revogação entre 5 e 240 caracteres.', 400);
    const connection = await pool.connect();
    let workerLocked = false;
    let transactionOpen = false;
    try {
      await connection.query('SELECT pg_advisory_lock(40400302)');
      workerLocked = true;
      await connection.query('BEGIN');
      transactionOpen = true;
      await connection.query('SELECT pg_advisory_xact_lock(40400303)');
      const updated = await connection.query(`
        UPDATE connect_pilot_authorizations
        SET revoked_at=now(), revoked_reason=$2
        WHERE number_id=$1 AND revoked_at IS NULL
        RETURNING id
      `, [numberId, safeReason]);
      if (updated.rowCount !== 1) throw fail('Não existe autorização ativa para esta linha.', 404);
      await connection.query(`
        UPDATE connect_waha_sessions
        SET automation_enabled=false, connection_enabled=false, updated_at=now()
        WHERE number_id=$1
      `, [numberId]);
      await connection.query(`
        UPDATE connect_events
        SET status='expired',recipient=NULL,intent=NULL,finished_at=now()
        WHERE number_id=$1 AND status IN ('pending','processing')
      `, [numberId]);
      await connection.query('COMMIT');
      transactionOpen = false;
      return {numberId, approvalReferenceRecorded: false, automationEnabled: false};
    } catch (error) {
      if (transactionOpen) await connection.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      if (workerLocked) await connection.query('SELECT pg_advisory_unlock(40400302)').catch(() => {});
      connection.release();
    }
  }

  async function qr(numberId) {
    const row = await configFor(numberId);
    await assertConfigured(numberId);
    if (!(await hasApprovalFor(numberId))) throw fail('QR comercial bloqueado: a autorização escrita desta linha não está ativa.', 423);
    if (pilotMasterEnabled) throw fail('Mantenha FORP_WAHA_AUTOMATION_ENABLED=false durante o pareamento.', 423);
    if (config.enabled) throw fail('Desative WAHA_AUTOMATION_ENABLED antes de consultar o QR comercial.', 423);
    await assertCommercialSessionIsolation();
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
    monitor: refreshAll,
    reconcileAtStartup,
    status: current,
    connect,
    disconnect,
    reconnect,
    qr,
    requestPairingCode,
    handleSessionStatus,
    preflight,
    recordAuthorization,
    recordAllAuthorizations,
    revokeAuthorization,
    setAutomation
  };
}
