# CabLine Voice AI

Hands-free agricultural spray compliance and safety voice agent built on **Twilio ConversationRelay** for Track 1 (The Voice AI Agent) of the Twilio Voice AI Hackathon.

Built by Sebastian Luedtke ([vectraweb.com](https://vectraweb.com)).

## Why This Exists

Spray contractors and tractor operators work 12 to 14 hour days in noisy cabs wearing chemical gloves. Legally, every pass must be logged with paddock, active ingredient, application rate, total chemical volume, wind speed, wind direction, and buffer checks. Typing that into a mobile web form from a bouncing cab rarely happens until days later, after drift or tank-mix mistakes have already happened.

CabLine turns a normal phone call into a real-time compliance radio:
1. The operator dials the Twilio phone number (or clicks **Call My Phone** on the dashboard).
2. Twilio Voice answers with `<Connect><ConversationRelay>` and opens a low-latency WebSocket to `/ws/twilio`.
3. As the operator speaks naturally ("Spraying River Flat with Dicamba at 0.5 L/ha, wind 24 km/h from the west"), CabLine runs deterministic agronomic safety rules before replying:
   - **Wind drift limit:** flags caution above 15 km/h and issues an immediate HOLD above 20 km/h.
   - **Downwind sensitive buffer check:** computes wind travel vector against each paddock's neighboring waterway, organic vineyard, school road, or orchard.
   - **Volatility and inversion guard:** blocks volatile phenoxy herbicides above 28 C and warns on dead-calm inversion air under 3 km/h.
   - **Tank-mix compatibility guard:** blocks known crop-injury mixes (for example, Sulfonylurea + Organophosphate).
   - **Sprayer tank math:** computes total product liters, total water volume, and 3,000 L sprayer tank loads.
4. Mid-call, the live web dashboard updates the paddock map, animated wind drift cone, safety alerts, transcript, and ConversationRelay JSON wire frames over `/ws/dashboard`.
5. On confirmation, CabLine locks an audit-ready compliance certificate and optionally sends a Twilio SMS summary back to the caller.

## Architecture

- **Twilio TwiML Webhook (`POST /twiml`):** Serves `<Connect><ConversationRelay>` with Google Neural TTS, Deepgram Nova-2 transcription, barge-in (`interruptible="true"`), and optional `X-Twilio-Signature` HMAC validation.
- **ConversationRelay WebSocket (`WS /ws/twilio`):** Handles official `setup`, `prompt`, `interrupt` (truncating assistant history to `utteranceUntilInterrupt`), and `dtmf` events, streaming `{ type: "text", token, last }` chunks back to Twilio.
- **LLM + Deterministic Agronomic Core (`server/agronomy.ts`, `server/llm.ts`):** Supports Gemini (`GEMINI_API_KEY`) or OpenAI (`OPENAI_API_KEY`) for spoken phrasing while keeping all safety holds and chemical math 100% deterministic (zero hallucinations on safety limits).
- **Live Operations UI (`client/`):** React 19 + TypeScript + Tailwind CSS dashboard with an interactive SVG paddock/wind-drift map, live ConversationRelay JSON inspector, browser simulator, and printable compliance certificate export.

## Quick Start (Local)

```bash
npm install
npm run build
npm start
```

Open `http://localhost:3000`. Click any of the 4 one-click scenarios (or press the microphone button) to stream real `setup`, `prompt`, `interrupt`, and `text` frames through `/ws/twilio` immediately, with zero API keys required.

## Connect a Real Twilio Phone Number (3 Minutes)

1. Deploy this repo to any WebSocket-capable host (Railway, Fly.io, or Render using the included `Dockerfile`), or expose port `3000` with `ngrok http 3000`.
2. Copy `.env.example` to `.env` and fill in:
   - `PUBLIC_HOST` (your HTTPS domain without `https://`, e.g. `cabline.up.railway.app`)
   - `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`
   - Optional: `GEMINI_API_KEY` or `OPENAI_API_KEY`
3. In the Twilio Console -> **Phone Numbers** -> your number -> **Voice Configuration**:
   - Set **A call comes in** to **Webhook**: `https://<PUBLIC_HOST>/twiml` (`HTTP POST`).
4. Dial your Twilio number or click **Call My Phone (Live Demo)** in the top bar while keeping the dashboard open.

## Tests & Verification

```bash
npm run typecheck
npm test
npm run build
```

## License

MIT
