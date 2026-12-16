import React, { useEffect, useRef, useState } from 'react';
import { getCityData } from '../../data';
import { calculateNetWorth, type GameState } from '../../engine';
import { playChestOpenSfx, playMinigameHitSfx } from '../../audio/sfx';
import { triggerHaptic } from '../../audio/haptics';
import { CardEmblem } from './Emblems';

interface TaxMinigameProps {
  state: GameState;
  canAct: boolean;
  onResolveTax: (mode: 'fixed' | 'percent' | 'minigame', tier?: 'gold' | 'silver' | 'full') => void;
}

/**
 * 3-second Dice Dreams style timing bar minigame for Tax tiles:
 * Hit the golden center -> 0 € tax + 50 € refund!
 * Hit the mint/cyan zone -> 50% discount!
 * Outer coral zone -> 100% tax (still fills the Parking Pot!).
 */
export const TaxMinigameModal: React.FC<TaxMinigameProps> = ({ state, canAct, onResolveTax }) => {
  const city = getCityData(state.cityId);
  const tileIndex = state.pendingTaxTile;
  const tile = tileIndex !== null ? city.tiles[tileIndex] : null;
  const currentPlayer = state.players[state.currentPlayerIndex];

  const [needlePos, setNeedlePos] = useState(0.5); // 0..1
  const [lockedTier, setLockedTier] = useState<'gold' | 'silver' | 'full' | null>(null);
  const needleRef = useRef(0.5);
  const resolvedRef = useRef(false);

  useEffect(() => {
    if (lockedTier !== null) return;
    let raf = 0;
    const startMs = performance.now();
    const tick = (now: number) => {
      const elapsedSec = (now - startMs) / 1000;
      // Snappy oscillating pendulum (~1.35s full sweep)
      const pos = 0.5 + 0.48 * Math.sin(elapsedSec * 4.55);
      needleRef.current = pos;
      setNeedlePos(pos);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [lockedTier]);

  if (!tile) return null;

  const baseTax = tile.amount ?? 200;
  const halfTax = Math.round(baseTax * 0.5);
  const netWorth = calculateNetWorth(state, currentPlayer.id, city);
  const percentAmt = Math.floor(netWorth * 0.1);

  const handleStop = () => {
    if (!canAct || lockedTier !== null || resolvedRef.current) return;
    resolvedRef.current = true;
    const dist = Math.abs(needleRef.current - 0.5);
    const tier: 'gold' | 'silver' | 'full' =
      dist <= 0.105 ? 'gold' : dist <= 0.275 ? 'silver' : 'full';
    setLockedTier(tier);
    playMinigameHitSfx(tier);
    triggerHaptic(tier === 'gold' ? 'victory' : tier === 'silver' ? 'success' : 'warning');

    window.setTimeout(() => {
      onResolveTax('minigame', tier);
    }, 920);
  };

  const resultCopy =
    lockedTier === 'gold'
      ? { label: '¡DEVOLUCIÓN +50 €!', sub: '¡Te libras del impuesto!', cls: 'tier-gold' }
      : lockedTier === 'silver'
        ? { label: `¡MITAD! -${halfTax} €`, sub: '¡50 % de descuento!', cls: 'tier-silver' }
        : lockedTier === 'full'
          ? { label: `-${baseTax} €`, sub: 'Al bote de Aparcamiento', cls: 'tier-full' }
          : null;

  return (
    <div className="card-sheet-backdrop">
      <div className="action-card minigame-card">
        <div
          className="action-card-header"
          style={{ background: 'linear-gradient(135deg, #FF7A38 0%, #FF4B78 100%)' }}
        >
          <CardEmblem kind={tile.card_type ?? 'municipal_tax'} size={46} />
          <div style={{ minWidth: 0, flex: 1 }}>
            <h3 className="action-card-title" style={{ fontSize: 'calc(32 * var(--u))' }}>
              {tile.name}
            </h3>
            <div className="mg-sub-pill">¡Para la aguja en el oro!</div>
          </div>
          <div className="visual-price-badge" style={{ background: '#FFF4DC', color: '#C82D59' }}>
            {baseTax} €
          </div>
        </div>

        <div className="action-card-body mg-body">
          {/* Visual tier legend pills — zero paragraphs */}
          <div className="mg-tier-legend">
            <span className="mg-leg-pill leg-full">-{baseTax} €</span>
            <span className="mg-leg-pill leg-silver">-{halfTax} €</span>
            <span className="mg-leg-pill leg-gold">★ +50 €</span>
            <span className="mg-leg-pill leg-silver">-{halfTax} €</span>
            <span className="mg-leg-pill leg-full">-{baseTax} €</span>
          </div>

          {/* 60fps oscillating Dice-Dreams timing bar */}
          <div className={`tax-meter-track ${lockedTier ? `locked-${lockedTier}` : ''}`}>
            <div className="tax-zone tax-zone-full" />
            <div className="tax-zone tax-zone-silver" />
            <div className="tax-zone tax-zone-gold">
              <span className="tax-gold-star">★</span>
            </div>
            <div
              className={`tax-meter-needle ${lockedTier ? 'needle-stopped' : ''}`}
              style={{ left: `${needlePos * 100}%` }}
            />
          </div>

          {resultCopy ? (
            <div className={`mg-result-burst ${resultCopy.cls}`}>
              <div className="display-title mg-result-main">{resultCopy.label}</div>
              <div className="mg-result-sub">{resultCopy.sub}</div>
            </div>
          ) : (
            <div className="mg-actions-stack">
              <button
                type="button"
                disabled={!canAct}
                className="toy-btn toy-btn-gold toy-btn-hero-roll mg-stop-btn"
                onClick={handleStop}
              >
                {canAct ? '⚡ ¡PARAR AHORA!' : `Turno de ${currentPlayer.name}…`}
              </button>
              {tile.tax_choice && canAct && (
                <button
                  type="button"
                  className="mg-classic-link"
                  onClick={() => onResolveTax('percent')}
                >
                  O pagar 10 % seguro ({percentAmt} €)
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

interface BonusChestProps {
  state: GameState;
  canAct: boolean;
  onPickChest: (chestIndex: 0 | 1 | 2) => void;
}

const ChestIllustration: React.FC<{ opened: boolean; highlight: boolean }> = ({
  opened,
  highlight,
}) => (
  <svg viewBox="0 0 110 96" className={`chest-svg ${opened ? 'is-open' : ''} ${highlight ? 'is-win' : ''}`}>
    <defs>
      <linearGradient id="chestWood" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#F59B42" />
        <stop offset="100%" stopColor="#B8531E" />
      </linearGradient>
      <linearGradient id="chestGold" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#FFF099" />
        <stop offset="50%" stopColor="#FFD34E" />
        <stop offset="100%" stopColor="#E69A10" />
      </linearGradient>
    </defs>
    {/* Ground shadow */}
    <ellipse cx="55" cy="86" rx="38" ry="8" fill="rgba(48,36,82,0.22)" />
    {/* Lid */}
    <g transform={opened ? 'translate(0 -16) rotate(-14 55 44)' : ''}>
      <path
        d="M18 44 Q18 18 55 18 Q92 18 92 44 Z"
        fill="url(#chestWood)"
        stroke="#4D2411"
        strokeWidth="4"
      />
      <rect x="47" y="18" width="16" height="26" rx="4" fill="url(#chestGold)" stroke="#6B3C05" strokeWidth="2.5" />
    </g>
    {/* Glowing coins peeking when opened */}
    {opened && (
      <g>
        <circle cx="42" cy="44" r="9" fill="#FFD34E" stroke="#C77B08" strokeWidth="2.5" />
        <circle cx="55" cy="39" r="11" fill="#FFF08A" stroke="#C77B08" strokeWidth="2.5" />
        <circle cx="68" cy="44" r="9" fill="#FFD34E" stroke="#C77B08" strokeWidth="2.5" />
      </g>
    )}
    {/* Base box */}
    <rect
      x="16"
      y="44"
      width="78"
      height="38"
      rx="10"
      fill="url(#chestWood)"
      stroke="#4D2411"
      strokeWidth="4"
    />
    {/* Gold trim band & lock */}
    <rect x="16" y="44" width="78" height="10" rx="3" fill="url(#chestGold)" stroke="#6B3C05" strokeWidth="2.5" />
    <rect x="46" y="43" width="18" height="19" rx="5" fill="url(#chestGold)" stroke="#6B3C05" strokeWidth="3" />
    <circle cx="55" cy="52" r="3.5" fill="#4D2411" />
  </svg>
);

/**
 * 3-second Dice Dreams style Treasure Chest pick when landing on Salida or an owned Station/Utility.
 */
export const BonusChestModal: React.FC<BonusChestProps> = ({ state, canAct, onPickChest }) => {
  const chest = state.pendingChest;
  const [picked, setPicked] = useState<0 | 1 | 2 | null>(null);
  const resolvedRef = useRef(false);

  if (!chest) return null;

  const owner = state.players.find((p) => p.id === chest.playerId);

  const handleChoose = (idx: 0 | 1 | 2) => {
    if (!canAct || picked !== null || resolvedRef.current) return;
    resolvedRef.current = true;
    setPicked(idx);
    playChestOpenSfx();
    triggerHaptic('victory');
    window.setTimeout(() => {
      onPickChest(idx);
    }, 980);
  };

  return (
    <div className="card-sheet-backdrop">
      <div className="action-card minigame-card chest-modal-card">
        <div
          className="action-card-header"
          style={{ background: 'linear-gradient(135deg, #FFC933 0%, #FF8C24 100%)' }}
        >
          <CardEmblem kind="luck" size={46} />
          <div style={{ minWidth: 0, flex: 1 }}>
            <h3 className="action-card-title" style={{ fontSize: 'calc(32 * var(--u))' }}>
              {chest.title}
            </h3>
            <div className="mg-sub-pill">
              {canAct ? '¡Toca 1 cofre para abrirlo!' : `${owner?.name ?? 'Jugador'} elige un cofre…`}
            </div>
          </div>
        </div>

        <div className="action-card-body mg-body">
          <div className="chest-grid">
            {([0, 1, 2] as const).map((idx) => {
              const isPicked = picked === idx;
              const isRevealed = picked !== null;
              const prize = chest.prizes[idx];
              return (
                <button
                  key={idx}
                  type="button"
                  disabled={!canAct || isRevealed}
                  className={`chest-slot ${isPicked ? 'picked' : isRevealed ? 'unpicked' : 'bouncing'}`}
                  style={{ animationDelay: `${idx * 0.16}s` }}
                  onClick={() => handleChoose(idx)}
                >
                  <ChestIllustration opened={isRevealed} highlight={isPicked} />
                  {isRevealed ? (
                    <span className={`chest-prize-tag ${isPicked ? 'won' : ''}`}>+{prize} €</span>
                  ) : (
                    <span className="chest-tap-pill">?</span>
                  )}
                </button>
              );
            })}
          </div>

          {picked !== null && (
            <div className="mg-result-burst tier-gold">
              <div className="display-title mg-result-main">
                ¡+{chest.prizes[picked]} €!
              </div>
              <div className="mg-result-sub">¡Tesoro conseguido!</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
