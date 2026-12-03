import { createServer } from 'node:http';
import { createHmac, timingSafeEqual, createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import {readWahaConfig,createWahaClient,createWahaDiagnostics,createWahaTransport,registerWahaTest,checkSignature} from './waha.js';
import {createSessionControl} from './waha-sessions.js';
import {createWahaMultiSessionManager} from './waha-multi-sessions.js';
import {createWahaCommercialWebhook} from './waha-commercial-webhook.js';
import {createWahaCommercialAutomation} from './waha-commercial-automation.js';
import { migrate } from './persistence.js';
import {createAdmin} from './admin.js';

const equal = (a,b) => timingSafeEqual(createHash('sha256').update(String(a)).digest(), createHash('sha256').update(String(b)).digest());
const safeCode = v => typeof v === 'number' && Number.isSafeInteger(v) ? v : undefined;
const maskId = v => typeof v === 'string' && v.length > 8 ? v.slice(-8) : undefined;
export function createApp({ verifyToken, appSecret, automation, databaseCheck, admin, diagnostics, waha, commercialWaha, log = console.log }) {
  if (!waha && (!verifyToken || !appSecret)) throw new Error('Defina WHATSAPP_VERIFY_TOKEN e META_APP_SECRET');
  return createServer(async (req, res) => {
    const send = (code, text, type = 'text/plain; charset=utf-8') => { res.writeHead(code, {'Content-Type':type,'Cache-Control':'no-store'}); res.end(text); };
    try {
      const url = new URL(req.url, 'http://localhost');
      if (req.method === 'GET' && ['/', '/health'].includes(url.pathname)) {
        let db='not_configured';try{if(databaseCheck){await databaseCheck();db='ok';}}catch{db='unavailable';}
        return send(db==='unavailable'?503:200, JSON.stringify({service:'40Hz Connect',status:db==='unavailable'?'degraded':'ok',phase:waha?12:8,database:db,...(waha?{provider:'waha'}:{})}), 'application/json');
      }
      if (url.pathname==='/admin'||url.pathname.startsWith('/admin/')) {if(!admin)return send(503,'Painel desativado');return await admin(req,res,url);}
      if (waha) {
        if (url.pathname !== '/webhook/waha') return send(404,'Not found');
        if (req.method !== 'POST') return send(405,'Method not allowed');
        const chunks=[];let size=0;
        for await(const chunk of req){size+=chunk.length;if(size>1024*1024)return send(413,'Payload too large');chunks.push(chunk);}
        const raw=Buffer.concat(chunks);
        if(!checkSignature(raw,req.headers,waha.hookSecret)){log(JSON.stringify({event:'waha_webhook_rejected',reason:'signature'}));return send(401,'Invalid signature');}
        let event;try{event=JSON.parse(raw.toString('utf8'));}catch{return send(400,'Invalid JSON');}
        if (commercialWaha?.handles(event)) await commercialWaha.receive(event);
        else await waha.receive(event);
        return send(200,'OK');
      }
      if (url.pathname !== '/webhook') return send(404,'Not found');
      if (req.method === 'GET') {
        const challenge = url.searchParams.get('hub.challenge');
        if (url.searchParams.get('hub.mode') === 'subscribe' && challenge !== null && equal(url.searchParams.get('hub.verify_token') ?? '',verifyToken)) {
          log(JSON.stringify({event:'webhook_verified'}));
          return send(200,challenge);
        }
        return send(403,'Forbidden');
      }
      if (req.method !== 'POST') return send(405,'Method not allowed');
      const chunks=[]; let size=0;
      for await (const chunk of req) { size+=chunk.length; if(size>1024*1024) { send(413,'Payload too large'); return; } chunks.push(chunk); }
      const raw=Buffer.concat(chunks);
      const expected='sha256='+createHmac('sha256',appSecret).update(raw).digest('hex');
      if (!equal(req.headers['x-hub-signature-256'] ?? '',expected)) return send(401,'Invalid signature');
      let body; try { body=JSON.parse(raw.toString('utf8')); } catch { return send(400,'Invalid JSON'); }
      if (body?.object !== 'whatsapp_business_account') return send(200,'OK');
      for (const entry of Array.isArray(body.entry)?body.entry:[]) {
        for (const change of Array.isArray(entry?.changes)?entry.changes:[]) {
          if (change?.field !== 'messages') continue;
          const value=change.value;
          for(const status of Array.isArray(value?.statuses)?value.statuses:[]) {
            await diagnostics?.status(entry?.id,value?.metadata,status);
            const allowed=['sent','delivered','read','failed','deleted','warning'];
            log(JSON.stringify({event:'message_status',status:allowed.includes(status?.status)?status.status:'unknown',messageIdSuffix:maskId(status?.id),errorCodes:(Array.isArray(status?.errors)?status.errors:[]).map(x=>safeCode(x?.code)).filter(x=>x!==undefined)}));
          }
          for(const msg of Array.isArray(value?.messages)?value.messages:[]) {
            log(JSON.stringify({event:'incoming_message',messageIdSuffix:maskId(msg?.id)}));
            await diagnostics?.incoming(entry?.id,value?.metadata,msg);
            await automation?.enqueue(entry?.id,value?.metadata,msg);
          }
          if (!value?.statuses?.length && !value?.messages?.length) log(JSON.stringify({event:'messages_webhook_received'}));
        }
      }
      return send(200,'OK');
    } catch { log(JSON.stringify({event:'request_error'})); if(!res.headersSent) send(500,'Internal error'); else res.end(); }
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 const env=process.env,port=Number(env.PORT||8080);
 async function start(){
  if(env.WHATSAPP_PROVIDER!=='waha'||!env.DATABASE_URL)throw Error('Configure WHATSAPP_PROVIDER=waha e DATABASE_URL');
  const config=readWahaConfig(env);
  const {Pool}=await import('pg');const pool=new Pool({connectionString:env.DATABASE_URL,max:5,connectionTimeoutMillis:5000,statement_timeout:5000});
  pool.on('error',()=>console.error(JSON.stringify({event:'database_pool_error'})));
  await migrate(pool);await registerWahaTest(pool);
  // Legacy queue is never consumed in this runtime; remove pending identifiers/intents from retired transport.
  await pool.query("UPDATE connect_events SET status='expired',recipient=NULL,intent=NULL,finished_at=now() WHERE number_id<>'waha_test' AND status IN ('pending','processing')");
  console.log(JSON.stringify({event:'database_migrated',phase:12}));
  if(!config.enabled)await pool.query("UPDATE connect_events SET status='expired',recipient=NULL,intent=NULL,finished_at=now() WHERE number_id='waha_test' AND status IN ('pending','processing')");
  const client=createWahaClient(config),diagnostics=createWahaDiagnostics({pool,client,config});
  const testProfile=env.FORP_TEST_PROFILE||'forp_02';
  const waha=createWahaTransport({pool,config,client,diagnostics,testProfile,tz:env.TZ||'America/Sao_Paulo'});
  const sessionControl=createSessionControl({client,config,webhookUrl:env.WAHA_WEBHOOK_URL||undefined});
  const commercialPilotMasterEnabled=env.FORP_WAHA_AUTOMATION_ENABLED==='true';
  const wahaMultiSessions=createWahaMultiSessionManager({pool,client,config,webhookUrl:env.WAHA_WEBHOOK_URL||undefined,commercialAutomationEnabled:commercialPilotMasterEnabled});
  // Reconcile WAHA's real session state before any queue worker can claim work.
  // A failed WAHA read aborts startup; it must not leave a 30-second window in
  // which stale database state could be treated as a healthy connected line.
  const startupSessions=await wahaMultiSessions.reconcileAtStartup();
  console.log(JSON.stringify({event:'waha_startup_reconciled',lineCount:startupSessions.length,lines:startupSessions.map(line=>({line:line.numberId,status:line.status,identity:line.identity,connectionEnabled:line.connectionEnabled,automationEnabled:line.automationEnabled}))}));
  const commercialAutomation=createWahaCommercialAutomation({
    pool, client, secret:config.secret,
    globalEnabled:commercialPilotMasterEnabled,
    tz:env.TZ||'America/Sao_Paulo'
  });
  const commercialWaha=createWahaCommercialWebhook({pool,config,automation:commercialAutomation,onSessionStatus:wahaMultiSessions.handleSessionStatus});
  const admin=env.ADMIN_PASSWORD?createAdmin({pool,diagnostics,sessionControl,wahaMultiSessions,password:env.ADMIN_PASSWORD,appSecret:config.secret,enabled:config.enabled,testProfile,tz:env.TZ||'America/Sao_Paulo'}):undefined;
  const server=createApp({waha,commercialWaha,admin,databaseCheck:()=>pool.query('SELECT 1')});
  let ticking=false;const timer=setInterval(async()=>{if(ticking)return;ticking=true;try{await waha.tick();await commercialAutomation.tick();}catch{console.error(JSON.stringify({event:'waha_worker_error'}));}finally{ticking=false;}},1000);
  let monitoring=false;const sessionMonitorTimer=setInterval(async()=>{if(monitoring)return;monitoring=true;try{await wahaMultiSessions.monitor();}catch{console.error(JSON.stringify({event:'waha_session_monitor_failed'}));}finally{monitoring=false;}},30000);sessionMonitorTimer.unref?.();
  const cleanup=async()=>{try{await pool.query("DELETE FROM connect_diagnostics WHERE observed_at<now()-interval '7 days'");await pool.query("DELETE FROM connect_events WHERE finished_at<now()-interval '7 days'");await pool.query('DELETE FROM connect_sessions WHERE expires_at<=now()');await pool.query('DELETE FROM connect_waha_outbound WHERE expires_at<=now()');await pool.query("DELETE FROM connect_closure_notices WHERE notice_day < CURRENT_DATE - 7");await pool.query("DELETE FROM connect_waha_session_events WHERE occurred_at<now()-interval '90 days'");}catch{console.error(JSON.stringify({event:'cleanup_failed'}));}};
  await cleanup();const cleanupTimer=setInterval(()=>void cleanup(),3600000);
  server.listen(port,'0.0.0.0',()=>console.log(JSON.stringify({event:'server_started',port,phase:12,provider:'waha',automationEnabled:config.enabled,commercialAutomationEnabled:commercialAutomation.enabled})));
  const stop=()=>{clearInterval(timer);clearInterval(sessionMonitorTimer);clearInterval(cleanupTimer);server.close(()=>{void pool.end().finally(()=>process.exit(0));});};
  process.once('SIGTERM',stop);process.once('SIGINT',stop);
 }
 start().catch(()=>{console.error(JSON.stringify({event:'startup_failed',hint:'Check DATABASE_URL, pg, WHATSAPP_PROVIDER and WAHA/CONNECT variables'}));process.exit(1);});
}
