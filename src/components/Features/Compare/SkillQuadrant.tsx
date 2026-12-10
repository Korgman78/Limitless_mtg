import React, { useMemo, useState } from 'react';
import { Crosshair, Flame, HelpCircle, ShieldAlert, Sparkles, Zap } from 'lucide-react';
import type { CompareRow, CompareSettings } from './compareModel';
import { fmtGames, fmtShift, levelLabel } from './compareModel';
import { extractColors, getCardImage } from '../../../utils/helpers';
import { RARITY_STYLES } from '../../../constants';
import CardImage from '../../Common/CardImage';
import { Tooltip } from '../../Common/Tooltip';

interface SkillQuadrantProps {
  rows: CompareRow[];
  settings: CompareSettings;
  onSelect: (row: CompareRow) => void;
}

type QuadrantId = 'secrets' | 'easy' | 'traps' | 'wheels';

const COLOR_HEX: Record<string, string> = {
  W: '#fef3c7',
  U: '#60a5fa',
  B: '#a78bfa',
  R: '#f87171',
  G: '#4ade80',
  M: '#fbbf24',
  C: '#94a3b8',
};

const dotFill = (colors: string): string => {
  const c = extractColors(colors);
  if (c.length === 0) return COLOR_HEX.C;
  if (c.length > 1) return COLOR_HEX.M;
  return COLOR_HEX[c[0]] ?? COLOR_HEX.C;
};

const classifyQuadrant = (alsaShift: number, wrShift: number): QuadrantId => {
  // X = alsaA - alsaB (< 0 means Side A drafts earlier)
  // Y = adjWrA - adjWrB (> 0 means Side A performs better vs baseline)
  if (alsaShift <= 0 && wrShift >= 0) return 'secrets';
  if (alsaShift <= 0 && wrShift < 0) return 'easy';
  if (alsaShift > 0 && wrShift < 0) return 'traps';
  return 'wheels';
};

const formatPickOrder = (
  alsaShift: number,
  labelA: string,
  labelB: string,
): { text: string; tone: string } => {
  if (Math.abs(alsaShift) < 0.005) {
    return { text: 'Same ALSA', tone: 'text-slate-400' };
  }
  if (alsaShift < 0) {
    return { text: `${labelA} ${Math.abs(alsaShift).toFixed(2)} earlier`, tone: 'text-cyan-300' };
  }
  return { text: `${labelB} ${Math.abs(alsaShift).toFixed(2)} earlier`, tone: 'text-indigo-300' };
};

export const SkillQuadrant: React.FC<SkillQuadrantProps> = ({ rows, settings, onSelect }) => {
  const [activeQuad, setActiveQuad] = useState<QuadrantId | null>(null);
  const [hovered, setHovered] = useState<{ row: CompareRow; px: number; py: number } | null>(null);

  const labelA = levelLabel(settings.a);
  const labelB = levelLabel(settings.b);

  const validRows = useMemo(
    () => rows.filter((r): r is CompareRow & { alsaShift: number; alsaA: number; alsaB: number } =>
      r.alsaShift !== null && r.alsaA !== null && r.alsaB !== null
    ),
    [rows],
  );

  // Data-driven symmetric bounds using 96th percentile so Top-vs-Global ALSA shifts
  // (±0.15-0.30) fill the entire 2D canvas instead of bunching on the center spine.
  const { maxX, maxY } = useMemo(() => {
    if (validRows.length === 0) return { maxX: 0.5, maxY: 3 };
    const absX = validRows.map(r => Math.abs(r.alsaShift)).sort((a, b) => a - b);
    const absY = validRows.map(r => Math.abs(r.shift)).sort((a, b) => a - b);
    const p96X = absX[Math.min(absX.length - 1, Math.floor(absX.length * 0.96))] ?? 0.2;
    const p96Y = absY[Math.min(absY.length - 1, Math.floor(absY.length * 0.96))] ?? 2.0;
    const niceX = Math.max(0.15, Math.min(2.5, Math.ceil((p96X * 1.15) * 20) / 20));
    const niceY = Math.max(1.5, Math.min(8, Math.ceil((p96Y * 1.15) * 2) / 2));
    return { maxX: niceX, maxY: niceY };
  }, [validRows]);

  const points = useMemo(() => {
    const clamp = (v: number, lim: number) => Math.max(-lim, Math.min(lim, v));
    return validRows.map(r => {
      const cx = clamp(r.alsaShift, maxX);
      const cy = clamp(r.shift, maxY);
      const xPct = 50 + (cx / maxX) * 44; // 6%..94%
      const yPct = 50 - (cy / maxY) * 42; // 8%..92%
      const quad = classifyQuadrant(r.alsaShift, r.shift);
      // Distance from origin weights prominence for spotlight list
      const strength = Math.hypot(r.alsaShift / maxX, r.shift / maxY);
      return { row: r, xPct, yPct, quad, strength, fill: dotFill(r.colors) };
    });
  }, [validRows, maxX, maxY]);

  const counts = useMemo(() => {
    const out: Record<QuadrantId, number> = { secrets: 0, easy: 0, traps: 0, wheels: 0 };
    for (const p of points) out[p.quad]++;
    return out;
  }, [points]);

  // Ordered [TL, TR, BL, BR] so the mobile 2x2 chip grid mirrors the 2x2 plot directly below it.
  const quads: Array<{
    id: QuadrantId;
    line1: string;
    line2: string;
    Icon: typeof Sparkles;
    chipActive: string;
    chipIdle: string;
    accentText: string;
  }> = [
    {
      id: 'secrets',
      line1: `Better for ${labelA}`,
      line2: `${labelA} picks earlier`,
      Icon: Flame,
      chipActive: 'bg-emerald-500/20 border-emerald-400/60 text-emerald-200',
      chipIdle: 'bg-slate-900/70 border-slate-800 text-slate-400 hover:border-emerald-500/40',
      accentText: 'text-emerald-400',
    },
    {
      id: 'wheels',
      line1: `Better for ${labelA}`,
      line2: `${labelB} picks earlier`,
      Icon: Sparkles,
      chipActive: 'bg-amber-500/20 border-amber-400/60 text-amber-200',
      chipIdle: 'bg-slate-900/70 border-slate-800 text-slate-400 hover:border-amber-500/40',
      accentText: 'text-amber-400',
    },
    {
      id: 'easy',
      line1: `Better for ${labelB}`,
      line2: `${labelA} picks earlier`,
      Icon: Zap,
      chipActive: 'bg-cyan-500/20 border-cyan-400/60 text-cyan-200',
      chipIdle: 'bg-slate-900/70 border-slate-800 text-slate-400 hover:border-cyan-500/40',
      accentText: 'text-cyan-400',
    },
    {
      id: 'traps',
      line1: `Better for ${labelB}`,
      line2: `${labelB} picks earlier`,
      Icon: ShieldAlert,
      chipActive: 'bg-rose-500/20 border-rose-400/60 text-rose-200',
      chipIdle: 'bg-slate-900/70 border-slate-800 text-slate-400 hover:border-rose-500/40',
      accentText: 'text-rose-400',
    },
  ];

  const activeQuadMeta = quads.find(q => q.id === (activeQuad ?? 'secrets')) ?? quads[0];

  const spotlightRows = useMemo(() => {
    const targetQuad: QuadrantId = activeQuad ?? 'secrets';
    return points
      .filter(p => p.quad === targetQuad)
      .sort((a, b) => b.strength - a.strength)
      .slice(0, 8);
  }, [points, activeQuad]);

  if (validRows.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-8 text-center text-xs text-slate-500">
        Pick-order (ALSA) data is only available for Draft formats.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Quadrant interactive chips (2x2 mirrors the 2x2 plot on mobile) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
        {quads.map(q => {
          const isOn = activeQuad === q.id;
          return (
            <button
              key={q.id}
              onClick={() => setActiveQuad(prev => (prev === q.id ? null : q.id))}
              className={`flex flex-col gap-0.5 px-2.5 sm:px-3 py-2 rounded-xl border text-left transition-all ${
                isOn ? q.chipActive : q.chipIdle
              }`}
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="inline-flex items-center gap-1.5 text-[10px] sm:text-[11px] font-black truncate">
                  <q.Icon size={12} className={`${q.accentText} shrink-0`} />
                  <span className="truncate">{q.line1}</span>
                </span>
                <span className="text-[10px] font-mono font-bold opacity-80 shrink-0">{counts[q.id]}</span>
              </div>
              <span className="text-[10px] opacity-75 truncate">{q.line2}</span>
            </button>
          );
        })}
      </div>

      {/* Main Scatter Quadrant */}
      <div className="relative rounded-2xl border border-slate-800 bg-gradient-to-br from-slate-950 via-slate-900/90 to-slate-950 p-3 md:p-4 overflow-hidden">
        <div className="flex items-start justify-between gap-2 mb-2.5">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <Crosshair size={13} className="text-cyan-400 shrink-0" />
              <span className="text-[11px] font-black uppercase tracking-wider text-slate-200">
                Pick Order vs Win Rate
              </span>
              <Tooltip content={
                <div className="max-w-[270px] text-[10px] leading-relaxed space-y-1.5">
                  <p><strong className="text-white">Pick order (left/right):</strong> ALSA difference. Left = {labelA} takes it earlier; right = {labelB} takes it earlier.</p>
                  <p><strong className="text-white">WR shift (up/down):</strong> Win rate vs each group&apos;s average (in pts), removing the baseline gap between {labelA} and {labelB} players.</p>
                </div>
              }>
                <HelpCircle size={13} className="text-slate-500 hover:text-slate-300 cursor-help shrink-0" />
              </Tooltip>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-400 leading-snug">
              Pick order (ALSA) vs win rate for {labelA} vs {labelB} players, adjusted for each group&apos;s average.
            </p>
          </div>
          {activeQuad && (
            <button
              onClick={() => setActiveQuad(null)}
              className="text-[10px] font-bold text-indigo-300 hover:text-white transition-colors shrink-0 mt-0.5"
            >
              Show all ({validRows.length})
            </button>
          )}
        </div>

        {/* Top Y-Axis Caption (outside plot frame to prevent dot/corner overlap) */}
        <div className="text-center mb-1.5">
          <span className="inline-block text-[10px] font-bold text-emerald-300/90">
            ↑ Better for {labelA} (+{maxY.toFixed(1)} pts)
          </span>
        </div>

        {/* Plot Area */}
        <div
          className="relative w-full h-[300px] sm:h-[360px] md:h-[400px] rounded-xl border border-slate-800/80 bg-slate-950/70 overflow-hidden select-none"
          onMouseLeave={() => setHovered(null)}
        >
          {/* Subtle quadrant tints */}
          <div className="absolute inset-0 grid grid-cols-2 grid-rows-2 pointer-events-none">
            <div className={`bg-emerald-500/[0.04] transition-opacity ${activeQuad && activeQuad !== 'secrets' ? 'opacity-20' : 'opacity-100'}`} />
            <div className={`bg-amber-500/[0.04] transition-opacity ${activeQuad && activeQuad !== 'wheels' ? 'opacity-20' : 'opacity-100'}`} />
            <div className={`bg-cyan-500/[0.04] transition-opacity ${activeQuad && activeQuad !== 'easy' ? 'opacity-20' : 'opacity-100'}`} />
            <div className={`bg-rose-500/[0.04] transition-opacity ${activeQuad && activeQuad !== 'traps' ? 'opacity-20' : 'opacity-100'}`} />
          </div>

          {/* Center Crosshair Axes */}
          <div className="absolute left-1/2 top-0 bottom-0 w-px bg-slate-700/70 pointer-events-none" />
          <div className="absolute top-1/2 left-0 right-0 h-px bg-slate-700/70 pointer-events-none" />

          {/* Corner Labels (exact 1:1 mirror of the 4 chips above) */}
          <div className={`absolute top-2 left-2.5 leading-tight pointer-events-none transition-opacity ${activeQuad && activeQuad !== 'secrets' ? 'opacity-30' : 'opacity-100'}`}>
            <div className="text-[9px] sm:text-[10px] font-black uppercase tracking-wider text-emerald-400/85">Better for {labelA}</div>
            <div className="text-[9px] text-emerald-300/65">{labelA} picks earlier</div>
          </div>
          <div className={`absolute top-2 right-2.5 leading-tight text-right pointer-events-none transition-opacity ${activeQuad && activeQuad !== 'wheels' ? 'opacity-30' : 'opacity-100'}`}>
            <div className="text-[9px] sm:text-[10px] font-black uppercase tracking-wider text-amber-400/85">Better for {labelA}</div>
            <div className="text-[9px] text-amber-300/65">{labelB} picks earlier</div>
          </div>
          <div className={`absolute bottom-2 left-2.5 leading-tight pointer-events-none transition-opacity ${activeQuad && activeQuad !== 'easy' ? 'opacity-30' : 'opacity-100'}`}>
            <div className="text-[9px] sm:text-[10px] font-black uppercase tracking-wider text-cyan-400/85">Better for {labelB}</div>
            <div className="text-[9px] text-cyan-300/65">{labelA} picks earlier</div>
          </div>
          <div className={`absolute bottom-2 right-2.5 leading-tight text-right pointer-events-none transition-opacity ${activeQuad && activeQuad !== 'traps' ? 'opacity-30' : 'opacity-100'}`}>
            <div className="text-[9px] sm:text-[10px] font-black uppercase tracking-wider text-rose-400/85">Better for {labelB}</div>
            <div className="text-[9px] text-rose-300/65">{labelB} picks earlier</div>
          </div>

          {/* Dots */}
          {points.map(p => {
            const dimmed = activeQuad !== null && p.quad !== activeQuad;
            const isHov = hovered?.row.key === p.row.key;
            const pickInfo = formatPickOrder(p.row.alsaShift, labelA, labelB);
            return (
              <button
                key={p.row.key}
                type="button"
                aria-label={`${p.row.label}: ${pickInfo.text}, WR shift ${fmtShift(p.row.shift)} pts`}
                onClick={() => onSelect(p.row)}
                onMouseEnter={() => setHovered({ row: p.row, px: p.xPct, py: p.yPct })}
                onFocus={() => setHovered({ row: p.row, px: p.xPct, py: p.yPct })}
                onBlur={() => setHovered(null)}
                style={{
                  left: `${p.xPct}%`,
                  top: `${p.yPct}%`,
                  backgroundColor: p.fill,
                }}
                className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-full border transition-all cursor-pointer ${
                  isHov
                    ? 'w-4 h-4 border-white z-30 shadow-[0_0_12px_rgba(255,255,255,0.75)] scale-125'
                    : dimmed
                      ? 'w-2 h-2 border-black/30 opacity-15 z-10'
                      : 'w-2.5 h-2.5 sm:w-3 sm:h-3 border-slate-950/80 opacity-90 hover:opacity-100 hover:scale-125 z-20'
                }`}
              />
            );
          })}

          {/* Rich Hover Card Preview (Desktop) — flips left/right & top/bottom cleanly */}
          {hovered && (() => {
            const pickInfo = formatPickOrder(hovered.row.alsaShift ?? 0, labelA, labelB);
            return (
              <div
                style={{
                  ...(hovered.px <= 50
                    ? { left: `${Math.min(50, hovered.px + 3)}%` }
                    : { right: `${Math.min(50, 100 - hovered.px + 3)}%` }),
                  ...(hovered.py <= 55
                    ? { top: `${Math.min(54, hovered.py + 4)}%` }
                    : { bottom: `${Math.min(54, 100 - hovered.py + 4)}%` }),
                }}
                className="hidden sm:flex items-center gap-2.5 absolute z-40 pointer-events-none p-2.5 rounded-xl bg-slate-950/95 border border-slate-700 shadow-2xl w-[276px]"
              >
                <CardImage
                  src={getCardImage(hovered.row.label)}
                  alt={hovered.row.label}
                  className="w-12 h-[4.2rem] rounded object-cover bg-slate-900 border border-slate-700 shrink-0"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-1.5">
                    {hovered.row.rarity && (
                      <span className={`text-[9px] font-black px-1 rounded border ${RARITY_STYLES[hovered.row.rarity]}`}>
                        {hovered.row.rarity}
                      </span>
                    )}
                    <span className="text-xs font-black text-white truncate">{hovered.row.label}</span>
                  </div>
                  <div className="flex flex-col gap-0.5 text-[10px] tabular-nums">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400">Pick order</span>
                      <span className={`font-bold ${pickInfo.tone}`}>{pickInfo.text}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400">WR shift</span>
                      <span className={`font-bold ${hovered.row.shift >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {fmtShift(hovered.row.shift)} pts
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-0.5 border-t border-slate-800/80">
                      <span className="inline-flex items-center gap-1 text-slate-400">
                        <span className="h-1.5 w-1.5 rounded-full bg-cyan-400" />
                        {labelA}
                      </span>
                      <span className="text-slate-200 font-mono">
                        ALSA {hovered.row.alsaA?.toFixed(1)} · {fmtShift(hovered.row.a)} ({hovered.row.rawA?.toFixed(1)}%)
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 text-slate-400">
                        <span className="h-1.5 w-1.5 rounded-full border border-indigo-400 bg-slate-950" />
                        {labelB}
                      </span>
                      <span className="text-slate-200 font-mono">
                        ALSA {hovered.row.alsaB?.toFixed(1)} · {fmtShift(hovered.row.b)} ({hovered.row.rawB?.toFixed(1)}%)
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}
        </div>

        {/* Bottom Y-Axis & Horizontal Pick-Order Captions (outside plot frame) */}
        <div className="mt-1.5 space-y-1">
          <div className="text-center">
            <span className="inline-block text-[10px] font-bold text-rose-300/90">
              ↓ Better for {labelB} (−{maxY.toFixed(1)} pts)
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 text-[10px] font-bold">
            <span className="text-cyan-300/90">← {labelA} picks earlier</span>
            <span className="hidden sm:inline text-slate-500 font-medium">
              Pick order (ALSA · ±{maxX.toFixed(2)})
            </span>
            <span className="text-indigo-300/90 text-right">{labelB} picks earlier →</span>
          </div>
        </div>
      </div>

      {/* Actionable Top Cards List for Active Quadrant (works seamlessly on Mobile & Desktop) */}
      <div className="rounded-xl border border-slate-800/80 bg-slate-900/40 p-3">
        <div className="flex items-center justify-between gap-2 mb-2">
          <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 truncate">
            Spotlight · {activeQuadMeta.line1} · {activeQuadMeta.line2}
          </span>
          <span className="text-[10px] text-slate-500 shrink-0">Tap to inspect</span>
        </div>
        {spotlightRows.length === 0 ? (
          <p className="text-xs text-slate-500 py-2">No cards fall in this quadrant with the current filters.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
            {spotlightRows.map(({ row }) => {
              const pickInfo = formatPickOrder(row.alsaShift ?? 0, labelA, labelB);
              return (
                <button
                  key={row.key}
                  onClick={() => onSelect(row)}
                  className="flex items-center gap-2.5 p-2 rounded-lg bg-slate-900/80 border border-slate-800/70 hover:border-slate-600 hover:bg-slate-800/60 transition-all text-left"
                >
                  <CardImage
                    src={getCardImage(row.label)}
                    alt={row.label}
                    className="w-8 h-11 rounded object-cover bg-slate-950 border border-slate-800 shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      {row.rarity && (
                        <span className={`text-[8px] font-black px-1 rounded border ${RARITY_STYLES[row.rarity]}`}>
                          {row.rarity}
                        </span>
                      )}
                      <span className="text-xs font-bold text-slate-200 truncate">{row.label}</span>
                    </div>
                    <div
                      title={`${labelA} ALSA vs ${labelB} ALSA`}
                      className="flex items-center gap-2 mt-0.5 text-[10px] font-mono text-slate-500"
                    >
                      <span>
                        ALSA <span className="text-cyan-300/90">{row.alsaA?.toFixed(1)}</span> vs{' '}
                        <span className="text-indigo-300/90">{row.alsaB?.toFixed(1)}</span>
                      </span>
                      <span className="hidden sm:inline">· {fmtGames(row.gamesA)} / {fmtGames(row.gamesB)}</span>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className={`text-[11px] font-black tabular-nums ${row.shift >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {fmtShift(row.shift)} pts
                    </div>
                    <div className={`text-[10px] font-medium tabular-nums ${pickInfo.tone}`}>
                      {pickInfo.text}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
