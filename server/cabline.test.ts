import { afterEach, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import WebSocket from 'ws';
import { createEmptyDraft, evaluateSprayDraft } from './agronomy.js';
import { createCabLineServer, verifyTwilioSignature } from './index.js';

describe('CabLine Agronomic Safety Engine', () => {
  it('clears a compliant spray pass and computes exact chemical volume and tank loads', () => {
    const draft = {
      ...createEmptyDraft(),
      paddockId: 'north-4',
      hectares: 42,
      primaryChemicalId: 'glyphosate',
      rateLPerHa: 1.8,
      waterRateLPerHa: 150,
      windKmh: 9,
      windFrom: 'S' as const,
      tempC: 18,
    };
    const res = evaluateSprayDraft(draft);
    expect(res.status).toBe('CLEARED');
    expect(res.alerts).toHaveLength(0);
    expect(res.calc?.totalPrimaryL).toBe(75.6);
    expect(res.calc?.totalWaterL).toBe(6300);
    expect(res.calc?.tankLoads).toBe(3); // ceil(6300 / 3000)
  });

  it('triggers HOLD when wind exceeds 20 km/h and flags downwind organic vineyard buffer', () => {
    const draft = {
      ...createEmptyDraft(),
      paddockId: 'river-flat',
      hectares: 38,
      primaryChemicalId: 'dicamba',
      rateLPerHa: 0.5,
      windKmh: 24,
      windFrom: 'W' as const, // blows East directly into Organic Vineyard Neighbor
      tempC: 22,
    };
    const res = evaluateSprayDraft(draft);
    expect(res.status).toBe('HOLD');
    expect(res.alerts.map((a) => a.code)).toContain('WIND_DRIFT_HOLD');
    expect(res.alerts.map((a) => a.code)).toContain('DOWNWIND_BUFFER_RISK');
  });

  it('triggers HOLD on incompatible sulfonylurea + organophosphate tank mix', () => {
    const draft = {
      ...createEmptyDraft(),
      paddockId: 'hill-block',
      hectares: 64,
      primaryChemicalId: 'metsulfuron',
      secondaryChemicalId: 'chlorpyrifos',
      rateLPerHa: 0.05,
      windKmh: 8,
      windFrom: 'N' as const,
    };
    const res = evaluateSprayDraft(draft);
    expect(res.status).toBe('HOLD');
    expect(res.alerts.some((a) => a.code === 'TANK_MIX_INCOMPATIBLE')).toBe(true);
  });

  it('triggers HOLD on volatile herbicide above 28 C', () => {
    const draft = {
      ...createEmptyDraft(),
      paddockId: 'east-pivot',
      hectares: 55,
      primaryChemicalId: '24d-ester',
      rateLPerHa: 1.0,
      windKmh: 10,
      windFrom: 'N' as const,
      tempC: 31,
    };
    const res = evaluateSprayDraft(draft);
    expect(res.status).toBe('HOLD');
    expect(res.alerts.some((a) => a.code === 'VOLATILITY_INVERSION')).toBe(true);
  });
});

describe('Twilio ConversationRelay Server & WebSocket Protocol', () => {
  let closeServer: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (closeServer) {
      await closeServer();
      closeServer = null;
    }
  });

  it('returns valid ConversationRelay TwiML XML on POST /twiml', async () => {
    const { server } = createCabLineServer();
    await new Promise<void>((resolve) => server.listen(0, resolve));
    closeServer = () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      });
    const { port } = server.address() as AddressInfo;

    const resp = await fetch(`http://127.0.0.1:${port}/twiml`, { method: 'POST' });
    const xml = await resp.text();
    expect(resp.status).toBe(200);
    expect(resp.headers.get('content-type')).toContain('text/xml');
    expect(xml).toContain('<ConversationRelay');
    expect(xml).toContain('/ws/twilio');
    expect(xml).toContain('interruptible="true"');
  });

  it('verifies Twilio HMAC-SHA1 signatures accurately', () => {
    const ok = verifyTwilioSignature(
      'test_secret_token',
      'https://example.com/twiml',
      { CallSid: 'CA123', From: '+15551234567' },
      'invalid-signature'
    );
    expect(ok).toBe(false);
  });

  it('streams ConversationRelay tokens, handles barge-in interrupt, and logs a confirmed spray pass', async () => {
    const { server, state } = createCabLineServer();
    await new Promise<void>((resolve) => server.listen(0, resolve));
    closeServer = () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      });
    const { port } = server.address() as AddressInfo;

    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/twilio`);
    await new Promise<void>((resolve) => ws.once('open', resolve));

    const receiveFullTurn = () =>
      new Promise<string>((resolve) => {
        let collected = '';
        const handler = (raw: WebSocket.RawData) => {
          const msg = JSON.parse(raw.toString()) as { type: string; token?: string; last?: boolean };
          if (msg.type === 'text') {
            collected += msg.token || '';
            if (msg.last) {
              ws.off('message', handler);
              resolve(collected.trim());
            }
          }
        };
        ws.on('message', handler);
      });

    // 1. Official Twilio setup event
    ws.send(
      JSON.stringify({
        type: 'setup',
        callSid: 'CA_TEST_999',
        from: '+14155550199',
        direction: 'inbound',
      })
    );

    // 2. Partial voice prompt (missing wind)
    const p1 = receiveFullTurn();
    ws.send(
      JSON.stringify({
        type: 'prompt',
        voicePrompt: 'Spraying North-4 with Glyphosate at 1.8 liters per hectare',
        lang: 'en-US',
        last: true,
      })
    );
    const reply1 = await p1;
    expect(reply1.toLowerCase()).toContain('wind');

    // 3. Simulate caller barge-in interrupt mid-sentence
    ws.send(
      JSON.stringify({
        type: 'interrupt',
        utteranceUntilInterrupt: 'Got North-4, Glyphosate 540.',
        durationUntilInterruptMs: 420,
      })
    );

    // 4. Operator supplies safe wind + confirms in follow-up turn
    const p2 = receiveFullTurn();
    ws.send(
      JSON.stringify({
        type: 'prompt',
        voicePrompt: 'Wind is 10 km/h from the south, confirm and log it',
        lang: 'en-US',
        last: true,
      })
    );
    const reply2 = await p2;
    expect(reply2).toContain('75.6 liters');
    expect(reply2.toLowerCase()).toContain('logged');
    expect(state.records[0].paddockName).toBe('North-4');
    expect(state.records[0].status).toBe('CLEARED');
    expect(state.records[0].totalPrimaryL).toBe(75.6);

    ws.close();
  });
});
