import {
  CHEMICALS,
  CompassDir,
  PADDOCKS,
  SafetyEvaluation,
  SprayDraft,
  evaluateSprayDraft,
} from './agronomy.js';

export interface TurnMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface CabTurnResult {
  updatedDraft: SprayDraft;
  evaluation: SafetyEvaluation;
  spokenReply: string;
  shouldCommitRecord: boolean;
  shouldAbort: boolean;
  engineUsed: 'gemini' | 'openai' | 'deterministic';
}

const COMPASS_PATTERNS: [RegExp, CompassDir][] = [
  [/\b(north[\s-]?west|nw)\b/i, 'NW'],
  [/\b(north[\s-]?east|ne)\b/i, 'NE'],
  [/\b(south[\s-]?west|sw)\b/i, 'SW'],
  [/\b(south[\s-]?east|se)\b/i, 'SE'],
  [/\b(northerly|from the north|wind north|\bnorth\b|\bn\b(?=\s+(?:at|wind|\d)))\b/i, 'N'],
  [/\b(southerly|from the south|wind south|\bsouth\b|\bs\b(?=\s+(?:at|wind|\d)))\b/i, 'S'],
  [/\b(easterly|from the east|wind east|\beast\b|\be\b(?=\s+(?:at|wind|\d)))\b/i, 'E'],
  [/\b(westerly|from the west|wind west|\bwest\b|\bw\b(?=\s+(?:at|wind|\d)))\b/i, 'W'],
];

export function extractFieldsDeterministically(utterance: string, current: SprayDraft): {
  patch: Partial<SprayDraft>;
  confirmed: boolean;
  aborted: boolean;
} {
  const text = utterance.toLowerCase();
  const patch: Partial<SprayDraft> = {};

  // Match paddock
  for (const paddock of PADDOCKS) {
    if (paddock.aliases.some((a) => text.includes(a))) {
      patch.paddockId = paddock.id;
      if (current.hectares === null) {
        patch.hectares = paddock.hectares;
      }
      break;
    }
  }

  // Explicit hectares override (e.g. "42 hectares", "38 ha")
  const haMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:hectares?|ha\b)/i);
  if (haMatch) {
    patch.hectares = parseFloat(haMatch[1]);
  }

  // Match chemicals (up to 2 for tank mix detection)
  const foundChems: string[] = [];
  for (const chem of CHEMICALS) {
    if (chem.aliases.some((a) => text.includes(a))) {
      foundChems.push(chem.id);
    }
  }
  if (foundChems.length >= 1) {
    if (!current.primaryChemicalId || foundChems.length >= 2) {
      patch.primaryChemicalId = foundChems[0];
      const chemObj = CHEMICALS.find((c) => c.id === foundChems[0]);
      if (chemObj) patch.waterRateLPerHa = chemObj.defaultWaterLPerHa;
    } else if (foundChems[0] !== current.primaryChemicalId) {
      // Adding a second product to an existing mix
      if (/\b(mix|tank|plus|with|add|and)\b/i.test(text)) {
        patch.secondaryChemicalId = foundChems[0];
      } else {
        patch.primaryChemicalId = foundChems[0];
      }
    }
  }
  if (foundChems.length >= 2) {
    patch.secondaryChemicalId = foundChems[1];
  }

  // Match chemical application rate (e.g. "1.8 liters per hectare", "2.2 l/ha", "0.5 l per ha", "rate 1.5")
  const rateMatches = [
    ...text.matchAll(
      /(\d+(?:\.\d+)?)\s*(?:lit(?:er|re)s?\s*(?:per|a|\/)\s*(?:hectare|ha)|l\/ha|kg\/ha)/gi
    ),
  ];
  if (rateMatches.length >= 1) {
    patch.rateLPerHa = parseFloat(rateMatches[0][1]);
  } else {
    const fallbackRate = text.match(/(?:at|rate(?:\s+of)?)\s*(\d+(?:\.\d+)?)\s*(?:lit(?:er|re)s?|l\b)/i);
    if (fallbackRate) {
      patch.rateLPerHa = parseFloat(fallbackRate[1]);
    }
  }
  if (rateMatches.length >= 2) {
    patch.secondaryRateLPerHa = parseFloat(rateMatches[1][1]);
  }

  // Water rate (e.g. "150 liters water", "water at 200")
  const waterMatch = text.match(/(\d{2,3})\s*(?:lit(?:er|re)s?|l)\s*(?:of\s+)?water/i);
  if (waterMatch) {
    patch.waterRateLPerHa = parseInt(waterMatch[1], 10);
  }

  // Wind speed (km/h, kph, knots -> convert knots * 1.852)
  const windKmhMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:km\/h|kmh|kph|kilomet(?:er|re)s?(?:\s*per\s*hour)?)/i);
  const windKnotsMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:knots?|kts?)/i);
  const windPlainMatch = text.match(/wind(?:\s+is|\s+at|\s+speed)?(?:\s+(?:from\s+the\s+)?(?:north[\s-]?west|north[\s-]?east|south[\s-]?west|south[\s-]?east|north|south|east|west|nw|ne|sw|se|n|s|e|w))?\s*(?:at\s+|around\s+|about\s+)?(\d+(?:\.\d+)?)/i);

  if (windKmhMatch) {
    patch.windKmh = Math.round(parseFloat(windKmhMatch[1]));
  } else if (windKnotsMatch) {
    patch.windKmh = Math.round(parseFloat(windKnotsMatch[1]) * 1.852);
  } else if (windPlainMatch) {
    patch.windKmh = Math.round(parseFloat(windPlainMatch[1]));
  }

  // Wind direction (only match compass if wind context or directional suffix present so paddock names like "North-4" don't collide!)
  const scrubbedForCompass = text
    .replace(/\bnorth[\s-]?4\b/g, '')
    .replace(/\beast\s+pivot\b/g, '')
    .replace(/\bsouth\s+terrace\b/g, '');
  if (/\b(wind|blowing|breeze|from|westerly|easterly|northerly|southerly|nw|ne|sw|se)\b/i.test(scrubbedForCompass)) {
    for (const [re, dir] of COMPASS_PATTERNS) {
      if (re.test(scrubbedForCompass)) {
        patch.windFrom = dir;
        break;
      }
    }
  }

  // Temperature (e.g. "31 degrees", "24 c", "temp 29")
  const tempMatch = text.match(/(?:(\d{1,2})\s*(?:degrees?|°\s*c|\bc\b)|temp(?:erature)?\s*(?:is|at)?\s*(\d{1,2}))/i);
  if (tempMatch) {
    patch.tempC = parseInt(tempMatch[1] || tempMatch[2], 10);
  }

  const confirmed = /\b(confirm|log it|lock it|save it|record it|yes|go ahead|looks good|submit)\b/i.test(text);
  const aborted = /\b(abort|cancel|stop spraying|hold off|never mind|scratch that)\b/i.test(text);

  return { patch, confirmed, aborted };
}

function composeDeterministicReply(
  evaluation: SafetyEvaluation,
  confirmed: boolean,
  aborted: boolean
): { reply: string; commit: boolean } {
  if (aborted) {
    return {
      reply: 'Copy that, spray job cancelled and cleared from the board. Call back whenever conditions settle.',
      commit: false,
    };
  }

  // Hard Safety Hold ALWAYS takes priority immediately over the radio!
  const holdAlerts = evaluation.alerts.filter((a) => a.severity === 'hold');
  if (holdAlerts.length > 0) {
    const top = holdAlerts[0];
    const extra = holdAlerts.length > 1 ? ` Plus ${holdAlerts.length - 1} other safety hold on screen.` : '';
    return {
      reply: `Hold spraying right there. ${top.title}. ${top.detail}${extra} I have flagged a compliance hold on the live map. Do you want to abort this pass or log the hold?`,
      commit: confirmed,
    };
  }

  // Missing required fields -> ask ONE crisp cab-friendly question
  if (evaluation.missingFields.length > 0) {
    const gotParts: string[] = [];
    if (evaluation.paddock) gotParts.push(`${evaluation.paddock.name} (${evaluation.paddock.hectares} ha)`);
    if (evaluation.primaryChemical) {
      const chemStr = evaluation.secondaryChemical
        ? `${evaluation.primaryChemical.name} plus ${evaluation.secondaryChemical.name}`
        : evaluation.primaryChemical.name;
      gotParts.push(chemStr);
    }
    if (evaluation.calc) gotParts.push(`${evaluation.calc.primaryRateLPerHa} L/ha`);

    const prefix = gotParts.length > 0 ? `Got ${gotParts.join(', ')}. ` : 'Copy, CabLine ready. ';
    const need = evaluation.missingFields.join(' and ');
    return {
      reply: `${prefix}Before I clear your compliance log, give me your ${need}.`,
      commit: false,
    };
  }

  // Complete & Ready (CLEARED or CAUTION)
  const paddockName = evaluation.paddock?.name ?? 'the paddock';
  const chemName = evaluation.primaryChemical?.name ?? 'product';
  const calc = evaluation.calc;
  const warnAlerts = evaluation.alerts.filter((a) => a.severity === 'warn');

  const mathSummary = calc
    ? `Total mix is ${calc.totalPrimaryL} liters of ${chemName} across ${calc.hectares} hectares, taking ${calc.tankLoads} sprayer tank ${calc.tankLoads === 1 ? 'load' : 'loads'}.`
    : '';

  const warnText =
    warnAlerts.length > 0 ? ` Caution: ${warnAlerts[0].title}. ${warnAlerts[0].detail}` : '';

  if (confirmed) {
    return {
      reply: `Logged and locked on ${paddockName}. ${mathSummary}${warnText} Your audit certificate is live on the dashboard now. Safe run out there.`,
      commit: true,
    };
  }

  return {
    reply: `${paddockName} checks out ${evaluation.status === 'CAUTION' ? 'with caution' : 'clear'}. ${mathSummary}${warnText} Say confirm to lock the compliance record.`,
    commit: false,
  };
}

async function tryGeminiReply(
  utterance: string,
  evaluation: SafetyEvaluation,
  history: TurnMessage[]
): Promise<string | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;

  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  const systemPrompt = [
    'You are CabLine, a calm, concise agricultural spray compliance radio assistant talking over a live phone call to a tractor operator in the cab.',
    'Keep every reply under 45 words, natural spoken English, zero markdown, zero bullet lists, zero em-dashes.',
    'Strictly follow the deterministic safety evaluation provided. If status is HOLD, immediately tell the operator to hold spraying and explain why clearly.',
    'If fields are missing, confirm what you heard and ask for the missing fields in one short question.',
    'If CLEARED or CAUTION, read back the exact total product liters and tank loads and ask them to say confirm (or confirm logged if already confirmed).',
  ].join(' ');

  const contextPayload = JSON.stringify({
    status: evaluation.status,
    missingFields: evaluation.missingFields,
    alerts: evaluation.alerts,
    paddock: evaluation.paddock?.name ?? null,
    chemical: evaluation.primaryChemical?.name ?? null,
    secondaryChemical: evaluation.secondaryChemical?.name ?? null,
    calc: evaluation.calc,
  });

  try {
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [
            ...history.slice(-6).map((m) => ({
              role: m.role === 'assistant' ? 'model' : 'user',
              parts: [{ text: m.content }],
            })),
            {
              role: 'user',
              parts: [
                {
                  text: `Operator said: "${utterance}"\nDeterministic safety state: ${contextPayload}`,
                },
              ],
            },
          ],
          generationConfig: { temperature: 0.2, maxOutputTokens: 120 },
        }),
      }
    );
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    return text ? text.replace(/[—–]/g, ', ') : null;
  } catch {
    return null;
  }
}

async function tryOpenAIReply(
  utterance: string,
  evaluation: SafetyEvaluation,
  history: TurnMessage[]
): Promise<string | null> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return null;

  const model = process.env.OPENAI_MODEL || 'gpt-4o-mini';
  const systemPrompt =
    'You are CabLine, a concise hands-free tractor cab spray compliance voice agent on a live Twilio call. Reply in under 45 words of plain spoken English with zero markdown and zero em-dashes. Always honor the deterministic safety status and alerts.';

  const contextPayload = JSON.stringify({
    status: evaluation.status,
    missingFields: evaluation.missingFields,
    alerts: evaluation.alerts,
    paddock: evaluation.paddock?.name ?? null,
    chemical: evaluation.primaryChemical?.name ?? null,
    secondaryChemical: evaluation.secondaryChemical?.name ?? null,
    calc: evaluation.calc,
  });

  try {
    const resp = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: 120,
        messages: [
          { role: 'system', content: systemPrompt },
          ...history.slice(-6),
          {
            role: 'user',
            content: `Operator said: "${utterance}"\nDeterministic safety state: ${contextPayload}`,
          },
        ],
      }),
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = data.choices?.[0]?.message?.content?.trim();
    return text ? text.replace(/[—–]/g, ', ') : null;
  } catch {
    return null;
  }
}

export async function processCabTurn(
  utterance: string,
  currentDraft: SprayDraft,
  history: TurnMessage[]
): Promise<CabTurnResult> {
  const { patch, confirmed, aborted } = extractFieldsDeterministically(utterance, currentDraft);

  const updatedDraft: SprayDraft = {
    ...currentDraft,
    ...patch,
    operatorConfirmed: currentDraft.operatorConfirmed || confirmed,
    notes: [...currentDraft.notes, utterance],
  };

  const evaluation = evaluateSprayDraft(updatedDraft);
  const det = composeDeterministicReply(evaluation, confirmed, aborted);

  // Try live LLM polish when configured, falling back seamlessly to deterministic speech
  let spokenReply = det.reply;
  let engineUsed: CabTurnResult['engineUsed'] = 'deterministic';

  if (!aborted) {
    const geminiText = await tryGeminiReply(utterance, evaluation, history);
    if (geminiText) {
      spokenReply = geminiText;
      engineUsed = 'gemini';
    } else {
      const openaiText = await tryOpenAIReply(utterance, evaluation, history);
      if (openaiText) {
        spokenReply = openaiText;
        engineUsed = 'openai';
      }
    }
  }

  return {
    updatedDraft,
    evaluation,
    spokenReply,
    shouldCommitRecord: det.commit && evaluation.status !== 'INCOMPLETE',
    shouldAbort: aborted,
    engineUsed,
  };
}
