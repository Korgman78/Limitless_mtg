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

  const quads: Array<{
    id: QuadrantId;
    label: string;
    shortDesc: string;
    Icon: typeof Sparkles;
    chipActive: string;
    chipIdle: string;
    accentText: string;
  }> = [
    {
      id: 'secrets',
      label: `${labelA} Secrets`,
      shortDesc: `${labelA} drafts earlier & wins more`,
      Icon: Flame,
      chipActive: 'bg-emerald-500/20 border-emerald-400/60 text-emerald-200',
      chipIdle: 'bg-slate-900/70 border-slate-800 text-slate-400 hover:border-emerald-500/40',
      accentText: 'text-emerald-400',
    },
    {
      id: 'easy',
      label: 'Earlier Picks',
      shortDesc: `${labelA} drafts earlier, ${labelB} keeps pace`,
      Icon: Zap,
      chipActive: 'bg-cyan-500/20 border-cyan-400/60 text-cyan-200',
      chipIdle: 'bg-slate-900/70 border-slate-800 text-slate-400 hover:border-cyan-500/40',
      accentText: 'text-cyan-400',
    },
    {
      id: 'traps',
      label: 'Overdrafted Traps',
      shortDesc: `${labelB} takes earlier, ${labelA} avoids`,
      Icon: ShieldAlert,
      chipActive: 'bg-rose-500/20 border-rose-400/60 text-rose-200',
      chipIdle: 'bg-slate-900/70 border-slate-800 text-slate-400 hover:border-rose-500/40',
      accentText: 'text-rose-400',
    },
    {
      id: 'wheels',
      label: 'Wheel Build-Arounds',
      shortDesc: `${labelA} waits/wheels & still crushes`,
      Icon: Sparkles,
      chipActive: 'bg-amber-500/20 border-amber-400/60 text-amber-200',
      chipIdle: 'bg-slate-900/70 border-slate-800 text-slate-400 hover:border-amber-500/40',
      accentText: 'text-amber-400',
    },
  ];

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
        ALSA pick-order data isn&apos;t available for this comparison (Quadrant requires Draft formats).
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Quadrant interactive chips */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
        {quads.map(q => {
          const isOn = activeQuad === q.id;
          return (
            <button
              key={q.id}
              onClick={() => setActiveQuad(prev => (prev === q.id ? null : q.id))}
              className={`flex flex-col gap-0.5 px-3 py-2 rounded-xl border text-left transition-all ${
                isOn ? q.chipActive : q.chipIdle
              }`}
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-black">
                  <q.Icon size={12} className={q.accentText} />
                  {q.label}
                </span>
                <span className="text-[10px] font-mono font-bold opacity-80">{counts[q.id]}</span>
              </div>
              <span className="text-[10px] opacity-70 truncate">{q.shortDesc}</span>
            </button>
          );
        })}
      </div>

      {/* Main SVG / HTML Scatter Quadrant */}
      <div className="relative rounded-2xl border border-slate-800 bg-gradient-to-br from-slate-950 via-slate-900/90 to-slate-950 p-3 md:p-4 overflow-hidden">
        <div className="flex items-center justify-between gap-2 mb-2">
          <div className="flex items-center gap-1.5">
            <Crosshair size={13} className="text-cyan-400" />
            <span className="text-[11px] font-black uppercase tracking-wider text-slate-300">
              Draft Discipline vs Performance Lift
            </span>
            <Tooltip content={
              <div className="max-w-[260px] text-[10px] leading-relaxed space-y-1">
                <p><strong className="text-white">Horizontal (ALSA shift):</strong> left = {labelA} players draft it earlier than {labelB} players.</p>
                <p><strong className="text-white">Vertical (Baseline-adjusted WR shift):</strong> top = outperforms more for {labelA} players after stripping global skill edge.</p>
              </div>
            }>
              <HelpCircle size={13} className="text-slate-500 hover:text-slate-300 cursor-help" />
            </Tooltip>
          </div>
          {activeQuad && (
            <button
              onClick={() => setActiveQuad(null)}
              className="text-[10px] font-bold text-indigo-300 hover:text-white transition-colors"
            >
              Show all ({validRows.length})
            </button>
          )}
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

          {/* Corner Labels */}
          <div className="absolute top-2 left-2.5 text-[9px] sm:text-[10px] font-black uppercase tracking-wider text-emerald-400/70 pointer-events-none">
            {labelA} Secrets
          </div>
          <div className="absolute top-2 right-2.5 text-[9px] sm:text-[10px] font-black uppercase tracking-wider text-amber-400/70 pointer-events-none text-right">
            Wheel Gems
          </div>
          <div className="absolute bottom-2 left-2.5 text-[9px] sm:text-[10px] font-black uppercase tracking-wider text-cyan-400/70 pointer-events-none">
            Earlier Picks
          </div>
          <div className="absolute bottom-2 right-2.5 text-[9px] sm:text-[10px] font-black uppercase tracking-wider text-rose-400/70 pointer-events-none text-right">
            Traps
          </div>

          {/* Axis Edge Captions */}
          <div className="absolute top-1 left-1/2 -translate-x-1/2 px-1.5 py-0.5 rounded bg-slate-950/80 text-[9px] font-bold text-slate-400 pointer-events-none">
            +{maxY.toFixed(1)}pp better for {labelA}
          </div>
          <div className="absolute bottom-1 left-1/2 -translate-x-1/2 px-1.5 py-0.5 rounded bg-slate-950/80 text-[9px] font-bold text-slate-400 pointer-events-none">
            −{maxY.toFixed(1)}pp
          </div>
          <div className="absolute left-1.5 top-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded bg-slate-950/85 text-[9px] font-bold text-cyan-300/85 pointer-events-none">
            <span className="sm:hidden">−{maxX.toFixed(2)}p</span>
            <span className="hidden sm:inline">← {labelA} earlier (−{maxX.toFixed(2)}p)</span>
          </div>
          <div className="absolute right-1.5 top-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded bg-slate-950/85 text-[9px] font-bold text-indigo-300/85 pointer-events-none">
            <span className="sm:hidden">+{maxX.toFixed(2)}p</span>
            <span className="hidden sm:inline">{labelB} earlier (+{maxX.toFixed(2)}p) →</span>
          </div>

          {/* Dots */}
          {points.map(p => {
            const dimmed = activeQuad !== null && p.quad !== activeQuad;
            const isHov = hovered?.row.key === p.row.key;
            return (
              <button
                key={p.row.key}
                type="button"
                aria-label={`${p.row.label}: ALSA shift ${p.row.alsaShift.toFixed(2)}, WR shift ${fmtShift(p.row.shift)}`}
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
          {hovered && (
            <div
              style={{
                ...(hovered.px <= 50
                  ? { left: `${Math.min(54, hovered.px + 3)}%` }
                  : { right: `${Math.min(54, 100 - hovered.px + 3)}%` }),
                ...(hovered.py <= 55
                  ? { top: `${Math.min(56, hovered.py + 4)}%` }
                  : { bottom: `${Math.min(56, 100 - hovered.py + 4)}%` }),
              }}
              className="hidden sm:flex items-center gap-2.5 absolute z-40 pointer-events-none p-2.5 rounded-xl bg-slate-950/95 border border-slate-700 shadow-2xl w-[240px]"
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
                <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 text-[10px] font-mono">
                  <span className="text-slate-400">ALSA Δ</span>
                  <span className={`text-right font-bold ${(hovered.row.alsaShift ?? 0) < 0 ? 'text-cyan-300' : 'text-rose-300'}`}>
                    {(hovered.row.alsaShift ?? 0) > 0 ? '+' : ''}{hovered.row.alsaShift?.toFixed(2)}
                  </span>
                  <span className="text-slate-400">WR Δ</span>
                  <span className={`text-right font-bold ${hovered.row.shift >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {fmtShift(hovered.row.shift)}pp
                  </span>
                  <span className="text-slate-500">{labelA}</span>
                  <span className="text-right text-slate-300">
                    A{hovered.row.alsaA?.toFixed(1)} · {hovered.row.rawA?.toFixed(1)}%
                  </span>
                  <span className="text-slate-500">{labelB}</span>
                  <span className="text-right text-slate-300">
                    A{hovered.row.alsaB?.toFixed(1)} · {hovered.row.rawB?.toFixed(1)}%
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Actionable Top Cards List for Active Quadrant (works seamlessly on Mobile & Desktop) */}
      <div className="rounded-xl border border-slate-800/80 bg-slate-900/40 p-3">
        <div className="flex items-center justify-between mb-2">
          <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
            Spotlight · {quads.find(q => q.id === (activeQuad ?? 'secrets'))?.label}
          </span>
          <span className="text-[10px] text-slate-500">Tap a card to inspect</span>
        </div>
        {spotlightRows.length === 0 ? (
          <p className="text-xs text-slate-500 py-2">No cards fall in this quadrant with the current filters.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
            {spotlightRows.map(({ row }) => (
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
                  <div className="flex items-center gap-2 mt-0.5 text-[10px] font-mono text-slate-500">
                    <span>ALSA {row.alsaA?.toFixed(1)} vs {row.alsaB?.toFixed(1)}</span>
                    <span className="hidden sm:inline">· {fmtGames(row.gamesA)} / {fmtGames(row.gamesB)}</span>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className={`text-[11px] font-black tabular-nums ${row.shift >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {fmtShift(row.shift)}pp
                  </div>
                  <div className={`text-[10px] font-mono tabular-nums ${(row.alsaShift ?? 0) <= 0 ? 'text-cyan-400' : 'text-amber-400'}`}>
                    {(row.alsaShift ?? 0) > 0 ? '+' : ''}{row.alsaShift?.toFixed(2)}p
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
