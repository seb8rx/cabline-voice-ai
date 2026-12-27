import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  Mic,
  MicOff,
  PhoneCall,
  PhoneOff,
  Radio,
  RotateCcw,
  Send,
  ShieldAlert,
  Terminal,
  Volume2,
  VolumeX,
  Wind,
  X,
} from 'lucide-react';
import type { ComplianceRecord, Paddock } from '../../server/agronomy';
import { PADDOCKS as DEFAULT_PADDOCKS, createEmptyDraft, evaluateSprayDraft } from '../../server/agronomy';
import type { LiveSessionState } from '../../server/index';
import { PaddockMap } from './components/PaddockMap';

interface SpeechRecognitionEventLike {
  results: ArrayLike<ArrayLike<{ transcript: string }>>;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
}

declare global {
  interface Window {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  }
}

const DEMO_SCENARIOS = [
  {
    id: 'safe',
    label: '1. Safe Spray Log (North-4)',
    tone: 'ok' as const,
    turns: [
      'Hey CabLine, setting up to spray North-4 with Glyphosate at 1.8 liters per hectare',
      'Wind is 10 km/h from the south, temp 18 degrees, confirm and log it',
    ],
  },
  {
    id: 'drift',
    label: '2. Vineyard Drift Hold (24 km/h)',
    tone: 'hold' as const,
    turns: [
      'Starting River Flat with Dicamba at 0.5 liters per hectare, wind is 24 km/h from the west',
    ],
  },
  {
    id: 'mix',
    label: '3. Incompatible Tank Mix Alert',
    tone: 'hold' as const,
    turns: [
      'Loading Hill Block with Metsulfuron and Chlorpyrifos at 0.05 liters per hectare, wind 8 km/h north',
    ],
  },
  {
    id: 'bargein',
    label: '4. Live Barge-In Interrupt Test',
    tone: 'warn' as const,
    turns: [
      'Spraying East Pivot with Atrazine at 2.2 liters per hectare',
      '__INTERRUPT__',
      'Sorry, wind is 17 km/h from the east, go ahead and log it',
    ],
  },
];

function exportCertificateHtml(record: ComplianceRecord) {
  const alertsHtml =
    record.alerts.length === 0
      ? '<p style="color:#059669;font-weight:600;">All wind, buffer, temperature, label-rate, and tank-mix checks passed.</p>'
      : `<ul>${record.alerts
          .map(
            (a) =>
              `<li style="margin-bottom:6px;"><strong>[${a.severity.toUpperCase()}] ${a.title}:</strong> ${a.detail}</li>`
          )
          .join('')}</ul>`;

  const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>CabLine Compliance Certificate ${record.id}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color:#111827; max-width:760px; margin:32px auto; padding:24px; }
  .head { display:flex; justify-content:space-between; border-bottom:2px solid #111827; padding-bottom:12px; margin-bottom:20px; }
  .badge { display:inline-block; padding:4px 10px; border-radius:999px; font-weight:700; font-size:12px; background:${
    record.status === 'HOLD' ? '#FEE2E2;color:#B91C1C' : record.status === 'CAUTION' ? '#FEF3C7;color:#B45309' : '#D1FAE5;color:#047857'
  }; }
  table { width:100%; border-collapse:collapse; margin:16px 0; }
  td { padding:9px 12px; border:1px solid #E5E7EB; font-size:14px; }
  td:first-child { font-weight:600; background:#F9FAFB; width:210px; }
</style></head>
<body>
  <div class="head">
    <div><h1 style="margin:0;font-size:22px;">CabLine Spray Compliance Certificate</h1><div style="color:#6B7280;font-size:13px;">Voice-logged via Twilio ConversationRelay</div></div>
    <div style="text-align:right;"><div style="font-family:monospace;font-weight:700;">${record.id}</div><span class="badge">${record.status}</span></div>
  </div>
  <table>
    <tr><td>Timestamp (UTC)</td><td>${record.timestamp}</td></tr>
    <tr><td>Twilio Call SID</td><td>${record.callSid} (${record.callerPhone})</td></tr>
    <tr><td>Paddock &amp; Crop</td><td>${record.paddockName} (${record.hectares} ha) - ${record.crop}</td></tr>
    <tr><td>Chemical Product(s)</td><td>${record.primaryChemical}${record.secondaryChemical ? ` + ${record.secondaryChemical}` : ''}</td></tr>
    <tr><td>Application Rate &amp; Volume</td><td>${record.rateLPerHa} L/ha · Total Product: <strong>${record.totalPrimaryL} L</strong> · Water: ${record.totalWaterL.toLocaleString()} L (${record.tankLoads} tank loads)</td></tr>
    <tr><td>Weather Telemetry</td><td>Wind ${record.windKmh} km/h${record.windFrom ? ` from ${record.windFrom}` : ''}${record.tempC !== null ? ` · Temp ${record.tempC} C` : ''}</td></tr>
  </table>
  <h2 style="font-size:16px;margin-top:20px;">Safety &amp; Buffer Verification</h2>
  ${alertsHtml}
  <p style="margin-top:28px;font-size:12px;color:#6B7280;">Generated automatically by CabLine Voice AI (MIT Open Source).</p>
</body></html>`;

  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `cabline-certificate-${record.id}.html`;
  a.click();
  URL.revokeObjectURL(url);
}

export function App() {
  const [state, setState] = useState<LiveSessionState | null>(null);
  const [paddocks, setPaddocks] = useState<Paddock[]>([...DEFAULT_PADDOCKS]);
  const fallbackEval = useMemo(() => evaluateSprayDraft(createEmptyDraft()), []);
  const [wsConnected, setWsConnected] = useState(false);
  const [simConnected, setSimConnected] = useState(false);
  const [textInput, setTextInput] = useState('');
  const [speakOutLoud, setSpeakOutLoud] = useState(true);
  const [listeningMic, setListeningMic] = useState(false);
  const [showWireLog, setShowWireLog] = useState(true);
  const [showCallModal, setShowCallModal] = useState(false);
  const [judgePhone, setJudgePhone] = useState('');
  const [callStatusMsg, setCallStatusMsg] = useState<string | null>(null);
  const [callingOutbound, setCallingOutbound] = useState(false);

  const simWsRef = useRef<WebSocket | null>(null);
  const speakOutLoudRef = useRef(speakOutLoud);
  speakOutLoudRef.current = speakOutLoud;

  const speechRecRef = useRef<SpeechRecognitionLike | null>(null);

  // Initial fetch + real-time Dashboard WebSocket subscription
  useEffect(() => {
    fetch('/api/state')
      .then((r) => r.json())
      .then((data: { state: LiveSessionState; paddocks: Paddock[] }) => {
        setState(data.state);
        setPaddocks(data.paddocks);
      })
      .catch(() => {});

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws/dashboard`);
    ws.onopen = () => setWsConnected(true);
    ws.onclose = () => setWsConnected(false);
    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data) as { type: string; data?: LiveSessionState };
        if (msg.type === 'state' && msg.data) {
          setState(msg.data);
        }
      } catch {
        // ignore
      }
    };
    return () => ws.close();
  }, []);

  // Connect simulator socket straight into the REAL Twilio ConversationRelay endpoint (/ws/twilio)
  const ensureSimulatorCall = (): Promise<WebSocket> => {
    return new Promise((resolve, reject) => {
      if (simWsRef.current && simWsRef.current.readyState === WebSocket.OPEN) {
        resolve(simWsRef.current);
        return;
      }
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws/twilio`);
      let tokenBuffer = '';

      ws.onopen = () => {
        simWsRef.current = ws;
        setSimConnected(true);
        ws.send(
          JSON.stringify({
            type: 'setup',
            callSid: `CA_SIM_${Math.floor(1000 + Math.random() * 9000)}`,
            from: '+14155550199',
            to: state?.twilioNumber || '+1800CABLINE',
            direction: 'inbound',
          })
        );
        resolve(ws);
      };

      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data) as { type: string; token?: string; last?: boolean };
          if (msg.type === 'text') {
            tokenBuffer += msg.token || '';
            if (msg.last) {
              const spoken = tokenBuffer.trim();
              tokenBuffer = '';
              if (spoken && speakOutLoudRef.current && 'speechSynthesis' in window) {
                window.speechSynthesis.cancel();
                const u = new SpeechSynthesisUtterance(spoken);
                u.rate = 1.05;
                window.speechSynthesis.speak(u);
              }
            }
          }
        } catch {
          // ignore
        }
      };

      ws.onclose = () => {
        if (simWsRef.current === ws) simWsRef.current = null;
        setSimConnected(false);
      };

      ws.onerror = () => reject(new Error('Could not open ConversationRelay WebSocket'));
    });
  };

  const hangupSimulator = () => {
    if (simWsRef.current) {
      simWsRef.current.close();
      simWsRef.current = null;
    }
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSimConnected(false);
  };

  const sendPromptTurn = async (utterance: string) => {
    const clean = utterance.trim();
    if (!clean) return;
    const ws = await ensureSimulatorCall();
    ws.send(
      JSON.stringify({
        type: 'prompt',
        voicePrompt: clean,
        lang: 'en-US',
        last: true,
      })
    );
  };

  const triggerInterrupt = async () => {
    const ws = await ensureSimulatorCall();
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    const lastAssistant = [...(state?.transcript || [])]
      .reverse()
      .find((t) => t.role === 'assistant');
    const partial = lastAssistant
      ? lastAssistant.content.split(' ').slice(0, 6).join(' ') + '...'
      : 'Got East Pivot...';
    ws.send(
      JSON.stringify({
        type: 'interrupt',
        utteranceUntilInterrupt: partial,
        durationUntilInterruptMs: 480,
      })
    );
  };

  const runDemoScenario = async (scenario: (typeof DEMO_SCENARIOS)[number]) => {
    await fetch('/api/reset', { method: 'POST' });
    hangupSimulator();
    await new Promise((r) => setTimeout(r, 120));
    const ws = await ensureSimulatorCall();
    await new Promise((r) => setTimeout(r, 150));

    for (const step of scenario.turns) {
      if (step === '__INTERRUPT__') {
        ws.send(
          JSON.stringify({
            type: 'interrupt',
            utteranceUntilInterrupt: 'Got East Pivot, Atrazine 500, 2.2 L/ha...',
            durationUntilInterruptMs: 510,
          })
        );
      } else {
        ws.send(
          JSON.stringify({
            type: 'prompt',
            voicePrompt: step,
            lang: 'en-US',
            last: true,
          })
        );
      }
      await new Promise((r) => setTimeout(r, 950));
    }
  };

  const toggleMicrophone = () => {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      setCallStatusMsg('Browser speech recognition is unavailable here. Type below or click a scenario.');
      return;
    }
    if (listeningMic && speechRecRef.current) {
      speechRecRef.current.stop();
      setListeningMic(false);
      return;
    }
    const rec = new SpeechRec();
    rec.lang = 'en-US';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (evt) => {
      const spoken = evt.results?.[0]?.[0]?.transcript || '';
      if (spoken) {
        void sendPromptTurn(spoken);
      }
    };
    rec.onend = () => setListeningMic(false);
    rec.onerror = () => setListeningMic(false);
    speechRecRef.current = rec;
    setListeningMic(true);
    rec.start();
  };

  const triggerOutboundCall = async (e: React.FormEvent) => {
    e.preventDefault();
    setCallingOutbound(true);
    setCallStatusMsg(null);
    try {
      const resp = await fetch('/api/call-me', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: judgePhone }),
      });
      const json = (await resp.json()) as { ok?: boolean; callSid?: string; error?: string };
      if (!resp.ok) {
        setCallStatusMsg(json.error || 'Could not place outbound call.');
      } else {
        setCallStatusMsg(`Dialing ${judgePhone} now (Call SID: ${json.callSid}). Pick up your phone!`);
      }
    } catch {
      setCallStatusMsg('Network error triggering Twilio call.');
    } finally {
      setCallingOutbound(false);
    }
  };

  const loggedPaddockIds = useMemo(() => {
    return new Set((state?.records || []).map((r) => r.paddockId));
  }, [state?.records]);

  const evalStatus = state?.evaluation.status || 'INCOMPLETE';

  return (
    <div className="min-h-screen w-full overflow-x-clip bg-[#060709] text-[#F2EFE9]">
      {/* Top Command Header */}
      <header className="sticky top-0 z-40 border-b border-[#F2EFE9]/10 bg-[#060709]/92 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#D4FF3F]/35 bg-[#0D1014]">
              <Radio className="h-4.5 w-4.5 text-[#D4FF3F]" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-display text-lg font-extrabold tracking-tight text-white">
                  CABLINE
                </span>
                <span className="rounded border border-[#38F2C8]/30 bg-[#38F2C8]/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#38F2C8]">
                  TWILIO CONVERSATIONRELAY
                </span>
              </div>
              <p className="font-mono text-[10.5px] text-[#8A91A0]">
                Hands-Free Agricultural Spray Compliance &amp; Safety Voice Agent
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#F2EFE9]/12 bg-[#0D1014] px-3 py-1.5 font-mono text-[11px] text-[#CBD5E1]">
              <span
                className={`h-2 w-2 rounded-full ${wsConnected ? 'bg-[#D4FF3F]' : 'bg-[#FB7185]'}`}
              />
              {state?.active
                ? `LIVE CALL · ${state.voiceState}`
                : state?.twilioConfigured
                  ? `TWILIO READY (${state.twilioNumber})`
                  : 'RELAY SIMULATOR READY'}
            </span>

            <button
              type="button"
              onClick={() => setShowCallModal(true)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[#D4FF3F] px-3.5 py-2 font-mono text-xs font-bold text-[#060709] transition-colors hover:bg-[#e4ff7a]"
            >
              <PhoneCall className="h-3.5 w-3.5" />
              <span>Call My Phone (Live Demo)</span>
            </button>

            <button
              type="button"
              onClick={() => {
                hangupSimulator();
                void fetch('/api/reset', { method: 'POST' });
              }}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[#F2EFE9]/14 bg-[#0D1014] px-3 py-2 font-mono text-xs text-[#A6ACB8] transition-colors hover:text-white"
              title="Reset session"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reset</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main 12-Column Cab Operations Grid */}
      <main className="mx-auto max-w-[1440px] px-4 pb-16 pt-6 sm:px-6">
        {/* Quick 1-Click Scenario Strip */}
        <section className="mb-6 rounded-2xl border border-[#F2EFE9]/10 bg-[#0D1014] p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-widest text-[#94A3B8]">
              <span>One-Click Live ConversationRelay Scenarios (Streams Over Real WS /ws/twilio)</span>
            </div>
            <button
              type="button"
              onClick={() => setSpeakOutLoud((s) => !s)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#F2EFE9]/12 bg-[#060709] px-2.5 py-1 font-mono text-[11px] text-[#CBD5E1] hover:border-[#D4FF3F]/50"
            >
              {speakOutLoud ? <Volume2 className="h-3.5 w-3.5 text-[#D4FF3F]" /> : <VolumeX className="h-3.5 w-3.5 text-[#64748B]" />}
              <span>{speakOutLoud ? 'Radio TTS On' : 'Radio TTS Muted'}</span>
            </button>
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {DEMO_SCENARIOS.map((sc) => (
              <button
                key={sc.id}
                type="button"
                onClick={() => void runDemoScenario(sc)}
                className={`cursor-pointer rounded-xl border px-3.5 py-2.5 text-left font-mono text-xs font-semibold transition-all ${
                  sc.tone === 'hold'
                    ? 'border-[#FB7185]/30 bg-[#FB7185]/8 text-[#FECDD3] hover:border-[#FB7185]'
                    : sc.tone === 'warn'
                      ? 'border-[#FBBF24]/30 bg-[#FBBF24]/8 text-[#FEF3C7] hover:border-[#FBBF24]'
                      : 'border-[#38F2C8]/30 bg-[#38F2C8]/8 text-[#CCFBF1] hover:border-[#38F2C8]'
                }`}
              >
                {sc.label}
              </button>
            ))}
          </div>
        </section>

        <div className="grid gap-6 lg:grid-cols-12">
          {/* LEFT 7 COLUMNS: Interactive Farm Paddock Map + Tank Mix + Safety Engine */}
          <div className="flex min-w-0 flex-col gap-6 lg:col-span-7">
            <PaddockMap
              paddocks={paddocks}
              evaluation={state?.evaluation ?? fallbackEval}
              windKmh={state?.draft.windKmh ?? null}
              windFrom={state?.draft.windFrom ?? null}
              loggedPaddockIds={loggedPaddockIds}
            />

            {/* Live Safety Evaluation & Tank-Mix Calculator */}
            <div className="grid gap-4 sm:grid-cols-2">
              {/* Safety Verification Card */}
              <div className="rounded-2xl border border-[#F2EFE9]/10 bg-[#0D1014] p-4">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                    Agronomic Safety Gate
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] font-bold ${
                      evalStatus === 'HOLD'
                        ? 'bg-[#FB7185]/20 text-[#FB7185]'
                        : evalStatus === 'CAUTION'
                          ? 'bg-[#FBBF24]/20 text-[#FBBF24]'
                          : evalStatus === 'CLEARED'
                            ? 'bg-[#38F2C8]/20 text-[#38F2C8]'
                            : 'bg-[#F2EFE9]/10 text-[#94A3B8]'
                    }`}
                  >
                    {evalStatus}
                  </span>
                </div>

                <div className="mt-3 space-y-2.5">
                  {state && state.evaluation.alerts.length > 0 ? (
                    state.evaluation.alerts.map((alert) => (
                      <div
                        key={alert.code + alert.title}
                        className={`rounded-xl border p-3 text-xs ${
                          alert.severity === 'hold'
                            ? 'border-[#FB7185]/45 bg-[#FB7185]/10 text-[#FFE4E6]'
                            : 'border-[#FBBF24]/45 bg-[#FBBF24]/10 text-[#FEF3C7]'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 font-mono font-bold">
                          {alert.severity === 'hold' ? (
                            <ShieldAlert className="h-4 w-4 shrink-0 text-[#FB7185]" />
                          ) : (
                            <AlertTriangle className="h-4 w-4 shrink-0 text-[#FBBF24]" />
                          )}
                          <span>{alert.title}</span>
                        </div>
                        <p className="mt-1 leading-relaxed opacity-90">{alert.detail}</p>
                      </div>
                    ))
                  ) : evalStatus === 'CLEARED' ? (
                    <div className="flex items-start gap-2 rounded-xl border border-[#38F2C8]/30 bg-[#38F2C8]/8 p-3 text-xs text-[#CCFBF1]">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#38F2C8]" />
                      <div>
                        <div className="font-mono font-bold">All Safety Checks Passed</div>
                        <p className="mt-0.5 opacity-90">
                          Wind speed, sensitive buffer direction, label cap, and mix compatibility verified.
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-xl border border-[#F2EFE9]/8 bg-[#060709] p-3 font-mono text-xs text-[#8A91A0]">
                      Waiting on voice fields:{' '}
                      <span className="text-[#F2EFE9]">
                        {state?.evaluation.missingFields.join(', ') || 'paddock, chemical, rate, wind'}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Live Tank-Mix Calculator Card */}
              <div className="rounded-2xl border border-[#F2EFE9]/10 bg-[#0D1014] p-4">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                    Live Tank-Mix Math
                  </span>
                  <Wind className="h-4 w-4 text-[#D4FF3F]" />
                </div>

                {state?.evaluation.calc ? (
                  <div className="mt-3 grid grid-cols-2 gap-2.5 font-mono">
                    <div className="rounded-xl border border-[#F2EFE9]/8 bg-[#060709] p-3">
                      <div className="text-[10px] text-[#8A91A0]">TOTAL PRODUCT</div>
                      <div className="mt-1 text-lg font-bold text-[#D4FF3F]">
                        {state.evaluation.calc.totalPrimaryL} L
                      </div>
                      <div className="text-[10px] text-[#64748B]">
                        {state.evaluation.primaryChemical?.name}
                      </div>
                    </div>
                    <div className="rounded-xl border border-[#F2EFE9]/8 bg-[#060709] p-3">
                      <div className="text-[10px] text-[#8A91A0]">SPRAYER LOADS</div>
                      <div className="mt-1 text-lg font-bold text-[#38F2C8]">
                        {state.evaluation.calc.tankLoads} × 3,000L
                      </div>
                      <div className="text-[10px] text-[#64748B]">
                        {state.evaluation.calc.totalWaterL.toLocaleString()} L total water
                      </div>
                    </div>
                    <div className="col-span-2 flex items-center justify-between rounded-xl border border-[#F2EFE9]/8 bg-[#060709] px-3 py-2 text-[11px]">
                      <span className="text-[#8A91A0]">
                        {state.evaluation.paddock?.name} ({state.evaluation.calc.hectares} ha)
                      </span>
                      <span className="text-[#F2EFE9]">
                        {state.evaluation.calc.primaryRateLPerHa} L/ha @{' '}
                        {state.evaluation.calc.waterRateLPerHa} L/ha water
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="mt-3 rounded-xl border border-[#F2EFE9]/8 bg-[#060709] p-4 font-mono text-xs text-[#64748B]">
                    Speak paddock, chemical, and L/ha rate to compute exact total chemical volume and
                    3,000 L sprayer tank loads in real time.
                  </div>
                )}
              </div>
            </div>

            {/* Audit-Ready Compliance Log History */}
            <div className="rounded-2xl border border-[#F2EFE9]/10 bg-[#0D1014] p-4">
              <div className="mb-3 flex items-center justify-between">
                <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                  Compliance Audit Log ({state?.records.length ?? 0} Records)
                </span>
                <span className="font-mono text-[10.5px] text-[#64748B]">
                  Voice-Verified · Exportable Certificate
                </span>
              </div>

              <div className="space-y-2.5">
                {(state?.records || []).map((rec) => (
                  <div
                    key={rec.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#F2EFE9]/8 bg-[#060709] px-3.5 py-3"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
                        <span className="font-bold text-white">{rec.paddockName}</span>
                        <span className="text-[#64748B]">{rec.id}</span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                            rec.status === 'HOLD'
                              ? 'bg-[#FB7185]/20 text-[#FB7185]'
                              : rec.status === 'CAUTION'
                                ? 'bg-[#FBBF24]/20 text-[#FBBF24]'
                                : 'bg-[#38F2C8]/15 text-[#38F2C8]'
                          }`}
                        >
                          {rec.status}
                        </span>
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-[#94A3B8]">
                        {rec.primaryChemical}
                        {rec.secondaryChemical ? ` + ${rec.secondaryChemical}` : ''} ·{' '}
                        {rec.rateLPerHa} L/ha ({rec.totalPrimaryL} L total, {rec.tankLoads} loads) ·
                        Wind {rec.windKmh} km/h{rec.windFrom ? ` ${rec.windFrom}` : ''}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => exportCertificateHtml(rec)}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#F2EFE9]/14 bg-[#0D1014] px-3 py-1.5 font-mono text-[11px] font-medium text-[#D4FF3F] transition-colors hover:border-[#D4FF3F]/60"
                    >
                      <FileText className="h-3.5 w-3.5" />
                      <span>Certificate</span>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* RIGHT 5 COLUMNS: Live Radio Transcript + Mic/Text Simulator + ConversationRelay Wire Log */}
          <div className="flex min-w-0 flex-col gap-6 lg:col-span-5">
            {/* Live Voice Call Console */}
            <div className="flex flex-col overflow-hidden rounded-2xl border border-[#F2EFE9]/10 bg-[#0D1014]">
              <div className="flex items-center justify-between border-b border-[#F2EFE9]/8 px-4 py-3">
                <div className="flex items-center gap-2 font-mono text-xs">
                  <span
                    className={`relative flex h-2.5 w-2.5 ${
                      state?.active ? 'text-[#D4FF3F]' : 'text-[#64748B]'
                    }`}
                  >
                    {state?.active && (
                      <span className="pulse-ring absolute inline-flex h-full w-full rounded-full bg-[#D4FF3F]" />
                    )}
                    <span
                      className={`relative inline-flex h-2.5 w-2.5 rounded-full ${
                        state?.active ? 'bg-[#D4FF3F]' : 'bg-[#475569]'
                      }`}
                    />
                  </span>
                  <span className="font-semibold text-white">Live Cab Radio Transcript</span>
                </div>

                <div className="flex items-center gap-2">
                  {simConnected ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void triggerInterrupt()}
                        className="cursor-pointer rounded-lg border border-[#FBBF24]/40 bg-[#FBBF24]/10 px-2.5 py-1 font-mono text-[10.5px] font-semibold text-[#FBBF24] hover:bg-[#FBBF24]/20"
                      >
                        Barge-In
                      </button>
                      <button
                        type="button"
                        onClick={hangupSimulator}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[#FB7185]/20 px-2.5 py-1 font-mono text-[10.5px] font-semibold text-[#FB7185] hover:bg-[#FB7185]/30"
                      >
                        <PhoneOff className="h-3 w-3" />
                        <span>Hang Up</span>
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void ensureSimulatorCall()}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[#38F2C8]/40 bg-[#38F2C8]/12 px-2.5 py-1 font-mono text-[10.5px] font-semibold text-[#38F2C8] hover:bg-[#38F2C8]/20"
                    >
                      <PhoneCall className="h-3 w-3" />
                      <span>Start Simulated Call</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Transcript Messages */}
              <div className="max-h-[340px] min-h-[250px] space-y-3 overflow-y-auto bg-[#07090D] p-4">
                {state && state.transcript.length > 0 ? (
                  state.transcript.map((turn, idx) => (
                    <div
                      key={idx}
                      className={`flex flex-col ${turn.role === 'user' ? 'items-end' : 'items-start'}`}
                    >
                      <span className="mb-1 font-mono text-[10px] uppercase tracking-wider text-[#64748B]">
                        {turn.role === 'user' ? 'Tractor Cab Operator' : 'CabLine Voice AI'}
                        {turn.interrupted ? ' · INTERRUPTED' : ''}
                      </span>
                      <div
                        className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${
                          turn.role === 'user'
                            ? 'bg-[#D4FF3F] font-medium text-[#060709]'
                            : 'border border-[#F2EFE9]/10 bg-[#12161E] text-[#F2EFE9]'
                        }`}
                      >
                        {turn.content}
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="flex h-[210px] flex-col items-center justify-center text-center font-mono text-xs text-[#64748B]">
                    <Radio className="mb-2 h-6 w-6 text-[#334155]" />
                    <p>Click any scenario above, press the Mic button, or dial the Twilio number.</p>
                    <p className="mt-1 text-[11px] text-[#475569]">
                      Live transcripts and safety checks stream in real time.
                    </p>
                  </div>
                )}
              </div>

              {/* Mic + Text Prompt Input */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const v = textInput;
                  setTextInput('');
                  void sendPromptTurn(v);
                }}
                className="flex items-center gap-2 border-t border-[#F2EFE9]/8 bg-[#0D1014] p-3"
              >
                <button
                  type="button"
                  onClick={toggleMicrophone}
                  className={`flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl border transition-colors ${
                    listeningMic
                      ? 'border-[#FB7185] bg-[#FB7185]/20 text-[#FB7185]'
                      : 'border-[#F2EFE9]/15 bg-[#060709] text-[#D4FF3F] hover:border-[#D4FF3F]/60'
                  }`}
                  title="Speak via browser microphone"
                >
                  {listeningMic ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                </button>
                <input
                  type="text"
                  value={textInput}
                  onChange={(e) => setTextInput(e.target.value)}
                  placeholder='Speak or type (e.g. "North-4, Roundup 1.8 L/ha, wind 11 S")'
                  className="h-10 min-w-0 flex-1 rounded-xl border border-[#F2EFE9]/12 bg-[#060709] px-3 text-sm text-white placeholder-[#64748B] focus:border-[#D4FF3F] focus:outline-none"
                />
                <button
                  type="submit"
                  className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-[#D4FF3F] px-3.5 font-mono text-xs font-bold text-[#060709] hover:bg-[#e4ff7a]"
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>Send</span>
                </button>
              </form>
            </div>

            {/* Live Twilio ConversationRelay JSON Wire Inspector */}
            <div className="overflow-hidden rounded-2xl border border-[#F2EFE9]/10 bg-[#0D1014]">
              <button
                type="button"
                onClick={() => setShowWireLog((v) => !v)}
                className="flex w-full cursor-pointer items-center justify-between border-b border-[#F2EFE9]/8 px-4 py-3 font-mono text-xs"
              >
                <span className="inline-flex items-center gap-2 font-semibold text-white">
                  <Terminal className="h-3.5 w-3.5 text-[#38F2C8]" />
                  Twilio ConversationRelay JSON Wire Stream
                </span>
                <span className="text-[11px] text-[#64748B]">
                  {state?.protocolEvents.length ?? 0} frames · {showWireLog ? 'Hide' : 'Show'}
                </span>
              </button>

              {showWireLog && (
                <div className="max-h-[260px] space-y-2 overflow-y-auto bg-[#06080B] p-3 font-mono text-[11px]">
                  {state && state.protocolEvents.length > 0 ? (
                    state.protocolEvents.map((ev) => (
                      <div
                        key={ev.id}
                        className="rounded-lg border border-[#F2EFE9]/8 bg-[#0B0E14] px-3 py-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`font-bold ${
                              ev.direction === 'INBOUND_TWILIO'
                                ? 'text-[#38F2C8]'
                                : ev.direction === 'OUTBOUND_TWILIO'
                                  ? 'text-[#D4FF3F]'
                                  : 'text-[#94A3B8]'
                            }`}
                          >
                            {ev.direction === 'INBOUND_TWILIO'
                              ? 'IN ← '
                              : ev.direction === 'OUTBOUND_TWILIO'
                                ? 'OUT → '
                                : 'SYS · '}
                            {ev.eventType}
                          </span>
                          <span className="text-[10px] text-[#64748B]">
                            {new Date(ev.timestamp).toLocaleTimeString()}
                          </span>
                        </div>
                        <div className="mt-1 truncate text-[#CBD5E1]">{ev.summary}</div>
                      </div>
                    ))
                  ) : (
                    <div className="py-6 text-center text-[#64748B]">
                      No WebSocket frames yet. Trigger a scenario or real Twilio call to inspect live
                      setup, prompt, interrupt, and token frames.
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </main>

      {/* Judge Outbound Call Modal */}
      {showCallModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-[#F2EFE9]/15 bg-[#0D1014] p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-extrabold text-white">
                Test CabLine on Your Phone
              </h2>
              <button
                type="button"
                onClick={() => setShowCallModal(false)}
                className="cursor-pointer rounded-lg p-1 text-[#94A3B8] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-2 text-sm text-[#94A3B8]">
              Enter your mobile number in E.164 format and Twilio Voice will call you immediately,
              connecting straight into this live ConversationRelay dashboard.
            </p>
            <form onSubmit={triggerOutboundCall} className="mt-4 space-y-3">
              <input
                type="tel"
                required
                value={judgePhone}
                onChange={(e) => setJudgePhone(e.target.value)}
                placeholder="+14155550199"
                className="h-11 w-full rounded-xl border border-[#F2EFE9]/15 bg-[#060709] px-3.5 font-mono text-sm text-white placeholder-[#64748B] focus:border-[#D4FF3F] focus:outline-none"
              />
              <button
                type="submit"
                disabled={callingOutbound}
                className="w-full cursor-pointer rounded-xl bg-[#D4FF3F] py-2.5 font-mono text-xs font-bold text-[#060709] transition-colors hover:bg-[#e4ff7a] disabled:opacity-50"
              >
                {callingOutbound ? 'Placing Twilio Call...' : 'Call Me Now via Twilio'}
              </button>
            </form>
            {callStatusMsg && (
              <div className="mt-3 rounded-xl border border-[#F2EFE9]/10 bg-[#060709] p-3 font-mono text-xs text-[#CBD5E1]">
                {callStatusMsg}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
