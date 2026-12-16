import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ROULETTE_SECTORS } from '../../data/types';
import type { GameState } from '../../engine';
import {
  playCardRevealChimeSfx,
  playPackChargeSfx,
  playPackRipSfx,
  playSuspenseHeartbeatSfx,
} from '../packSound';
import { triggerHaptic } from '../../audio/haptics';
import { CardEmblem } from './Emblems';

interface Props {
  pendingCard: NonNullable<GameState['pendingCard']>;
  phase: 'card_roulette' | 'card_reveal';
  canAct: boolean;
  ownerName: string;
  onPackOpened: () => void;
  onVisualRevealed?: () => void;
  onResolveCard: (choice?: 'pay_fine' | 'draw_luck') => void;
}

type PackVisualStage = 'idle' | 'charging' | 'ripping' | 'emerging' | 'flipping' | 'revealed';

interface SparkleSpec {
  id: number;
  x: number;
  y: number;
  size: number;
  delay: number;
  color: string;
}

interface BurstParticle {
  id: number;
  dx: number;
  dy: number;
  rot: number;
  size: number;
  color: string;
  shape: 'star' | 'dot' | 'pill';
}

const IDLE_SPARKLES: SparkleSpec[] = [
  { id: 1, x: -165, y: -155, size: 30, delay: 0.0, color: '#FFE678' },
  { id: 2, x: 170, y: -125, size: 36, delay: 0.45, color: '#FFFFFF' },
  { id: 3, x: -180, y: 55, size: 24, delay: 0.9, color: '#6CF0FF' },
  { id: 4, x: 168, y: 118, size: 32, delay: 0.25, color: '#FFE678' },
  { id: 5, x: -115, y: 195, size: 22, delay: 1.2, color: '#FFFFFF' },
  { id: 6, x: 112, y: -205, size: 24, delay: 0.7, color: '#FF94B4' },
  { id: 7, x: -55, y: -215, size: 18, delay: 1.45, color: '#FFE678' },
  { id: 8, x: 185, y: -10, size: 20, delay: 1.05, color: '#6CF0FF' },
];

const BURST_PARTICLES: BurstParticle[] = Array.from({ length: 22 }, (_, i) => {
  const angle = -Math.PI + (i / 21) * Math.PI * 1.18 - 0.09;
  const dist = 155 + (i % 4) * 58;
  const palette = ['#FFD34E', '#24CAFA', '#FF4B78', '#FFFFFF', '#A855FF', '#2AD8A8'];
  const shapes: Array<'star' | 'dot' | 'pill'> = ['star', 'pill', 'dot'];
  return {
    id: i,
    dx: Math.cos(angle) * dist,
    dy: Math.sin(angle) * dist - 55,
    rot: ((i * 53) % 240) - 120,
    size: 16 + (i % 3) * 8,
    color: palette[i % palette.length],
    shape: shapes[i % shapes.length],
  };
});

/** Sawtooth metallic crimped foil strip for top & bottom edges of booster pack */
const FoilCrimpSvg: React.FC<{
  position: 'top' | 'bottom';
  fill: string;
  highlight: string;
  stroke: string;
}> = ({ position, fill, highlight, stroke }) => {
  const teeth = 16;
  const w = 320;
  const h = 26;
  const step = w / teeth;
  const pts: string[] = [];

  if (position === 'top') {
    pts.push(`0,${h}`);
    for (let i = 0; i < teeth; i++) {
      const x1 = i * step;
      const xMid = x1 + step * 0.5;
      pts.push(`${x1.toFixed(1)},11`, `${xMid.toFixed(1)},2`);
    }
    pts.push(`${w},11`, `${w},${h}`);
  } else {
    pts.push(`0,0`, `${w},0`, `${w},15`);
    for (let i = teeth - 1; i >= 0; i--) {
      const x2 = (i + 1) * step;
      const xMid = x2 - step * 0.5;
      const x1 = i * step;
      pts.push(`${xMid.toFixed(1)},24`, `${x1.toFixed(1)},15`);
    }
  }

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      className={`pack-crimp-svg pack-crimp-${position}`}
      aria-hidden="true"
    >
      <polygon points={pts.join(' ')} fill={fill} stroke={stroke} strokeWidth="2.5" strokeLinejoin="round" />
      <rect
        x="8"
        y={position === 'top' ? '15' : '4'}
        width={w - 16}
        height="4"
        rx="2"
        fill={highlight}
        opacity="0.45"
      />
    </svg>
  );
};

const FourStarMedallion: React.FC<{ isLuck: boolean }> = ({ isLuck }) => (
  <svg viewBox="0 0 180 180" className="pack-medallion-svg" aria-hidden="true">
    <defs>
      <radialGradient id={isLuck ? 'medBgLuck' : 'medBgComm'} cx="50%" cy="38%" r="60%">
        <stop offset="0%" stopColor={isLuck ? '#FFF8D6' : '#E7C8FF'} />
        <stop offset="65%" stopColor={isLuck ? '#FFD966' : '#A94DFF'} />
        <stop offset="100%" stopColor={isLuck ? '#F2961C' : '#6A14D6'} />
      </radialGradient>
      <linearGradient id="starGold" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#FFF7AE" />
        <stop offset="55%" stopColor="#FFD34E" />
        <stop offset="100%" stopColor="#F59E0B" />
      </linearGradient>
    </defs>

    {/* Outer glossy ring */}
    <circle
      cx="90"
      cy="90"
      r="76"
      fill={`url(#${isLuck ? 'medBgLuck' : 'medBgComm'})`}
      stroke="#FFFFFF"
      strokeWidth="7"
    />
    <circle
      cx="90"
      cy="90"
      r="64"
      fill="none"
      stroke={isLuck ? '#FF9C24' : '#3DE2FF'}
      strokeWidth="3.5"
      strokeDasharray="10 6"
      opacity="0.85"
    />

    {isLuck ? (
      <>
        {[
          { x: 64, y: 66, s: 1.02 },
          { x: 116, y: 66, s: 1.02 },
          { x: 64, y: 116, s: 1.02 },
          { x: 116, y: 116, s: 1.02 },
        ].map((st, idx) => (
          <g key={idx} transform={`translate(${st.x} ${st.y}) scale(${st.s})`}>
            <path
              d="M0 -20 L5.8 -6.6 L20 -5.2 L9 4.5 L12.2 18.6 L0 11.2 L-12.2 18.6 L-9 4.5 L-20 -5.2 L-5.8 -6.6 Z"
              fill="#FFFDF5"
              stroke="#B45309"
              strokeWidth="2.8"
              strokeLinejoin="round"
            />
          </g>
        ))}
      </>
    ) : (
      <>
        {[
          { x: 64, y: 66, s: 1.02 },
          { x: 116, y: 66, s: 1.02 },
          { x: 64, y: 116, s: 1.02 },
          { x: 116, y: 116, s: 1.02 },
        ].map((st, idx) => (
          <g key={idx} transform={`translate(${st.x} ${st.y}) scale(${st.s})`}>
            <path
              d="M0 -20 L5.8 -6.6 L20 -5.2 L9 4.5 L12.2 18.6 L0 11.2 L-12.2 18.6 L-9 4.5 L-20 -5.2 L-5.8 -6.6 Z"
              fill="url(#starGold)"
              stroke="#4B118E"
              strokeWidth="2.6"
              strokeLinejoin="round"
            />
          </g>
        ))}
      </>
    )}
  </svg>
);

export const CardPackModal: React.FC<Props> = ({
  pendingCard,
  phase,
  canAct,
  ownerName,
  onPackOpened,
  onVisualRevealed,
  onResolveCard,
}) => {
  const { card, deck, rouletteCategory } = pendingCard;
  const isLuck = deck === 'luck';

  const [visualStage, setVisualStage] = useState<PackVisualStage>('idle');
  const [tearProgress, setTearProgress] = useState(0);
  const [ripDirection, setRipDirection] = useState<1 | -1>(1);
  const [heartbeatCount, setHeartbeatCount] = useState(0);

  const packRef = useRef<HTMLDivElement | null>(null);
  const pointerStateRef = useRef<{
    id: number;
    startX: number;
    startY: number;
    travel: number;
  } | null>(null);
  const openedSentRef = useRef(false);
  const notifyEngineRef = useRef(true);
  const timersRef = useRef<number[]>([]);

  const categoryInfo = useMemo(
    () => ROULETTE_SECTORS.find((s) => s.id === rouletteCategory) ?? ROULETTE_SECTORS[0],
    [rouletteCategory],
  );

  const clearTimers = useCallback(() => {
    for (const id of timersRef.current) {
      window.clearTimeout(id);
    }
    timersRef.current = [];
  }, []);

  useEffect(() => clearTimers, [clearTimers]);

  const executeFlipToReveal = useCallback(() => {
    clearTimers();
    setVisualStage('flipping');
    const tChime = window.setTimeout(() => {
      playCardRevealChimeSfx(isLuck);
    }, 150);
    const tReveal = window.setTimeout(() => {
      setVisualStage('revealed');
      triggerHaptic('success');
      onVisualRevealed?.();
      if (notifyEngineRef.current && !openedSentRef.current) {
        openedSentRef.current = true;
        onPackOpened();
      }
    }, 580);
    timersRef.current.push(tChime, tReveal);
  }, [clearTimers, isLuck, onPackOpened, onVisualRevealed]);

  const startOpenSequence = useCallback(
    (direction: 1 | -1, notifyEngine: boolean, fromSwipe = false) => {
      setVisualStage((cur) => {
        if (cur !== 'idle') return cur;
        notifyEngineRef.current = notifyEngine;
        setRipDirection(direction);
        setTearProgress(1);
        setHeartbeatCount(0);
        clearTimers();

        // Tight contrasting rhythm (Fast squeeze -> Sharp CRACK & peek -> 2 Heartbeats & 3D wind-up -> Snappy WHIP-FLIP!)
        const chargeMs = fromSwipe ? 320 : 540;
        const ripMs = chargeMs + 460;
        const hb1Ms = ripMs + 320;
        const hb2Ms = ripMs + 760;
        const flipMs = ripMs + 1140;

        playPackChargeSfx(chargeMs / 1000);

        const tRip = window.setTimeout(() => {
          setVisualStage('ripping');
          playPackRipSfx();
          triggerHaptic('rip');
        }, chargeMs);

        const tEmerge = window.setTimeout(() => {
          setVisualStage('emerging');
        }, ripMs);

        const tHb1 = window.setTimeout(() => {
          setHeartbeatCount(1);
          playSuspenseHeartbeatSfx(1.0);
          triggerHaptic('tap');
        }, hb1Ms);

        const tHb2 = window.setTimeout(() => {
          setHeartbeatCount(2);
          playSuspenseHeartbeatSfx(1.16);
          triggerHaptic('impact');
        }, hb2Ms);

        const tFlip = window.setTimeout(() => {
          executeFlipToReveal();
        }, flipMs);

        timersRef.current.push(tRip, tEmerge, tHb1, tHb2, tFlip);
        return 'charging';
      });
    },
    [clearTimers, executeFlipToReveal],
  );

  // Remote LAN observer: when active player opens pack and host transitions phase -> card_reveal,
  // play the same suspense + rip + heartbeat + flip sequence automatically
  useEffect(() => {
    if (phase === 'card_reveal' && visualStage === 'idle') {
      openedSentRef.current = true;
      startOpenSequence(1, false, false);
    }
  }, [phase, visualStage, startOpenSequence]);

  const canOpenNow = phase === 'card_roulette' && canAct && visualStage === 'idle';

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!canOpenNow) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointerStateRef.current = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      travel: 0,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const ptr = pointerStateRef.current;
    if (!ptr || ptr.id !== e.pointerId || !canOpenNow) return;
    const dx = e.clientX - ptr.startX;
    const dy = e.clientY - ptr.startY;
    ptr.travel = Math.max(ptr.travel, Math.hypot(dx, dy));

    const packWidth = Math.max(140, packRef.current?.clientWidth ?? 240);
    const progress = Math.min(1, Math.abs(dx) / (packWidth * 0.72));
    setTearProgress(progress);

    if (progress >= 0.42) {
      pointerStateRef.current = null;
      startOpenSequence(dx >= 0 ? 1 : -1, true, true);
    }
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const ptr = pointerStateRef.current;
    if (!ptr || ptr.id !== e.pointerId) return;
    pointerStateRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (!canOpenNow) return;

    if (ptr.travel < 22) {
      startOpenSequence(1, true, false);
    } else {
      setTearProgress(0);
    }
  };

  const deckThemeClass = isLuck ? 'pack-theme-luck' : 'pack-theme-community';
  const packTitle = isLuck ? 'SUERTE' : 'CAJA DE COMUNIDAD';
  const showActions = visualStage === 'revealed' && phase === 'card_reveal';

  return (
    <div
      className={`card-pack-backdrop ${deckThemeClass} stage-${visualStage}`}
      onClick={() => {
        if (canOpenNow) startOpenSequence(1, true);
      }}
    >
      {/* Rotating sunburst rays + glow */}
      <div className="pack-sunburst" aria-hidden="true" />
      <div className="pack-halo" aria-hidden="true" />

      {/* Top deck title */}
      <div className={`pack-deck-banner ${visualStage === 'flipping' || visualStage === 'revealed' ? 'banner-settled' : ''}`}>
        <span className="display-title pack-deck-title">{packTitle}</span>
      </div>

      {/* Center Interactive Stage */}
      <div className="pack-center-stage">
        {/* Ambient twinkling sparkles around sealed / charging pack */}
        {(visualStage === 'idle' || visualStage === 'charging') && (
          <div className={`pack-idle-sparkles ${visualStage === 'charging' ? 'sparkles-charged' : ''}`} aria-hidden="true">
            {IDLE_SPARKLES.map((sp) => (
              <svg
                key={sp.id}
                viewBox="0 0 32 32"
                className="pack-sparkle-star"
                style={{
                  left: `calc(50% + ${sp.x} * var(--u))`,
                  top: `calc(50% + ${sp.y} * var(--u))`,
                  width: `calc(${sp.size} * var(--u))`,
                  height: `calc(${sp.size} * var(--u))`,
                  animationDelay: `${sp.delay}s`,
                }}
              >
                <path
                  d="M16 1 L19.5 12.5 L31 16 L19.5 19.5 L16 31 L12.5 19.5 L1 16 L12.5 12.5 Z"
                  fill={sp.color}
                />
              </svg>
            ))}
          </div>
        )}

        {/* Burst particles + light flash on rip */}
        {(visualStage === 'ripping' ||
          visualStage === 'emerging' ||
          visualStage === 'flipping' ||
          visualStage === 'revealed') && (
          <div className="pack-burst-layer" aria-hidden="true">
            <div className="pack-light-flash" />
            {BURST_PARTICLES.map((p) => (
              <span
                key={p.id}
                className={`pack-burst-particle shape-${p.shape}`}
                style={
                  {
                    '--dx': `calc(${p.dx} * var(--u))`,
                    '--dy': `calc(${p.dy} * var(--u))`,
                    '--rot': `${p.rot}deg`,
                    '--p-size': `calc(${p.size} * var(--u))`,
                    '--p-color': p.color,
                  } as React.CSSProperties
                }
              />
            ))}
          </div>
        )}

        {/* Heartbeat suspense shockwave ring behind face-down card */}
        {visualStage === 'emerging' && heartbeatCount > 0 && (
          <div key={heartbeatCount} className="pack-heartbeat-ring" aria-hidden="true" />
        )}

        {/* Secondary triumphant flash right as the card flips face-up */}
        {(visualStage === 'flipping' || visualStage === 'revealed') && (
          <div className="pack-flip-flash" aria-hidden="true" />
        )}

        {/* Peeking out of pack -> Emerging face-down with 2 heartbeats & wind-up -> 3D Whip-Flip */}
        <div
          className={`pack-card-lift ${
            visualStage === 'ripping'
              ? 'card-peeking'
              : visualStage === 'emerging'
                ? `card-emerging hb-${heartbeatCount}`
                : visualStage === 'flipping'
                  ? 'card-flipping'
                  : visualStage === 'revealed'
                    ? 'card-revealed'
                    : 'card-hidden'
          }`}
          onClick={(e) => {
            e.stopPropagation();
            if (visualStage === 'emerging' && canAct) {
              executeFlipToReveal();
            }
          }}
        >
          <div
            className={`pack-card-3d ${
              visualStage === 'flipping' || visualStage === 'revealed'
                ? 'flipped'
                : visualStage === 'emerging' && heartbeatCount >= 2
                  ? 'winding-up'
                  : ''
            }`}
          >
            {/* Card Back (held prominently during emerging stage for maximum suspense!) */}
            <div className={`pack-card-face pack-card-back ${deckThemeClass}`}>
              <div className="pack-card-back-inner">
                <div className="pack-foil-sheen" />
                <CardEmblem kind={isLuck ? 'luck' : 'community'} size={86} />
                <div className="display-title" style={{ fontSize: 'calc(36 * var(--u))', color: '#FFF4DC' }}>
                  {isLuck ? 'SUERTE' : 'COMUNIDAD'}
                </div>
                <div className="pack-back-mystery">?</div>
              </div>
            </div>

            {/* Card Front (matches Tratópolis modular card art direction!) */}
            <div className="pack-card-face pack-card-front">
              <div
                className="action-card-header"
                style={{
                  background: isLuck
                    ? 'linear-gradient(135deg, #FFC933 0%, #F09318 100%)'
                    : 'linear-gradient(135deg, #9A3CFF 0%, #24CAFA 100%)',
                }}
              >
                <CardEmblem kind={isLuck ? 'luck' : 'community'} size={48} />
                <div style={{ minWidth: 0, flex: 1 }}>
                  <h3 className="action-card-title" style={{ fontSize: 'calc(34 * var(--u))' }}>
                    {packTitle}
                  </h3>
                  <span
                    className="pack-category-pill"
                    style={{ background: categoryInfo.color }}
                  >
                    {categoryInfo.label}
                  </span>
                </div>
              </div>

              <div className="action-card-body pack-revealed-body">
                {/* Big instant-read Dice Dreams hero badge */}
                <div className="pack-visual-hero">
                  {card.action === 'cash' && typeof card.amount === 'number' ? (
                    <div className={`pack-hero-badge ${card.amount >= 0 ? 'tone-gain' : 'tone-loss'}`}>
                      <span className="pack-hero-icon">{card.amount >= 0 ? '🪙' : '💸'}</span>
                      <span className="display-title pack-hero-num">
                        {card.amount >= 0 ? `+${card.amount} €` : `${card.amount} €`}
                      </span>
                    </div>
                  ) : card.action === 'repairs' ? (
                    <div className="pack-hero-badge tone-loss">
                      <span className="pack-hero-icon">🔧</span>
                      <span className="display-title pack-hero-num" style={{ fontSize: 'calc(30 * var(--u))' }}>
                        🏠 -{card.house ?? 25} € · 🏨 -{card.hotel ?? 100} €
                      </span>
                    </div>
                  ) : card.action === 'collect_each' ? (
                    <div className="pack-hero-badge tone-gain">
                      <span className="pack-hero-icon">🎂</span>
                      <span className="display-title pack-hero-num">+{card.amount ?? 10} € × jug.</span>
                    </div>
                  ) : card.action === 'jail' ? (
                    <div className="pack-hero-badge tone-loss">
                      <span className="pack-hero-icon">🔒</span>
                      <span className="display-title pack-hero-num">¡A PRISIÓN!</span>
                    </div>
                  ) : card.action === 'jail_card' ? (
                    <div className="pack-hero-badge tone-gold">
                      <span className="pack-hero-icon">🎟️</span>
                      <span className="display-title pack-hero-num">¡PASE GRATIS!</span>
                    </div>
                  ) : card.action === 'choice_chance' ? (
                    <div className="pack-hero-badge tone-gold">
                      <span className="pack-hero-icon">⚡</span>
                      <span className="display-title pack-hero-num">¡ELIGE!</span>
                    </div>
                  ) : (
                    <div className="pack-hero-badge tone-move">
                      <span className="pack-hero-icon">
                        {card.action === 'back' || card.action === 'back_to' ? '⏪' : '🚀'}
                      </span>
                      <span className="display-title pack-hero-num">
                        {card.action === 'back' ? `-${card.steps ?? 3} CASILLAS` : '¡VIAJE!'}
                      </span>
                    </div>
                  )}
                </div>

                <p className="pack-card-copy">{card.text}</p>

                <div className={`pack-card-actions ${showActions ? 'visible' : ''}`}>
                  {card.action === 'choice_chance' ? (
                    <div className="choice-row choice-row-2">
                      <button
                        type="button"
                        disabled={!canAct || !showActions}
                        className="toy-btn toy-btn-coral"
                        style={{ fontSize: 'calc(25 * var(--u))' }}
                        onClick={() => onResolveCard('pay_fine')}
                      >
                        Multa 10 €
                      </button>
                      <button
                        type="button"
                        disabled={!canAct || !showActions}
                        className="toy-btn toy-btn-gold"
                        style={{ fontSize: 'calc(25 * var(--u))' }}
                        onClick={() => onResolveCard('draw_luck')}
                      >
                        Sacar Suerte
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={!canAct || !showActions}
                      className="toy-btn toy-btn-purple"
                      onClick={() => onResolveCard()}
                    >
                      {canAct ? 'Continuar' : `Turno de ${ownerName}`}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Interactive Glossy Foil Booster Pack */}
        <div
          ref={packRef}
          role="button"
          tabIndex={canOpenNow ? 0 : -1}
          aria-label={`Abrir sobre de ${packTitle}`}
          className={`booster-pack ${deckThemeClass} ${
            visualStage === 'idle'
              ? 'pack-idle'
              : visualStage === 'charging'
                ? 'pack-charging'
                : visualStage === 'ripping'
                  ? 'pack-ripping'
                  : 'pack-dismissed'
          } ${tearProgress > 0.04 && visualStage === 'idle' ? 'pack-tearing' : ''}`}
          onClick={(e) => e.stopPropagation()}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
          onKeyDown={(e) => {
            if ((e.key === 'Enter' || e.key === ' ') && canOpenNow) {
              e.preventDefault();
              startOpenSequence(1, true, false);
            }
          }}
        >
          {/* Top Rip-Off Foil Flap (stays sealed while charging, rips off on ripping!) */}
          <div
            className={`pack-top-flap ${
              visualStage === 'ripping' ||
              visualStage === 'emerging' ||
              visualStage === 'flipping' ||
              visualStage === 'revealed'
                ? ripDirection > 0
                  ? 'ripped-right'
                  : 'ripped-left'
                : ''
            }`}
            style={
              visualStage === 'idle' && tearProgress > 0
                ? {
                    transform: `translateY(${-tearProgress * 12}px) rotate(${-tearProgress * 10}deg)`,
                  }
                : undefined
            }
          >
            <FoilCrimpSvg
              position="top"
              fill={isLuck ? '#F79D1E' : '#6A1AD9'}
              highlight="#FFFFFF"
              stroke={isLuck ? '#9A4A06' : '#320B6E'}
            />
            <div className="pack-flap-strip">
              <div className="pack-foil-sheen" />
            </div>
          </div>

          {/* Perforation Tear Seam + Glowing Tension Beam */}
          <div className="pack-tear-seam" aria-hidden="true">
            <div className="pack-tear-dots" />
            {(visualStage === 'charging' || visualStage === 'ripping') && (
              <div className={`pack-seam-energy ${visualStage === 'ripping' ? 'seam-open' : ''}`} />
            )}
            {visualStage === 'idle' && canOpenNow && (
              <div
                className="pack-tear-spark"
                style={{
                  left: `${Math.min(96, Math.max(4, tearProgress * 100))}%`,
                  opacity: tearProgress > 0.02 ? 1 : 0.72,
                }}
              />
            )}
          </div>

          {/* Main Plump Foil Body */}
          <div className="pack-body">
            <div className="pack-body-gloss-left" />
            <div className="pack-body-gloss-right" />
            <div className="pack-foil-sheen" />
            <div className="pack-medallion-wrap">
              <FourStarMedallion isLuck={isLuck} />
            </div>
            <div className="pack-body-label">
              {isLuck ? 'TARJETA DE SUERTE' : 'CAJA DE COMUNIDAD'}
            </div>
          </div>

          {/* Bottom Crimped Foil Edge */}
          <FoilCrimpSvg
            position="bottom"
            fill={isLuck ? '#D97706' : '#5211B5'}
            highlight="#FFFFFF"
            stroke={isLuck ? '#9A4A06' : '#320B6E'}
          />
        </div>
      </div>

      {/* Bottom Interactive Prompt / Suspense Caption */}
      <div
        className={`pack-prompt-footer ${
          visualStage === 'flipping' || visualStage === 'revealed' ? 'hidden' : ''
        }`}
      >
        {visualStage === 'idle' ? (
          canOpenNow ? (
            <>
              <div className="pack-prompt-main">Toca o desliza para abrir</div>
              <div className="pack-prompt-sub">Rasga el sobre por arriba o tócalo</div>
            </>
          ) : (
            <div className="pack-prompt-main">Esperando a {ownerName}…</div>
          )
        ) : (
          <div className="pack-prompt-main pack-prompt-suspense">
            {visualStage === 'charging' ? 'Abriendo sobre…' : '¿Qué tocará…?'}
          </div>
        )}
      </div>
    </div>
  );
};
