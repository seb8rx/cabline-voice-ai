import React from 'react';
import type { CompassDir, Paddock, SafetyEvaluation } from '../../../server/agronomy';

interface PaddockMapProps {
  paddocks: Paddock[];
  evaluation: SafetyEvaluation;
  windKmh: number | null;
  windFrom: CompassDir | null;
  loggedPaddockIds: Set<string>;
}

const DIR_VECTOR: Record<CompassDir, { dx: number; dy: number }> = {
  N: { dx: 0, dy: -1 },
  NE: { dx: 0.707, dy: -0.707 },
  E: { dx: 1, dy: 0 },
  SE: { dx: 0.707, dy: 0.707 },
  S: { dx: 0, dy: 1 },
  SW: { dx: -0.707, dy: 0.707 },
  W: { dx: -1, dy: 0 },
  NW: { dx: -0.707, dy: -0.707 },
};

export const PaddockMap: React.FC<PaddockMapProps> = ({
  paddocks,
  evaluation,
  windKmh,
  windFrom,
  loggedPaddockIds,
}) => {
  const activeId = evaluation.paddock?.id ?? null;
  const blowingToward = evaluation.windBlowingToward;
  const hasHold = evaluation.status === 'HOLD';
  const hasCaution = evaluation.status === 'CAUTION';

  const getPaddockColors = (paddock: Paddock) => {
    const isActive = paddock.id === activeId;
    if (isActive) {
      if (hasHold) {
        return {
          fill: 'rgba(251, 113, 133, 0.22)',
          stroke: '#FB7185',
          badge: 'HOLD',
          badgeColor: '#FB7185',
        };
      }
      if (hasCaution) {
        return {
          fill: 'rgba(251, 191, 36, 0.2)',
          stroke: '#FBBF24',
          badge: 'CAUTION',
          badgeColor: '#FBBF24',
        };
      }
      if (evaluation.status === 'CLEARED') {
        return {
          fill: 'rgba(56, 242, 200, 0.18)',
          stroke: '#38F2C8',
          badge: 'CLEARED',
          badgeColor: '#38F2C8',
        };
      }
      return {
        fill: 'rgba(212, 255, 63, 0.14)',
        stroke: '#D4FF3F',
        badge: 'ACTIVE',
        badgeColor: '#D4FF3F',
      };
    }
    if (loggedPaddockIds.has(paddock.id)) {
      return {
        fill: 'rgba(52, 211, 153, 0.1)',
        stroke: 'rgba(52, 211, 153, 0.55)',
        badge: 'LOGGED',
        badgeColor: '#34D399',
      };
    }
    return {
      fill: 'rgba(255, 255, 255, 0.025)',
      stroke: 'rgba(242, 239, 233, 0.16)',
      badge: null,
      badgeColor: '#8A91A0',
    };
  };

  const activePaddock = evaluation.paddock;
  const windVec = blowingToward ? DIR_VECTOR[blowingToward] : null;

  return (
    <div className="relative overflow-hidden rounded-2xl border border-[#F2EFE9]/10 bg-[#0A0D12]">
      {/* Map Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F2EFE9]/8 px-4 py-3 font-mono text-xs">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-[#D4FF3F]" />
          <span className="font-semibold tracking-wider text-[#F2EFE9]">
            LIVE FARM PADDOCK &amp; DRIFT TELEMETRY
          </span>
        </div>
        <div className="flex items-center gap-3 text-[11px] text-[#94A3B8]">
          <span>
            WIND:{' '}
            <strong className={windKmh && windKmh > 20 ? 'text-[#FB7185]' : 'text-[#F2EFE9]'}>
              {windKmh !== null ? `${windKmh} km/h` : 'Awaiting call'}
              {windFrom ? ` from ${windFrom}` : ''}
            </strong>
          </span>
          {blowingToward && (
            <span className="rounded bg-[#F2EFE9]/8 px-2 py-0.5 text-[#D4FF3F]">
              DRIFT → {blowingToward}
            </span>
          )}
        </div>
      </div>

      {/* SVG Map Canvas */}
      <div className="relative w-full bg-[#070A0E]">
        <svg
          viewBox="0 0 640 380"
          preserveAspectRatio="xMidYMid meet"
          className="block aspect-[640/380] w-full max-w-full"
          role="img"
          aria-label="Live agricultural paddock map with wind drift vectors"
        >
          <defs>
            <pattern id="topo-grid" width="32" height="32" patternUnits="userSpaceOnUse">
              <path
                d="M 32 0 L 0 0 0 32"
                fill="none"
                stroke="rgba(242,239,233,0.045)"
                strokeWidth="1"
              />
            </pattern>
            <marker
              id="wind-arrow"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path
                d="M 0 1 L 10 5 L 0 9 z"
                fill={hasHold ? '#FB7185' : hasCaution ? '#FBBF24' : '#38F2C8'}
              />
            </marker>
          </defs>

          <rect x="0" y="0" width="640" height="380" fill="url(#topo-grid)" />

          {/* Sensitive environmental features */}
          <path
            d="M 294 18 Q 304 100 296 172 T 262 365"
            fill="none"
            stroke="rgba(56, 189, 248, 0.35)"
            strokeWidth="4"
            strokeDasharray="6 4"
          />
          <text
            x="298"
            y="26"
            fill="#38BDF8"
            fontSize="9"
            fontFamily="JetBrains Mono, monospace"
            opacity="0.85"
          >
            WILLOW CREEK
          </text>

          {/* Organic Vineyard East Sensitive Zone */}
          <rect
            x="574"
            y="38"
            width="52"
            height="128"
            rx="6"
            fill="rgba(192, 132, 252, 0.1)"
            stroke="rgba(192, 132, 252, 0.45)"
            strokeDasharray="4 3"
          />
          <text
            x="600"
            y="98"
            fill="#D8B4FE"
            fontSize="8.5"
            textAnchor="middle"
            fontFamily="JetBrains Mono, monospace"
          >
            ORGANIC
          </text>
          <text
            x="600"
            y="110"
            fill="#D8B4FE"
            fontSize="8.5"
            textAnchor="middle"
            fontFamily="JetBrains Mono, monospace"
          >
            VINEYARD
          </text>

          {/* Paddock Polygons */}
          {paddocks.map((paddock) => {
            const c = getPaddockColors(paddock);
            const isActive = paddock.id === activeId;
            return (
              <g key={paddock.id}>
                <polygon
                  points={paddock.polygon}
                  fill={c.fill}
                  stroke={c.stroke}
                  strokeWidth={isActive ? 2.4 : 1.3}
                />
                <text
                  x={paddock.labelPos.x}
                  y={paddock.labelPos.y - 8}
                  textAnchor="middle"
                  fill="#F2EFE9"
                  fontSize="13"
                  fontWeight="700"
                  fontFamily="Inter, sans-serif"
                >
                  {paddock.name}
                </text>
                <text
                  x={paddock.labelPos.x}
                  y={paddock.labelPos.y + 8}
                  textAnchor="middle"
                  fill="#94A3B8"
                  fontSize="10"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {paddock.hectares} ha · {paddock.crop}
                </text>
                {c.badge && (
                  <g transform={`translate(${paddock.labelPos.x}, ${paddock.labelPos.y + 24})`}>
                    <rect
                      x="-32"
                      y="-9"
                      width="64"
                      height="17"
                      rx="8.5"
                      fill="rgba(6, 7, 9, 0.85)"
                      stroke={c.badgeColor}
                      strokeWidth="1"
                    />
                    <text
                      x="0"
                      y="3"
                      textAnchor="middle"
                      fill={c.badgeColor}
                      fontSize="8.5"
                      fontWeight="700"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {c.badge}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {/* Dynamic Drift Plume Cone & Wind Vector on Active Paddock */}
          {activePaddock && windVec && windKmh !== null && (
            <g>
              {(() => {
                const ox = activePaddock.labelPos.x;
                const oy = activePaddock.labelPos.y;
                const len = Math.min(125, Math.max(48, windKmh * 4.5));
                const ex = ox + windVec.dx * len;
                const ey = oy + windVec.dy * len;
                const perpX = -windVec.dy;
                const perpY = windVec.dx;
                const spread = 24 + windKmh * 0.7;
                const p1x = ex + perpX * spread;
                const p1y = ey + perpY * spread;
                const p2x = ex - perpX * spread;
                const p2y = ey - perpY * spread;
                const coneFill = hasHold
                  ? 'rgba(251, 113, 133, 0.28)'
                  : hasCaution
                    ? 'rgba(251, 191, 36, 0.24)'
                    : 'rgba(56, 242, 200, 0.18)';
                const lineStroke = hasHold ? '#FB7185' : hasCaution ? '#FBBF24' : '#38F2C8';
                return (
                  <>
                    <polygon points={`${ox},${oy} ${p1x},${p1y} ${p2x},${p2y}`} fill={coneFill} />
                    <line
                      x1={ox}
                      y1={oy}
                      x2={ex}
                      y2={ey}
                      stroke={lineStroke}
                      strokeWidth="2.5"
                      strokeDasharray="5 3"
                      markerEnd="url(#wind-arrow)"
                    />
                    <circle cx={ox} cy={oy} r="4.5" fill={lineStroke} />
                  </>
                );
              })()}
            </g>
          )}

          {/* Compass Rose */}
          <g transform="translate(30, 352)">
            <circle cx="0" cy="0" r="14" fill="rgba(13,16,20,0.9)" stroke="rgba(242,239,233,0.18)" />
            <text
              x="0"
              y="-4"
              textAnchor="middle"
              fill="#D4FF3F"
              fontSize="8.5"
              fontWeight="700"
              fontFamily="JetBrains Mono, monospace"
            >
              N
            </text>
            <path d="M 0 -1 L 0 8" stroke="#94A3B8" strokeWidth="1.2" />
          </g>
        </svg>
      </div>

      {/* Active Border Context Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#F2EFE9]/8 bg-[#0D1014] px-4 py-2.5 font-mono text-[11px] text-[#94A3B8]">
        <span>
          {activePaddock
            ? `Sensitive Border: ${activePaddock.sensitiveBorder}`
            : 'Speak or click a cab scenario to light up live paddock boundaries & wind drift'}
        </span>
        <span className="text-[#64748B]">3,000 L Boom Sprayer Profile</span>
      </div>
    </div>
  );
};
