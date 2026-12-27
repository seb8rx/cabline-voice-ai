export type CompassDir = 'N' | 'NE' | 'E' | 'SE' | 'S' | 'SW' | 'W' | 'NW';

export interface Paddock {
  id: string;
  name: string;
  aliases: string[];
  hectares: number;
  crop: string;
  sensitiveBorder: string;
  /** Direction FROM the paddock TOWARD the sensitive border (wind blowing toward this direction creates drift risk) */
  sensitiveDirection: CompassDir;
  /** SVG polygon points in 0..640 x 0..380 map space */
  polygon: string;
  labelPos: { x: number; y: number };
}

export interface Chemical {
  id: string;
  name: string;
  aliases: string[];
  group: 'glyphosate' | 'phenoxy' | 'sulfonylurea' | 'triazine' | 'strobilurin' | 'organophosphate';
  maxRateLPerHa: number;
  defaultWaterLPerHa: number;
  highVolatility: boolean;
  reentryHours: number;
}

export interface SprayDraft {
  paddockId: string | null;
  hectares: number | null;
  primaryChemicalId: string | null;
  secondaryChemicalId: string | null;
  rateLPerHa: number | null;
  secondaryRateLPerHa: number | null;
  waterRateLPerHa: number;
  windKmh: number | null;
  windFrom: CompassDir | null;
  tempC: number | null;
  operatorConfirmed: boolean;
  notes: string[];
}

export interface SafetyAlert {
  code:
    | 'WIND_DRIFT_HOLD'
    | 'WIND_DRIFT_CAUTION'
    | 'DOWNWIND_BUFFER_RISK'
    | 'VOLATILITY_INVERSION'
    | 'TANK_MIX_INCOMPATIBLE'
    | 'OVER_LABEL_RATE';
  severity: 'warn' | 'hold';
  title: string;
  detail: string;
}

export interface TankMixCalc {
  hectares: number;
  primaryRateLPerHa: number;
  totalPrimaryL: number;
  secondaryRateLPerHa: number;
  totalSecondaryL: number;
  waterRateLPerHa: number;
  totalWaterL: number;
  tankCapacityL: number;
  tankLoads: number;
}

export interface SafetyEvaluation {
  status: 'INCOMPLETE' | 'CLEARED' | 'CAUTION' | 'HOLD';
  missingFields: string[];
  alerts: SafetyAlert[];
  calc: TankMixCalc | null;
  paddock: Paddock | null;
  primaryChemical: Chemical | null;
  secondaryChemical: Chemical | null;
  windBlowingToward: CompassDir | null;
}

export interface ComplianceRecord {
  id: string;
  timestamp: string;
  callSid: string;
  callerPhone: string;
  paddockName: string;
  paddockId: string;
  crop: string;
  hectares: number;
  primaryChemical: string;
  secondaryChemical: string | null;
  rateLPerHa: number;
  totalPrimaryL: number;
  totalWaterL: number;
  tankLoads: number;
  windKmh: number;
  windFrom: CompassDir | null;
  tempC: number | null;
  status: 'CLEARED' | 'CAUTION' | 'HOLD';
  alerts: SafetyAlert[];
  smsSent: boolean;
}

export const TANK_CAPACITY_L = 3000;

export const PADDOCKS: readonly Paddock[] = [
  {
    id: 'north-4',
    name: 'North-4',
    aliases: ['north 4', 'north-4', 'north four', 'paddock 4', 'block 4'],
    hectares: 42,
    crop: 'Winter Wheat',
    sensitiveBorder: 'Willow Creek Waterway (East Edge)',
    sensitiveDirection: 'E',
    polygon: '42,36 270,36 290,155 56,165',
    labelPos: { x: 164, y: 102 },
  },
  {
    id: 'river-flat',
    name: 'River Flat',
    aliases: ['river flat', 'riverflat', 'river block', 'flats'],
    hectares: 38,
    crop: 'Silage Maize',
    sensitiveBorder: 'Organic Vineyard Neighbor (East Fence)',
    sensitiveDirection: 'E',
    polygon: '312,38 564,44 548,162 318,158',
    labelPos: { x: 438, y: 102 },
  },
  {
    id: 'hill-block',
    name: 'Hill Block',
    aliases: ['hill block', 'hill', 'top block', 'ridge'],
    hectares: 64,
    crop: 'Barley Stubble',
    sensitiveBorder: 'School Boundary (South Road)',
    sensitiveDirection: 'S',
    polygon: '48,194 238,186 248,334 54,340',
    labelPos: { x: 148, y: 266 },
  },
  {
    id: 'east-pivot',
    name: 'East Pivot',
    aliases: ['east pivot', 'pivot', 'center pivot', 'irrigator'],
    hectares: 55,
    crop: 'Grain Maize',
    sensitiveBorder: 'Irrigation Bore & Wetland (North)',
    sensitiveDirection: 'N',
    polygon: '272,186 446,184 440,336 274,334',
    labelPos: { x: 358, y: 264 },
  },
  {
    id: 'south-terrace',
    name: 'South Terrace',
    aliases: ['south terrace', 'terrace', 'orchard block', 'south block'],
    hectares: 29,
    crop: 'Ryegrass Seed',
    sensitiveBorder: 'Apple Orchard (West Border)',
    sensitiveDirection: 'W',
    polygon: '470,186 600,188 592,338 466,336',
    labelPos: { x: 534, y: 264 },
  },
];

export const CHEMICALS: readonly Chemical[] = [
  {
    id: 'glyphosate',
    name: 'Glyphosate 540',
    aliases: ['glyphosate', 'roundup', 'gly', 'weedmaster'],
    group: 'glyphosate',
    maxRateLPerHa: 4.0,
    defaultWaterLPerHa: 120,
    highVolatility: false,
    reentryHours: 4,
  },
  {
    id: 'dicamba',
    name: 'Dicamba 500',
    aliases: ['dicamba', 'kamba', 'banvel'],
    group: 'phenoxy',
    maxRateLPerHa: 0.7,
    defaultWaterLPerHa: 150,
    highVolatility: true,
    reentryHours: 24,
  },
  {
    id: '24d-ester',
    name: '2,4-D Ester',
    aliases: ['2,4-d', '2 4 d', '24d', 'ester', 'two four d'],
    group: 'phenoxy',
    maxRateLPerHa: 1.5,
    defaultWaterLPerHa: 150,
    highVolatility: true,
    reentryHours: 24,
  },
  {
    id: 'metsulfuron',
    name: 'Metsulfuron 600',
    aliases: ['metsulfuron', 'escort', 'ally', 'sulfonylurea'],
    group: 'sulfonylurea',
    maxRateLPerHa: 0.1,
    defaultWaterLPerHa: 150,
    highVolatility: false,
    reentryHours: 12,
  },
  {
    id: 'atrazine',
    name: 'Atrazine 500',
    aliases: ['atrazine', 'gesaprim'],
    group: 'triazine',
    maxRateLPerHa: 3.0,
    defaultWaterLPerHa: 180,
    highVolatility: false,
    reentryHours: 24,
  },
  {
    id: 'azoxystrobin',
    name: 'Azoxystrobin 250',
    aliases: ['azoxystrobin', 'amistar', 'fungicide'],
    group: 'strobilurin',
    maxRateLPerHa: 1.0,
    defaultWaterLPerHa: 200,
    highVolatility: false,
    reentryHours: 12,
  },
  {
    id: 'chlorpyrifos',
    name: 'Chlorpyrifos 500',
    aliases: ['chlorpyrifos', 'lorsban', 'organophosphate'],
    group: 'organophosphate',
    maxRateLPerHa: 1.5,
    defaultWaterLPerHa: 200,
    highVolatility: false,
    reentryHours: 48,
  },
];

const OPPOSITE_DIR: Record<CompassDir, CompassDir> = {
  N: 'S',
  NE: 'SW',
  E: 'W',
  SE: 'NW',
  S: 'N',
  SW: 'NE',
  W: 'E',
  NW: 'SE',
};

const COMPASS_DEGREES: Record<CompassDir, number> = {
  N: 0,
  NE: 45,
  E: 90,
  SE: 135,
  S: 180,
  SW: 225,
  W: 270,
  NW: 315,
};

function angularDiffDeg(a: CompassDir, b: CompassDir): number {
  const diff = Math.abs(COMPASS_DEGREES[a] - COMPASS_DEGREES[b]);
  return Math.min(diff, 360 - diff);
}

export function createEmptyDraft(): SprayDraft {
  return {
    paddockId: null,
    hectares: null,
    primaryChemicalId: null,
    secondaryChemicalId: null,
    rateLPerHa: null,
    secondaryRateLPerHa: null,
    waterRateLPerHa: 150,
    windKmh: null,
    windFrom: null,
    tempC: null,
    operatorConfirmed: false,
    notes: [],
  };
}

export function evaluateSprayDraft(draft: SprayDraft): SafetyEvaluation {
  const paddock = draft.paddockId
    ? PADDOCKS.find((p) => p.id === draft.paddockId) ?? null
    : null;
  const primaryChemical = draft.primaryChemicalId
    ? CHEMICALS.find((c) => c.id === draft.primaryChemicalId) ?? null
    : null;
  const secondaryChemical = draft.secondaryChemicalId
    ? CHEMICALS.find((c) => c.id === draft.secondaryChemicalId) ?? null
    : null;

  const missingFields: string[] = [];
  if (!paddock) missingFields.push('paddock');
  if (!primaryChemical) missingFields.push('chemical');
  if (draft.rateLPerHa === null) missingFields.push('rate');
  if (draft.windKmh === null) missingFields.push('wind speed');

  const alerts: SafetyAlert[] = [];
  const windBlowingToward = draft.windFrom ? OPPOSITE_DIR[draft.windFrom] : null;

  // 1. Wind Drift Speed Guard
  if (draft.windKmh !== null) {
    if (draft.windKmh > 20) {
      alerts.push({
        code: 'WIND_DRIFT_HOLD',
        severity: 'hold',
        title: `Unsafe Wind Drift (${draft.windKmh} km/h)`,
        detail: `Exceeds 20 km/h legal drift limit. Hold spraying until wind drops below 15 km/h.`,
      });
    } else if (draft.windKmh > 15) {
      alerts.push({
        code: 'WIND_DRIFT_CAUTION',
        severity: 'warn',
        title: `Elevated Wind (${draft.windKmh} km/h)`,
        detail: `Switch to coarse air-induction nozzles and widen downwind buffer to 30m.`,
      });
    }
  }

  // 2. Downwind Sensitive Border Guard
  if (paddock && windBlowingToward && draft.windKmh !== null && draft.windKmh >= 8) {
    const diff = angularDiffDeg(windBlowingToward, paddock.sensitiveDirection);
    if (diff <= 45) {
      const isVolatile = Boolean(primaryChemical?.highVolatility || secondaryChemical?.highVolatility);
      alerts.push({
        code: 'DOWNWIND_BUFFER_RISK',
        severity: isVolatile || draft.windKmh > 15 ? 'hold' : 'warn',
        title: `Downwind Buffer Alert: ${paddock.sensitiveBorder}`,
        detail: `Wind from ${draft.windFrom} blows directly toward ${paddock.sensitiveBorder}. ${
          isVolatile
            ? 'Volatile phenoxy chemistry must NOT be sprayed upwind of sensitive borders.'
            : 'Leave a minimum 30m untreated buffer strip along that boundary.'
        }`,
      });
    }
  }

  // 3. Volatility & Temperature Inversion Guard
  if (primaryChemical?.highVolatility || secondaryChemical?.highVolatility) {
    if (draft.tempC !== null && draft.tempC > 28) {
      alerts.push({
        code: 'VOLATILITY_INVERSION',
        severity: 'hold',
        title: `High Volatility Risk (${draft.tempC} C)`,
        detail: `Volatile herbicide above 28 C risks vapor drift off-target. Reschedule to cool morning window.`,
      });
    } else if (draft.windKmh !== null && draft.windKmh < 3) {
      alerts.push({
        code: 'VOLATILITY_INVERSION',
        severity: 'warn',
        title: `Possible Temperature Inversion (${draft.windKmh} km/h)`,
        detail: `Dead-calm air under 3 km/h traps fine spray droplets in suspension. Verify delta-T before spraying.`,
      });
    }
  }

  // 4. Agronomic Tank-Mix Compatibility Guard
  if (primaryChemical && secondaryChemical) {
    const groups = new Set([primaryChemical.group, secondaryChemical.group]);
    if (groups.has('sulfonylurea') && groups.has('organophosphate')) {
      alerts.push({
        code: 'TANK_MIX_INCOMPATIBLE',
        severity: 'hold',
        title: `Incompatible Tank Mix (${primaryChemical.name} + ${secondaryChemical.name})`,
        detail: `Organophosphate insecticides block crop metabolism of sulfonylurea herbicides and cause severe crop injury. Separate applications by at least 7 days.`,
      });
    } else if (primaryChemical.id === 'dicamba' && secondaryChemical.id === '24d-ester') {
      alerts.push({
        code: 'TANK_MIX_INCOMPATIBLE',
        severity: 'warn',
        title: `Dual Volatile Phenoxy Mix`,
        detail: `Mixing Dicamba and 2,4-D Ester increases off-target vapor drift risk. Confirm drift-retardant adjuvant and coarse nozzles.`,
      });
    }
  }

  // 5. Over-Label Rate Guard
  if (primaryChemical && draft.rateLPerHa !== null && draft.rateLPerHa > primaryChemical.maxRateLPerHa) {
    alerts.push({
      code: 'OVER_LABEL_RATE',
      severity: 'hold',
      title: `Over Label Maximum (${draft.rateLPerHa} L/ha > ${primaryChemical.maxRateLPerHa} L/ha)`,
      detail: `${primaryChemical.name} label cap is ${primaryChemical.maxRateLPerHa} L/ha. Reduce rate before mixing.`,
    });
  }

  // 6. Tank-Mix Volume Calculation
  let calc: TankMixCalc | null = null;
  const effectiveHa = draft.hectares ?? paddock?.hectares ?? null;
  if (effectiveHa !== null && primaryChemical && draft.rateLPerHa !== null) {
    const waterRate = draft.waterRateLPerHa || primaryChemical.defaultWaterLPerHa;
    const totalPrimaryL = Number((effectiveHa * draft.rateLPerHa).toFixed(2));
    const secRate = draft.secondaryRateLPerHa ?? 0;
    const totalSecondaryL = Number((effectiveHa * secRate).toFixed(2));
    const totalWaterL = Math.round(effectiveHa * waterRate);
    const tankLoads = Math.max(1, Math.ceil(totalWaterL / TANK_CAPACITY_L));
    calc = {
      hectares: effectiveHa,
      primaryRateLPerHa: draft.rateLPerHa,
      totalPrimaryL,
      secondaryRateLPerHa: secRate,
      totalSecondaryL,
      waterRateLPerHa: waterRate,
      totalWaterL,
      tankCapacityL: TANK_CAPACITY_L,
      tankLoads,
    };
  }

  let status: SafetyEvaluation['status'] = 'CLEARED';
  if (alerts.some((a) => a.severity === 'hold')) {
    status = 'HOLD';
  } else if (missingFields.length > 0) {
    status = 'INCOMPLETE';
  } else if (alerts.some((a) => a.severity === 'warn')) {
    status = 'CAUTION';
  }

  return {
    status,
    missingFields,
    alerts,
    calc,
    paddock,
    primaryChemical,
    secondaryChemical,
    windBlowingToward,
  };
}
