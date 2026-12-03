const statuses = new Set([
  'NOT_CONFIGURED', 'STOPPED', 'STARTING', 'SCAN_QR_CODE', 'WORKING',
  'FAILED', 'PASSKEY_REQUIRED', 'PASSKEY_CONFIRMATION_REQUIRED', 'UNKNOWN'
]);
const sources = new Set(['webhook', 'monitor', 'admin', 'connect', 'reconnect', 'pairing']);
const safeCode = value => typeof value === 'string' && /^[a-z0-9_-]{1,64}$/.test(value) ? value : null;

/** Update one session and append a status event atomically when its state changes. */
export async function updateWahaSessionState(db, {
  numberId, connectionEnabled = null, status = null, errorCode = null, source = 'monitor'
}) {
  if (!/^forp_0[123]$/.test(numberId || '')) throw new TypeError('Número de sessão inválido');
  if (connectionEnabled !== null && typeof connectionEnabled !== 'boolean') throw new TypeError('Flag de conexão inválida');
  if (status !== null && !statuses.has(status)) throw new TypeError('Status WAHA inválido');
  if (!sources.has(source)) throw new TypeError('Origem do evento inválida');

  const result = await db.query(`
    WITH previous AS MATERIALIZED (
      SELECT status
      FROM connect_waha_sessions
      WHERE number_id=$1
      FOR UPDATE
    ),
    updated AS (
      UPDATE connect_waha_sessions
      SET connection_enabled=COALESCE($2::boolean, connection_enabled),
          automation_enabled=CASE
            WHEN $2::boolean IS FALSE OR COALESCE($3::text, status) IN ('STOPPED','FAILED','NOT_CONFIGURED') THEN false
            ELSE automation_enabled
          END,
          status=COALESCE($3::text, status),
          last_status_at=now(),
          last_error_code=$4,
          updated_at=now()
      WHERE number_id=$1
      RETURNING number_id, status
    ),
    logged AS (
      INSERT INTO connect_waha_session_events(number_id, previous_status, status, source, error_code)
      SELECT $1, previous.status, updated.status, $5, $4
      FROM previous CROSS JOIN updated
      WHERE previous.status IS DISTINCT FROM updated.status
      RETURNING id
    )
    SELECT number_id FROM updated
  `, [numberId, connectionEnabled, status, safeCode(errorCode), source]);

  if (result.rowCount !== 1 && !result.rows?.length) {
    const error = new Error('Cadastro da sessão não encontrado no PostgreSQL.');
    error.status = 404;
    throw error;
  }
  return true;
}

export async function readWahaSessionHistory(db) {
  const result = await db.query(`
    SELECT number_id, previous_status, status, source, error_code, occurred_at
    FROM connect_waha_session_events
    WHERE occurred_at >= now() - interval '30 days'
    ORDER BY occurred_at DESC, id DESC
    LIMIT 60
  `);
  const grouped = new Map();
  for (const row of result.rows || []) {
    const events = grouped.get(row.number_id) || [];
    if (events.length < 5) events.push({
      previousStatus: statuses.has(row.previous_status) ? row.previous_status : null,
      status: statuses.has(row.status) ? row.status : 'UNKNOWN',
      source: sources.has(row.source) ? row.source : 'monitor',
      errorCode: safeCode(row.error_code),
      occurredAt: row.occurred_at
    });
    grouped.set(row.number_id, events);
  }
  return grouped;
}
