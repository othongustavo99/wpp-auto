import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import { formatPayload } from './waha.js';
import { forpWahaSessionDefinitions, getWahaSessionConfig } from './waha-registry.js';
import { loadProfile, resolveProfileBranchText } from './profiles.js';
import { branches } from './automation.js';
import { planForDate } from './closures.js';

const COMMERCIAL_IDS = new Set(forpWahaSessionDefinitions.map(item => item.numberId));
const MAX_EVENT_AGE_MS = 10 * 60 * 1000;
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
const directJid = value => typeof value === 'string' && /^\d{8,20}@(c\.us|lid|s\.whatsapp\.net)$/.test(value);
const normalizeJid = value => typeof value === 'string'
  ? value.replace(/^(\d{8,20})@s\.whatsapp\.net$/, '$1@c.us')
  : null;
const safeEventId = value => typeof value === 'string' && value.length > 0 && value.length <= 1024;
const normalizedText = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

function recipientKey(secret) {
  return createHash('sha256').update(`40hz-connect:waha-recipient:${secret}`).digest();
}

/** Encrypts a direct-chat JID before it is held temporarily in the durable queue. */
export function encryptWahaRecipient(chatId, secret) {
  if (!directJid(chatId) || typeof secret !== 'string' || secret.length < 32) throw new Error('Destinatário WAHA inválido');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', recipientKey(secret), iv);
  const ciphertext = Buffer.concat([cipher.update(chatId, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${ciphertext.toString('base64url')}`;
}

/** Decrypts only the envelope produced by encryptWahaRecipient. */
export function decryptWahaRecipient(envelope, secret) {
  if (typeof envelope !== 'string' || !envelope.startsWith('enc:v1:') || typeof secret !== 'string' || secret.length < 32) throw new Error('Destinatário WAHA criptografado inválido');
  const parts = envelope.split(':');
  if (parts.length !== 5) throw new Error('Destinatário WAHA criptografado inválido');
  const iv = Buffer.from(parts[2], 'base64url');
  const tag = Buffer.from(parts[3], 'base64url');
  const ciphertext = Buffer.from(parts[4], 'base64url');
  if (iv.length !== 12 || tag.length !== 16 || ciphertext.length > 128) throw new Error('Destinatário WAHA criptografado inválido');
  const decipher = createDecipheriv('aes-256-gcm', recipientKey(secret), iv);
  decipher.setAuthTag(tag);
  const chatId = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  if (!directJid(chatId)) throw new Error('Destinatário WAHA descriptografado inválido');
  return chatId;
}
const messageType = payload => {
  const type = typeof payload?.type === 'string' ? payload.type.toLowerCase() : '';
  if (type === 'interactive' || selectedRowId(payload)) return 'interactive';
  if (['text', 'image', 'audio', 'video', 'document', 'sticker', 'location', 'contacts'].includes(type)) return type;
  if (payload?.hasMedia === true) {
    const mime = typeof payload?.media?.mimetype === 'string' ? payload.media.mimetype.toLowerCase() : '';
    if (mime.startsWith('image/')) return 'image';
    if (mime.startsWith('audio/')) return 'audio';
    if (mime.startsWith('video/')) return 'video';
    return 'document';
  }
  return typeof payload?.body === 'string' && payload.body.length ? 'text' : 'unknown';
};

function selectedRowId(payload) {
  const candidates = [
    payload?.interactive?.list_reply?.id,
    payload?._data?.message?.listResponse?.singleSelectReply?.selectedRowId,
    payload?._data?.message?.listResponse?.singleSelectReply?.rowId,
  ];
  return candidates.find(value => typeof value === 'string' && /^[a-z0-9_]{2,64}$/.test(value)) ?? '';
}

/**
 * Persist only a recognized menu command/unit. Free-form customer text is
 * deliberately discarded before it reaches PostgreSQL.
 */
export function sanitizeWahaCommercialIntent(payload, profileId) {
  const type = messageType(payload);
  if (type === 'text') {
    const raw = typeof payload?.body === 'string' ? payload.body : '';
    const normalized = normalizedText(raw);
    if (normalized === 'menu') return { type: 'text', text: { body: 'menu' } };
    if (/^[1-3]$/.test(normalized)) return { type: 'text', text: { body: normalized } };
    const allowed = forpWahaSessionDefinitions.find(item => item.profileId === profileId);
    const ids = allowed?.numberId === 'forp_01' ? ['braganca']
      : allowed?.numberId === 'forp_02' ? ['cambui', 'monte_verde', 'camanducaia']
      : allowed?.numberId === 'forp_03' ? ['joanopolis'] : [];
    const branchesForProfile = branches.filter(branch => ids.includes(branch.id));
    const branch = resolveProfileBranchText(raw, branchesForProfile);
    return { type: 'text', text: { body: branch?.name ?? '' } };
  }
  if (type === 'interactive') {
    const id = selectedRowId(payload);
    const allowed = forpWahaSessionDefinitions.find(item => item.profileId === profileId);
    const ids = allowed?.numberId === 'forp_02' ? ['cambui', 'monte_verde', 'camanducaia'] : [];
    return { type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: ids.includes(id) ? id : '' } } };
  }
  return { type };
}

function stateForDecision(row) {
  if (!row || ['NEW', 'EXPIRED'].includes(row.state)) return null;
  if (['PAUSED', 'CLOSED'].includes(row.state)) return { state: row.state, attempts: row.attempts ?? 0 };
  const mapped = row.state === 'MENU_PENDING' ? 'menu'
    : row.state === 'HUMAN_HANDOFF' || row.state === 'UNIT_SELECTED' ? 'handoff'
    : row.state;
  return { state: mapped, branch_id: row.branch_id, attempts: Number.isInteger(row.attempts) ? row.attempts : 0 };
}

function persistState(plan) {
  if (plan.next === 'menu' || plan.next === 'reminded') return 'MENU_PENDING';
  if (plan.next === 'handoff') return 'HUMAN_HANDOFF';
  throw new Error('Estado comercial não reconhecido');
}

export function createWahaCommercialAutomation({ pool, client, secret, globalEnabled = false, tz = 'America/Sao_Paulo', log = console.log, now = Date.now }) {
  if (!pool || typeof pool.query !== 'function') throw new TypeError('PostgreSQL pool inválido');
  if (!client || typeof client.sendToSession !== 'function') throw new TypeError('Cliente WAHA comercial inválido');
  if (typeof secret !== 'string' || secret.length < 32) throw new Error('CONNECT_SECRET inválido');
  const enabled = globalEnabled === true;
  let busy = false;

  const digest = (namespace, value) => createHmac('sha256', secret).update(`${namespace}:${value}`).digest('hex');
  const contactDigest = (numberId, jid) => digest(`waha:commercial:${numberId}:contact`, jid);
  const eventDigest = (numberId, eventId) => digest(`waha:commercial:${numberId}:incoming`, eventId);
  const outboundDigest = (numberId, eventId) => digest(`waha:commercial:${numberId}:outbound`, eventId);
  const outboundContentDigest = (numberId, contactHash, body) => digest(`waha:commercial:${numberId}:outbound-content`, `${contactHash}:${body}`);
  const emit = (event, extra = {}) => log(JSON.stringify({ event, ...extra }));

  async function enqueue(numberId, payload) {
    if (!enabled || !COMMERCIAL_IDS.has(numberId)) return false;
    const definition = forpWahaSessionDefinitions.find(item => item.numberId === numberId);
    const chatId = normalizeJid(payload?.from);
    if (payload?.fromMe !== false || !directJid(payload?.from) || !chatId || !safeEventId(payload?.id)) return false;
    if (chatId.endsWith('@c.us') && chatId.slice(0, -5) === definition.expectedNumber) return false;
    const timestamp = Number(payload?.timestamp) * 1000;
    const current = now();
    if (!Number.isFinite(timestamp) || timestamp <= 0 || current - timestamp > MAX_EVENT_AGE_MS || timestamp - current > MAX_FUTURE_SKEW_MS) return false;

    const session = await getWahaSessionConfig(pool, numberId);
    if (!session.connectionEnabled || !session.automationEnabled || session.status !== 'WORKING') return false;
    const intent = sanitizeWahaCommercialIntent(payload, session.profileId);
    const messageHash = eventDigest(numberId, payload.id);
    const contactHash = contactDigest(numberId, chatId);
    const inserted = await pool.query(`
      INSERT INTO connect_events(number_id,message_hash,contact_hash,recipient,intent,occurred_at)
      SELECT $1,$2,$3,$4,$5::jsonb,$6
      FROM connect_waha_sessions ws
      JOIN connect_numbers n ON n.id=ws.number_id
      WHERE ws.number_id=$1 AND ws.connection_enabled=true
        AND ws.automation_enabled=true AND ws.status='WORKING'
        AND n.company_id='forp' AND n.is_test=false
        AND EXISTS (SELECT 1 FROM connect_pilot_authorizations a WHERE a.number_id=ws.number_id AND a.revoked_at IS NULL)
      ON CONFLICT(number_id,message_hash) DO NOTHING
    `, [numberId, messageHash, contactHash, encryptWahaRecipient(chatId, secret), JSON.stringify(intent), new Date(timestamp)]);
    if (inserted.rowCount > 0) emit('waha_commercial_queued', { line: numberId, messageType: intent.type });
    return inserted.rowCount > 0;
  }

  async function handleOwnMessage(numberId, payload) {
    if (!COMMERCIAL_IDS.has(numberId) || payload?.fromMe !== true || !directJid(payload?.to || payload?.from) || !safeEventId(payload?.id)) return false;
    const definition = forpWahaSessionDefinitions.find(item => item.numberId === numberId);
    const chatId = normalizeJid(payload?.to || payload?.from);
    if (!chatId || chatId.endsWith('@c.us') && chatId.slice(0, -5) === definition.expectedNumber) return false;
    const eventHash = outboundDigest(numberId, payload.id);
    const echo = await pool.query('DELETE FROM connect_waha_outbound WHERE event_hash=$1 AND number_id=$2 RETURNING contact_hash', [eventHash, numberId]);
    if (echo.rowCount > 0) {
      emit('waha_commercial_bot_echo_ignored', { line: numberId, match: 'message_id' });
      return true;
    }
    // WAHA may publish the fromMe webhook before /api/sendText returns its ID.
    // A short-lived content HMAC marker closes that race without storing text.
    if (payload.source !== 'app' && typeof payload.body === 'string' && payload.body.length <= 4096) {
      const contactHash = contactDigest(numberId, chatId);
      const contentHash = outboundContentDigest(numberId, contactHash, payload.body);
      const pendingEcho = await pool.query(`
        WITH candidate AS (
          SELECT event_hash FROM connect_waha_outbound
          WHERE number_id=$1 AND contact_hash=$2 AND content_hash=$3
            AND expires_at>now() AND created_at>=now()-interval '30 seconds'
          ORDER BY created_at ASC LIMIT 1 FOR UPDATE SKIP LOCKED
        )
        DELETE FROM connect_waha_outbound o USING candidate c
        WHERE o.event_hash=c.event_hash
        RETURNING o.contact_hash
      `, [numberId, contactHash, contentHash]);
      if (pendingEcho.rowCount > 0) {
        emit('waha_commercial_bot_echo_ignored', { line: numberId, match: 'content_hmac' });
        return true;
      }
    }
    // WAHA marks messages sent through its REST API as source=api. If no
    // matching outbox marker exists, do not mistake another API echo for a
    // person typing from the WhatsApp app.
    if (payload.source === 'api') {
      emit('waha_commercial_api_echo_ignored', { line: numberId });
      return true;
    }
    const config = await getWahaSessionConfig(pool, numberId);
    const profile = await loadProfile(pool, config.profileId);
    const contactHash = contactDigest(numberId, chatId);
    await pool.query(`
      INSERT INTO connect_sessions(number_id,contact_hash,state,branch_id,attempts,expires_at,updated_at)
      VALUES($1,$2,'HUMAN_HANDOFF',NULL,0,now()+$3 * interval '1 hour',now())
      ON CONFLICT(number_id,contact_hash) DO UPDATE
      SET state='HUMAN_HANDOFF',attempts=0,expires_at=EXCLUDED.expires_at,updated_at=now()
    `, [numberId, contactHash, profile.settings.sessionTtlHours]);
    emit('waha_commercial_human_takeover', { line: numberId });
    return true;
  }

  async function finish(clientConnection, job, status) {
    await clientConnection.query(`
      UPDATE connect_events SET status=$3,recipient=NULL,intent=NULL,finished_at=now()
      WHERE number_id=$1 AND message_hash=$2
    `, [job.number_id, job.message_hash, status]);
  }

  async function tick() {
    if (!enabled || busy) return false;
    busy = true;
    let connection;
    let locked = false;
    let broken = false;
    try {
      connection = await pool.connect();
      locked = (await connection.query('SELECT pg_try_advisory_lock(40400302) AS locked')).rows?.[0]?.locked === true;
      if (!locked) return false;
      await connection.query(`
        UPDATE connect_events SET status='uncertain',recipient=NULL,intent=NULL,finished_at=now()
        WHERE number_id IN ('forp_01','forp_02','forp_03')
          AND status='processing' AND claimed_at<now()-interval '2 minutes'
      `);
      await connection.query(`
        UPDATE connect_events SET status='expired',recipient=NULL,intent=NULL,finished_at=now()
        WHERE number_id IN ('forp_01','forp_02','forp_03')
          AND status='pending' AND occurred_at<=now()-interval '24 hours'
      `);
      await connection.query(`DELETE FROM connect_events WHERE number_id IN ('forp_01','forp_02','forp_03') AND finished_at<now()-interval '7 days'`);
      await connection.query('DELETE FROM connect_sessions WHERE expires_at<=now()');
      await connection.query('DELETE FROM connect_waha_outbound WHERE expires_at<=now()');

      const claimed = await connection.query(`
        WITH candidate AS (
          SELECT e.number_id,e.message_hash
          FROM connect_events e
          JOIN connect_waha_sessions ws ON ws.number_id=e.number_id
          JOIN connect_numbers n ON n.id=e.number_id
          WHERE e.status='pending'
            AND ws.connection_enabled=true AND ws.automation_enabled=true AND ws.status='WORKING'
            AND n.company_id='forp' AND n.is_test=false
            AND EXISTS (SELECT 1 FROM connect_pilot_authorizations a WHERE a.number_id=ws.number_id AND a.revoked_at IS NULL)
            AND e.occurred_at>now()-interval '24 hours'
          ORDER BY e.created_at,e.message_hash
          LIMIT 1 FOR UPDATE OF e SKIP LOCKED
        )
        UPDATE connect_events e SET status='processing',claimed_at=now()
        FROM candidate c
        WHERE e.number_id=c.number_id AND e.message_hash=c.message_hash
        RETURNING e.*
      `);
      const job = claimed.rows?.[0];
      if (!job) return false;

      try {
        const session = await getWahaSessionConfig(connection, job.number_id);
        if (!session.connectionEnabled || !session.automationEnabled || session.status !== 'WORKING') {
          await finish(connection, job, 'expired');
          return false;
        }
        let chatId;
        try { chatId = decryptWahaRecipient(job.recipient, secret); }
        catch { await finish(connection, job, 'expired'); return false; }
        const profile = await loadProfile(connection, session.profileId);
        if (!profile.settings.automationEnabled) {
          await finish(connection, job, 'expired');
          return false;
        }
        const stored = (await connection.query(`
          SELECT state,branch_id,attempts FROM connect_sessions
          WHERE number_id=$1 AND contact_hash=$2 AND expires_at>now()
        `, [job.number_id, job.contact_hash])).rows?.[0] ?? null;
        if (stored && ['PAUSED', 'CLOSED'].includes(stored.state)) {
          await finish(connection, job, 'done');
          return false;
        }
        const state = stateForDecision(stored);
        const plan = await planForDate(connection,{msg:job.intent ?? {type:'unknown'},state,profile,date:new Date(now()),tz,numberId:job.number_id,contactHash:job.contact_hash});
        if (!plan) {
          if (stored?.state === 'HUMAN_HANDOFF' || stored?.state === 'handoff') {
            await connection.query(`
              UPDATE connect_sessions SET expires_at=now()+$3 * interval '1 hour',updated_at=now()
              WHERE number_id=$1 AND contact_hash=$2
            `, [job.number_id, job.contact_hash, profile.settings.sessionTtlHours]);
          }
          await finish(connection, job, 'done');
          return false;
        }

        // Persist the destination state before the send. If the API response is
        // uncertain, a repeated inbound event cannot trigger a duplicate greeting.
        const checkpoint = persistState(plan);
        await connection.query(`
          INSERT INTO connect_sessions(number_id,contact_hash,state,branch_id,attempts,expires_at,updated_at)
          VALUES($1,$2,$3,$4,$5,now()+$6 * interval '1 hour',now())
          ON CONFLICT(number_id,contact_hash) DO UPDATE SET
            state=EXCLUDED.state,branch_id=EXCLUDED.branch_id,attempts=EXCLUDED.attempts,
            expires_at=EXCLUDED.expires_at,updated_at=now()
        `, [job.number_id, job.contact_hash, checkpoint, plan.branch ?? null, plan.attempts ?? 0, profile.settings.sessionTtlHours]);

        const outboundBody = formatPayload(plan.payload);
        const pendingEchoKey = `pending:${digest(`waha:commercial:${job.number_id}:outbound-pending`, randomBytes(16).toString('hex'))}`;
        const contentHash = outboundContentDigest(job.number_id, job.contact_hash, outboundBody);
        // Persist a short-lived HMAC marker BEFORE sending, so an early fromMe
        // webhook cannot be mistaken for a human takeover while the API is in flight.
        await connection.query(`
          INSERT INTO connect_waha_outbound(event_hash,number_id,contact_hash,content_hash,expires_at)
          VALUES($1,$2,$3,$4,now()+interval '30 seconds')
        `, [pendingEchoKey, job.number_id, job.contact_hash, contentHash]);
        let sentId;
        try {
          sentId = await client.sendToSession(session.sessionName, chatId, session.expectedNumber, plan.payload);
        } catch (error) {
          if (error?.httpStatus) {
            await connection.query('DELETE FROM connect_waha_outbound WHERE event_hash=$1 AND number_id=$2', [pendingEchoKey, job.number_id]);
          }
          await finish(connection, job, error?.httpStatus ? 'failed' : 'uncertain');
          emit('waha_commercial_send_failed', {
            line: job.number_id,
            reason: typeof error?.safeReason === 'string' && /^[a-z0-9_-]{1,64}$/.test(error.safeReason) ? error.safeReason : 'send_failed',
            statePreserved: true,
          });
          return false;
        }
        const outHash = outboundDigest(job.number_id, sentId);
        await connection.query(`
          INSERT INTO connect_waha_outbound(event_hash,number_id,contact_hash,content_hash,expires_at)
          VALUES($1,$2,$3,NULL,now()+interval '7 days')
          ON CONFLICT(event_hash) DO NOTHING
        `, [outHash, job.number_id, job.contact_hash]);
        await connection.query('DELETE FROM connect_waha_outbound WHERE event_hash=$1 AND number_id=$2', [pendingEchoKey, job.number_id]);
        await finish(connection, job, 'done');
        const diagnosticHash = digest(`waha:commercial:${job.number_id}:sent`, sentId);
        await connection.query(`
          INSERT INTO connect_diagnostics(event_key,kind,error_codes,scope)
          VALUES($1,'accepted',ARRAY[]::integer[],$2) ON CONFLICT(event_key) DO NOTHING
        `, [diagnosticHash, job.number_id]);
        emit('waha_commercial_sent', { line: job.number_id, state: checkpoint, messageIdSuffix: sentId.slice(-8) });
        return true;
      } catch (error) {
        await finish(connection, job, 'uncertain').catch(() => {});
        emit('waha_commercial_worker_error', {
          line: job.number_id,
          sqlstate: typeof error?.code === 'string' && /^[0-9A-Z]{5}$/.test(error.code) ? error.code : undefined,
        });
        return false;
      }
    } catch (error) {
      broken = true;
      emit('waha_commercial_queue_error', {
        sqlstate: typeof error?.code === 'string' && /^[0-9A-Z]{5}$/.test(error.code) ? error.code : undefined,
      });
      return false;
    } finally {
      if (connection) {
        if (locked && !broken) {
          try { await connection.query('SELECT pg_advisory_unlock(40400302)'); }
          catch { broken = true; }
        }
        connection.release(broken);
      }
      busy = false;
    }
  }

  return { enqueue, handleOwnMessage, tick, enabled };
}
