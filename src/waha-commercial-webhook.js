import { createHmac } from 'node:crypto';
import { forpWahaSessionDefinitions, getWahaSessionConfig } from './waha-registry.js';
import {updateWahaSessionState} from './waha-session-history.js';

const OWNER = '40hz-connect-forp';
const allowedStatuses = new Set([
  'NOT_CONFIGURED', 'STOPPED', 'STARTING', 'SCAN_QR_CODE', 'WORKING',
  'FAILED', 'PASSKEY_REQUIRED', 'PASSKEY_CONFIRMATION_REQUIRED', 'UNKNOWN'
]);
const digitsFromJid = value => {
  if (typeof value !== 'string') return null;
  const match = value.match(/^(\d{8,15})@c\.us$/);
  return match?.[1] ?? null;
};
const normalizeChat = value => typeof value === 'string' ? value.replace(/^(\d{8,15})@s\.whatsapp\.net$/, '$1@c.us') : null;
const isDirectChat = value => typeof value === 'string' && /^\d{8,20}@(c\.us|lid|s\.whatsapp\.net)$/.test(value);
const safeEventId = value => typeof value === 'string' && value.length > 0 && value.length <= 1024;
const safeMessageType = payload => {
  const known = new Set(['text', 'image', 'audio', 'video', 'document', 'sticker', 'location', 'contacts', 'reaction']);
  const raw = typeof payload?.type === 'string' ? payload.type.toLowerCase() : '';
  if (known.has(raw)) return raw;
  if (payload?.hasMedia === true) {
    const mime = typeof payload?.media?.mimetype === 'string' ? payload.media.mimetype.toLowerCase() : '';
    if (mime.startsWith('image/')) return 'image';
    if (mime.startsWith('audio/')) return 'audio';
    if (mime.startsWith('video/')) return 'video';
    return 'document';
  }
  return typeof payload?.body === 'string' && payload.body.length ? 'text' : 'unknown';
};

/**
 * Session-aware WAHA webhook receiver for the three commercial FORP lines.
 * Commercial events are queued only when both the global and per-line gates
 * are enabled. The test session remains handled by createWahaTransport.
 */
export function createWahaCommercialWebhook({ pool, config, automation, onSessionStatus, log = console.log }) {
  if (!pool || typeof pool.query !== 'function') throw new TypeError('PostgreSQL pool inválido');
  if (!config?.secret || config.secret.length < 32) throw new Error('CONNECT_SECRET inválido');

  const bySession = new Map(forpWahaSessionDefinitions.map(item => [item.sessionName, item]));

  function handles(event) {
    return typeof event?.session === 'string' && bySession.has(event.session);
  }

  function ownsEvent(event, definition) {
    const metadata = event?.metadata;
    return metadata && metadata['connect.owner'] === OWNER && metadata['connect.number_id'] === definition.numberId;
  }

  async function markIdentityMismatch(numberId) {
    await updateWahaSessionState(pool, {
      numberId,
      connectionEnabled: false,
      status: 'FAILED',
      errorCode: 'identity_mismatch',
      source: 'webhook'
    });
  }

  async function recordIncoming(numberId, eventId, messageType, hasMedia) {
    const key = createHmac('sha256', config.secret)
      .update(`waha:commercial:${numberId}:incoming:${eventId}`)
      .digest('hex');
    const result = await pool.query(`
      INSERT INTO connect_diagnostics(event_key,kind,error_codes,scope)
      VALUES($1,'incoming',ARRAY[]::integer[],$2)
      ON CONFLICT(event_key) DO NOTHING
    `, [key, numberId]);
    if (result.rowCount > 0) {
      log(JSON.stringify({
        event: 'waha_commercial_message_received',
        line: numberId,
        messageType,
        hasMedia
      }));
    }
    return result.rowCount > 0;
  }

  async function updateSessionStatus(numberId, statusValue, identityOk) {
    const status = allowedStatuses.has(statusValue) ? statusValue : 'UNKNOWN';
    if (typeof onSessionStatus === 'function') {
      const accepted = await onSessionStatus(numberId, status, identityOk);
      if (!accepted && status === 'WORKING') {
        log(JSON.stringify({ event: 'waha_commercial_session_rejected', line: numberId, reason: 'identity_mismatch' }));
      } else {
        log(JSON.stringify({ event: 'waha_commercial_session_status', line: numberId, status }));
      }
      return accepted;
    }
    if (status === 'WORKING' && !identityOk) {
      await markIdentityMismatch(numberId);
      log(JSON.stringify({ event: 'waha_commercial_session_rejected', line: numberId, reason: 'identity_mismatch' }));
      return false;
    }
    const shouldDisable = status === 'STOPPED' || status === 'FAILED';
    await updateWahaSessionState(pool, {
      numberId,
      connectionEnabled: shouldDisable ? false : null,
      status,
      errorCode: status === 'FAILED' ? 'waha_session_failed' : null,
      source: 'webhook'
    });
    log(JSON.stringify({ event: 'waha_commercial_session_status', line: numberId, status }));
    return true;
  }

  async function receive(event) {
    if (!handles(event)) return false;
    const definition = bySession.get(event.session);
    if (!ownsEvent(event, definition)) {
      log(JSON.stringify({ event: 'waha_commercial_event_ignored', line: definition.numberId, reason: 'session_owner_mismatch' }));
      return false;
    }

    let session;
    try {
      session = await getWahaSessionConfig(pool, definition.numberId);
    } catch {
      log(JSON.stringify({ event: 'waha_commercial_event_ignored', line: definition.numberId, reason: 'registry_invalid' }));
      return false;
    }
    if (session.sessionName !== event.session || session.expectedNumber !== definition.expectedNumber) {
      log(JSON.stringify({ event: 'waha_commercial_event_ignored', line: definition.numberId, reason: 'session_registry_mismatch' }));
      return false;
    }

    const connectedNumber = digitsFromJid(event?.me?.id);
    const identityOk = connectedNumber === session.expectedNumber;

    if (event.event === 'session.status') {
      const nextStatus = typeof event?.payload?.status === 'string' ? event.payload.status : 'UNKNOWN';
      return updateSessionStatus(definition.numberId, nextStatus, identityOk);
    }

    if (!['message', 'message.any'].includes(event.event)) {
      log(JSON.stringify({ event: 'waha_commercial_event_ignored', line: definition.numberId, reason: 'unsupported_event' }));
      return false;
    }
    if (!identityOk) {
      await markIdentityMismatch(definition.numberId);
      log(JSON.stringify({ event: 'waha_commercial_message_ignored', line: definition.numberId, reason: 'identity_mismatch' }));
      return false;
    }
    if (!session.connectionEnabled || session.status === 'STOPPED' || session.status === 'FAILED') {
      log(JSON.stringify({ event: 'waha_commercial_message_ignored', line: definition.numberId, reason: 'connection_disabled' }));
      return false;
    }
    const payload = event?.payload;
    if (payload?.fromMe === true) {
      if (automation && isDirectChat(payload?.to || payload?.from) && safeEventId(payload?.id)) {
        return automation.handleOwnMessage(definition.numberId, payload);
      }
      log(JSON.stringify({ event: 'waha_commercial_message_ignored', line: definition.numberId, reason: 'own_message_not_direct_or_invalid' }));
      return false;
    }
    if (payload?.fromMe !== false || !isDirectChat(payload?.from) || !safeEventId(payload?.id)) {
      log(JSON.stringify({ event: 'waha_commercial_message_ignored', line: definition.numberId, reason: 'not_an_incoming_direct_message' }));
      return false;
    }
    if (digitsFromJid(normalizeChat(payload.from)) === session.expectedNumber) {
      log(JSON.stringify({ event: 'waha_commercial_message_ignored', line: definition.numberId, reason: 'own_number' }));
      return false;
    }

    const messageType = safeMessageType(payload);
    const recorded = await recordIncoming(definition.numberId, payload.id, messageType, payload.hasMedia === true);
    if (automation) {
      const queued = await automation.enqueue(definition.numberId, payload);
      return queued || recorded;
    }
    return recorded;
  }

  return { handles, receive };
}
