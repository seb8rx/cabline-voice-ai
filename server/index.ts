import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import {
  CHEMICALS,
  ComplianceRecord,
  PADDOCKS,
  SafetyEvaluation,
  SprayDraft,
  createEmptyDraft,
  evaluateSprayDraft,
} from './agronomy.js';
import { TurnMessage, processCabTurn } from './llm.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface ProtocolEvent {
  id: string;
  timestamp: string;
  direction: 'INBOUND_TWILIO' | 'OUTBOUND_TWILIO' | 'SYSTEM';
  eventType: string;
  summary: string;
  payload: Record<string, unknown>;
}

export interface LiveSessionState {
  active: boolean;
  callSid: string | null;
  callerPhone: string | null;
  startedAt: string | null;
  voiceState: 'IDLE' | 'LISTENING' | 'CHECKING_SAFETY' | 'SPEAKING' | 'INTERRUPTED';
  lastEngine: 'gemini' | 'openai' | 'deterministic';
  draft: SprayDraft;
  evaluation: SafetyEvaluation;
  transcript: Array<TurnMessage & { timestamp: string; interrupted?: boolean }>;
  protocolEvents: ProtocolEvent[];
  records: ComplianceRecord[];
  twilioConfigured: boolean;
  twilioNumber: string | null;
}

interface TwilioSetupMsg {
  type: 'setup';
  sessionId?: string;
  callSid?: string;
  from?: string;
  to?: string;
  direction?: string;
  customParameters?: Record<string, string>;
}

interface TwilioPromptMsg {
  type: 'prompt';
  voicePrompt?: string;
  lang?: string;
  last?: boolean;
}

interface TwilioInterruptMsg {
  type: 'interrupt';
  utteranceUntilInterrupt?: string;
  durationUntilInterruptMs?: number;
}

interface TwilioDtmfMsg {
  type: 'dtmf';
  digit?: string;
}

type TwilioIncomingMsg =
  | TwilioSetupMsg
  | TwilioPromptMsg
  | TwilioInterruptMsg
  | TwilioDtmfMsg
  | { type: string; [key: string]: unknown };

export function buildConversationRelayTwiml(wsUrl: string): string {
  const safeUrl = wsUrl.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  const greeting =
    'CabLine compliance radio ready. Give me your paddock, chemical, rate, and wind conditions whenever you are ready.';
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<Response>',
    '  <Connect>',
    `    <ConversationRelay url="${safeUrl}" welcomeGreeting="${greeting}" ttsProvider="google" voice="en-US-Neural2-F" transcriptionProvider="deepgram" speechModel="nova-2" interruptible="true" turnDetection="true">`,
    '      <Parameter name="app" value="cabline-voice-ai" />',
    '    </ConversationRelay>',
    '  </Connect>',
    '</Response>',
  ].join('\n');
}

export function verifyTwilioSignature(
  authToken: string,
  url: string,
  params: Record<string, string>,
  headerSignature: string
): boolean {
  const sortedKeys = Object.keys(params).sort();
  let data = url;
  for (const key of sortedKeys) {
    data += key + params[key];
  }
  const expected = crypto.createHmac('sha1', authToken).update(data).digest('base64');
  const a = Buffer.from(expected);
  const b = Buffer.from(headerSignature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function sendTwilioSmsReceipt(to: string, record: ComplianceRecord): Promise<boolean> {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_PHONE_NUMBER;
  if (!sid || !token || !from || !to || to.startsWith('+000')) return false;

  const body = [
    `CabLine Compliance Log ${record.id} [${record.status}]`,
    `Paddock: ${record.paddockName} (${record.hectares} ha)`,
    `Product: ${record.primaryChemical} @ ${record.rateLPerHa} L/ha (${record.totalPrimaryL} L total, ${record.tankLoads} tank loads)`,
    `Wind: ${record.windKmh} km/h${record.windFrom ? ` from ${record.windFrom}` : ''}`,
    record.alerts.length > 0 ? `Alerts: ${record.alerts.map((a) => a.title).join('; ')}` : 'Alerts: None',
  ].join('\n');

  try {
    const auth = Buffer.from(`${sid}:${token}`).toString('base64');
    const resp = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ To: to, From: from, Body: body }),
    });
    return resp.ok;
  } catch {
    return false;
  }
}

export function createCabLineServer() {
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: false }));

  const initialDraft = createEmptyDraft();
  const state: LiveSessionState = {
    active: false,
    callSid: null,
    callerPhone: null,
    startedAt: null,
    voiceState: 'IDLE',
    lastEngine: 'deterministic',
    draft: initialDraft,
    evaluation: evaluateSprayDraft(initialDraft),
    transcript: [],
    protocolEvents: [],
    records: [
      {
        id: 'CL-2026-0841',
        timestamp: new Date(Date.now() - 1000 * 60 * 48).toISOString(),
        callSid: 'CA_SEED_0841',
        callerPhone: '+64 21 555 0142',
        paddockName: 'Hill Block',
        paddockId: 'hill-block',
        crop: 'Barley Stubble',
        hectares: 64,
        primaryChemical: 'Glyphosate 540',
        secondaryChemical: null,
        rateLPerHa: 2.0,
        totalPrimaryL: 128,
        totalWaterL: 7680,
        tankLoads: 3,
        windKmh: 9,
        windFrom: 'NE',
        tempC: 17,
        status: 'CLEARED',
        alerts: [],
        smsSent: true,
      },
    ],
    twilioConfigured: Boolean(
      process.env.TWILIO_ACCOUNT_SID &&
        process.env.TWILIO_AUTH_TOKEN &&
        process.env.TWILIO_PHONE_NUMBER
    ),
    twilioNumber: process.env.TWILIO_PHONE_NUMBER || null,
  };

  const dashboardClients = new Set<WebSocket>();

  function pushProtocolEvent(
    direction: ProtocolEvent['direction'],
    eventType: string,
    summary: string,
    payload: Record<string, unknown>
  ) {
    state.protocolEvents = [
      {
        id: crypto.randomBytes(4).toString('hex'),
        timestamp: new Date().toISOString(),
        direction,
        eventType,
        summary,
        payload,
      },
      ...state.protocolEvents,
    ].slice(0, 35);
  }

  function broadcastState() {
    const packet = JSON.stringify({ type: 'state', data: state });
    for (const client of dashboardClients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(packet);
      }
    }
  }

  // Health & Reference API
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'cabline-voice-ai',
      twilioConfigured: state.twilioConfigured,
      llmProvider: process.env.GEMINI_API_KEY
        ? 'gemini'
        : process.env.OPENAI_API_KEY
          ? 'openai'
          : 'deterministic',
    });
  });

  app.get('/api/state', (_req, res) => {
    res.json({
      state,
      paddocks: PADDOCKS,
      chemicals: CHEMICALS,
    });
  });

  app.post('/api/reset', (_req, res) => {
    const empty = createEmptyDraft();
    state.active = false;
    state.callSid = null;
    state.callerPhone = null;
    state.startedAt = null;
    state.voiceState = 'IDLE';
    state.draft = empty;
    state.evaluation = evaluateSprayDraft(empty);
    state.transcript = [];
    pushProtocolEvent('SYSTEM', 'reset', 'Cleared active spray draft and call session', {});
    broadcastState();
    res.json({ ok: true });
  });

  // Official Twilio Voice TwiML webhook returning <Connect><ConversationRelay/></Connect>
  app.all('/twiml', (req, res) => {
    const host = process.env.PUBLIC_HOST || req.get('host') || 'localhost:3000';
    const proto =
      req.get('x-forwarded-proto') === 'https' || Boolean(process.env.PUBLIC_HOST)
        ? 'wss'
        : 'ws';

    if (
      process.env.TWILIO_VALIDATE_SIGNATURE === 'true' &&
      process.env.TWILIO_AUTH_TOKEN &&
      req.method === 'POST'
    ) {
      const sig = req.get('x-twilio-signature') || '';
      const fullUrl = `https://${host}${req.originalUrl}`;
      const ok = verifyTwilioSignature(
        process.env.TWILIO_AUTH_TOKEN,
        fullUrl,
        (req.body as Record<string, string>) || {},
        sig
      );
      if (!ok) {
        res.status(403).type('text/plain').send('Invalid Twilio signature');
        return;
      }
    }

    const wsUrl = `${proto}://${host}/ws/twilio`;
    const xml = buildConversationRelayTwiml(wsUrl);
    pushProtocolEvent('OUTBOUND_TWILIO', 'twiml', `Issued ConversationRelay TwiML -> ${wsUrl}`, {
      wsUrl,
    });
    broadcastState();
    res.type('text/xml').send(xml);
  });

  // Trigger a real outbound Twilio Voice call so judges can test live on their own phone
  app.post('/api/call-me', async (req, res) => {
    const rawPhone = String(req.body?.phone || '').trim();
    if (!/^\+\d{8,15}$/.test(rawPhone)) {
      res.status(400).json({ error: 'Enter a valid E.164 phone number (e.g. +14155550199).' });
      return;
    }

    const sid = process.env.TWILIO_ACCOUNT_SID;
    const token = process.env.TWILIO_AUTH_TOKEN;
    const from = process.env.TWILIO_PHONE_NUMBER;
    const publicHost = process.env.PUBLIC_HOST;

    if (!sid || !token || !from || !publicHost) {
      res.status(503).json({
        error:
          'Twilio credentials (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER, PUBLIC_HOST) are not configured on this instance yet. Use the built-in ConversationRelay Live Simulator below.',
      });
      return;
    }

    try {
      const auth = Buffer.from(`${sid}:${token}`).toString('base64');
      const twimlUrl = `https://${publicHost}/twiml`;
      const resp = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Calls.json`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          To: rawPhone,
          From: from,
          Url: twimlUrl,
        }),
      });
      const json = (await resp.json()) as { sid?: string; message?: string };
      if (!resp.ok) {
        res.status(resp.status).json({ error: json.message || 'Twilio call creation failed.' });
        return;
      }
      pushProtocolEvent('OUTBOUND_TWILIO', 'calls.create', `Dialing ${rawPhone} via Twilio Voice`, {
        callSid: json.sid,
        to: rawPhone,
      });
      broadcastState();
      res.json({ ok: true, callSid: json.sid });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Outbound call failed' });
    }
  });

  // Serve built React frontend in production
  const distDir = path.resolve(__dirname, '../dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = http.createServer(app);
  const twilioWss = new WebSocketServer({ noServer: true });
  const dashboardWss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const urlPath = (request.url || '/').split('?')[0];
    if (urlPath === '/ws/twilio') {
      twilioWss.handleUpgrade(request, socket, head, (ws) => {
        twilioWss.emit('connection', ws, request);
      });
    } else if (urlPath === '/ws/dashboard') {
      dashboardWss.handleUpgrade(request, socket, head, (ws) => {
        dashboardWss.emit('connection', ws, request);
      });
    } else {
      socket.destroy();
    }
  });

  dashboardWss.on('connection', (ws) => {
    dashboardClients.add(ws);
    ws.send(JSON.stringify({ type: 'state', data: state }));
    ws.on('close', () => {
      dashboardClients.delete(ws);
    });
  });

  // Official Twilio ConversationRelay WebSocket handler
  twilioWss.on('connection', (ws) => {
    const history: TurnMessage[] = [];
    let sessionCallSid = `CA_LIVE_${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    let sessionFrom = '+00000000000';
    let promptBuffer = '';

    ws.on('message', async (raw) => {
      let msg: TwilioIncomingMsg;
      try {
        msg = JSON.parse(raw.toString()) as TwilioIncomingMsg;
      } catch {
        return;
      }

      if (msg.type === 'setup') {
        const setup = msg as TwilioSetupMsg;
        sessionCallSid = setup.callSid || sessionCallSid;
        sessionFrom = setup.from || sessionFrom;
        const fresh = createEmptyDraft();
        state.active = true;
        state.callSid = sessionCallSid;
        state.callerPhone = sessionFrom;
        state.startedAt = new Date().toISOString();
        state.voiceState = 'LISTENING';
        state.draft = fresh;
        state.evaluation = evaluateSprayDraft(fresh);
        state.transcript = [
          {
            role: 'assistant',
            content:
              'CabLine compliance radio ready. Give me your paddock, chemical, rate, and wind conditions whenever you are ready.',
            timestamp: new Date().toISOString(),
          },
        ];
        history.length = 0;
        history.push({ role: 'assistant', content: state.transcript[0].content });
        pushProtocolEvent('INBOUND_TWILIO', 'setup', `Call connected (${sessionFrom})`, {
          callSid: sessionCallSid,
          from: sessionFrom,
          direction: setup.direction || 'inbound',
        });
        broadcastState();
        return;
      }

      if (msg.type === 'interrupt') {
        const intr = msg as TwilioInterruptMsg;
        const spokenSoFar = (intr.utteranceUntilInterrupt || '').trim();
        state.voiceState = 'INTERRUPTED';

        // Per Twilio ConversationRelay spec: align conversation history to what the caller actually heard
        if (history.length > 0 && history[history.length - 1].role === 'assistant' && spokenSoFar) {
          history[history.length - 1].content = spokenSoFar;
        }
        if (
          state.transcript.length > 0 &&
          state.transcript[state.transcript.length - 1].role === 'assistant'
        ) {
          if (spokenSoFar) {
            state.transcript[state.transcript.length - 1].content = spokenSoFar;
          }
          state.transcript[state.transcript.length - 1].interrupted = true;
        }

        pushProtocolEvent(
          'INBOUND_TWILIO',
          'interrupt',
          `Caller barged in after ${intr.durationUntilInterruptMs ?? 0}ms`,
          {
            utteranceUntilInterrupt: spokenSoFar,
            durationUntilInterruptMs: intr.durationUntilInterruptMs ?? 0,
          }
        );
        broadcastState();
        return;
      }

      if (msg.type === 'dtmf') {
        const digit = (msg as TwilioDtmfMsg).digit || '';
        pushProtocolEvent('INBOUND_TWILIO', 'dtmf', `Keypad digit pressed: ${digit}`, { digit });
        if (digit === '1') {
          // Quick keypad confirm shortcut for loud tractor cabs
          msg = { type: 'prompt', voicePrompt: 'confirm and log it', last: true };
        } else {
          broadcastState();
          return;
        }
      }

      if (msg.type === 'prompt') {
        const prompt = msg as TwilioPromptMsg;
        const chunk = (prompt.voicePrompt || '').trim();
        if (chunk) {
          promptBuffer = promptBuffer ? `${promptBuffer} ${chunk}` : chunk;
        }
        // Wait for Twilio turnDetection last: true before answering
        if (prompt.last === false) return;

        const utterance = promptBuffer.trim();
        promptBuffer = '';
        if (!utterance) return;

        state.voiceState = 'CHECKING_SAFETY';
        state.transcript.push({
          role: 'user',
          content: utterance,
          timestamp: new Date().toISOString(),
        });
        history.push({ role: 'user', content: utterance });
        pushProtocolEvent('INBOUND_TWILIO', 'prompt', utterance, {
          voicePrompt: utterance,
          lang: prompt.lang || 'en-US',
          last: true,
        });
        broadcastState();

        const turn = await processCabTurn(utterance, state.draft, history);
        state.lastEngine = turn.engineUsed;

        if (turn.shouldAbort) {
          const cleared = createEmptyDraft();
          state.draft = cleared;
          state.evaluation = evaluateSprayDraft(cleared);
        } else {
          state.draft = turn.updatedDraft;
          state.evaluation = turn.evaluation;
        }

        if (turn.shouldCommitRecord && turn.evaluation.paddock && turn.evaluation.primaryChemical) {
          const recId = `CL-2026-${String(Math.floor(1000 + Math.random() * 9000))}`;
          const record: ComplianceRecord = {
            id: recId,
            timestamp: new Date().toISOString(),
            callSid: sessionCallSid,
            callerPhone: sessionFrom,
            paddockName: turn.evaluation.paddock.name,
            paddockId: turn.evaluation.paddock.id,
            crop: turn.evaluation.paddock.crop,
            hectares: turn.evaluation.calc?.hectares ?? turn.evaluation.paddock.hectares,
            primaryChemical: turn.evaluation.primaryChemical.name,
            secondaryChemical: turn.evaluation.secondaryChemical?.name ?? null,
            rateLPerHa: turn.updatedDraft.rateLPerHa ?? 0,
            totalPrimaryL: turn.evaluation.calc?.totalPrimaryL ?? 0,
            totalWaterL: turn.evaluation.calc?.totalWaterL ?? 0,
            tankLoads: turn.evaluation.calc?.tankLoads ?? 1,
            windKmh: turn.updatedDraft.windKmh ?? 0,
            windFrom: turn.updatedDraft.windFrom,
            tempC: turn.updatedDraft.tempC,
            status: turn.evaluation.status === 'INCOMPLETE' ? 'CAUTION' : turn.evaluation.status,
            alerts: turn.evaluation.alerts,
            smsSent: false,
          };
          record.smsSent = await sendTwilioSmsReceipt(sessionFrom, record);
          state.records = [record, ...state.records].slice(0, 20);
        }

        // Stream tokens back over ConversationRelay WebSocket using official { type: "text", token, last } protocol
        state.voiceState = 'SPEAKING';
        state.transcript.push({
          role: 'assistant',
          content: turn.spokenReply,
          timestamp: new Date().toISOString(),
        });
        history.push({ role: 'assistant', content: turn.spokenReply });

        const words = turn.spokenReply.split(' ');
        const chunkSize = 6;
        for (let i = 0; i < words.length; i += chunkSize) {
          const slice = words.slice(i, i + chunkSize).join(' ') + (i + chunkSize < words.length ? ' ' : '');
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'text', token: slice, last: false }));
          }
        }
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'text', token: '', last: true }));
        }

        pushProtocolEvent('OUTBOUND_TWILIO', 'text', turn.spokenReply, {
          type: 'text',
          token: turn.spokenReply,
          last: true,
          engine: turn.engineUsed,
          safetyStatus: turn.evaluation.status,
        });
        state.voiceState = 'LISTENING';
        broadcastState();
      }
    });

    ws.on('close', () => {
      if (state.callSid === sessionCallSid) {
        state.active = false;
        state.voiceState = 'IDLE';
        pushProtocolEvent('SYSTEM', 'close', `Call ended (${sessionCallSid})`, {
          callSid: sessionCallSid,
        });
        broadcastState();
      }
    });
  });

  return { app, server, state };
}

// Start HTTP + WebSocket server when run directly
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isMain) {
  const port = parseInt(process.env.PORT || '3000', 10);
  const { server } = createCabLineServer();
  server.listen(port, () => {
    console.log(`CabLine Voice AI running at http://localhost:${port}`);
    console.log(`Twilio TwiML webhook: POST http://localhost:${port}/twiml`);
    console.log(`Twilio ConversationRelay WS: ws://localhost:${port}/ws/twilio`);
  });
}
