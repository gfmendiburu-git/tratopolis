import React from 'react';
import { getCityData } from '../../data';
import { getGroupTiles, type GameState } from '../../engine';
import { CardEmblem } from './Emblems';
import { BonusChestModal, TaxMinigameModal } from './MinigameModals';

interface Props {
  state: GameState;
  canAct: boolean;
  onBuy: () => void;
  onStartAuction: () => void;
  onChooseTax: (mode: 'fixed' | 'percent' | 'minigame', tier?: 'gold' | 'silver' | 'full') => void;
  onPickChest: (chestIndex: 0 | 1 | 2) => void;
  onResolveMortgageTransfer: (tileIndex: number, unmortgageNow: boolean) => void;
  onRematch?: () => void;
  onExitGameOver: () => void;
}

const CONFETTI_PIECES = Array.from({ length: 22 }, (_, i) => ({
  id: i,
  left: `${(i * 4.6 + (i % 3) * 1.8) % 98}%`,
  delay: `${(i % 7) * 0.24}s`,
  duration: `${2.2 + (i % 5) * 0.35}s`,
  color: ['#FFD34E', '#FF4B78', '#24CAFA', '#8B2DF5', '#2AD8A8'][i % 5],
}));

export const ActionCardSheet: React.FC<Props> = ({
  state,
  canAct,
  onBuy,
  onStartAuction,
  onChooseTax,
  onPickChest,
  onResolveMortgageTransfer,
  onRematch,
  onExitGameOver,
}) => {
  const city = getCityData(state.cityId);
  const currentPlayer = state.players[state.currentPlayerIndex];

  // 1. Unowned property purchase / auction decision — ultra-visual, minimal-text Dice Dreams layout
  if (state.phase === 'buy_decision' && state.pendingBuyTile !== null) {
    const tile = city.tiles[state.pendingBuyTile];
    const headerColor = tile.group ? city.group_colors[tile.group] : '#8B2DF5';
    const price = tile.price ?? 0;
    const canAfford = currentPlayer.cash >= price;
    const titleFontSize = tile.name.length > 20 ? 'calc(28 * var(--u))' : 'calc(34 * var(--u))';

    // Visual group dots (● ● ○) instead of long text paragraphs
    const groupTiles = tile.group ? getGroupTiles(city, tile.group) : [];
    let mine = 0;
    let others = 0;
    for (const gt of groupTiles) {
      const ownerId = state.properties[gt.index]?.ownerId;
      if (!ownerId) continue;
      if (ownerId === currentPlayer.id) mine += 1;
      else others += 1;
    }
    const completesGroup = groupTiles.length > 0 && mine === groupTiles.length - 1 && others === 0;

    return (
      <div className="card-sheet-backdrop">
        <div className="action-card visual-buy-card">
          <div className="action-card-header" style={{ background: headerColor }}>
            <CardEmblem kind={tile.card_type ?? 'street'} size={46} />
            <div style={{ minWidth: 0, flex: 1 }}>
              <h3 className="action-card-title" style={{ fontSize: titleFontSize }}>
                {tile.name}
              </h3>
            </div>
            <div className="visual-price-badge">{price} €</div>
          </div>

          <div className="action-card-body">
            {/* Visual Group Progress Dots */}
            {groupTiles.length > 0 && (
              <div className={`visual-group-row ${completesGroup ? 'completes-group' : ''}`}>
                <div className="visual-group-dots">
                  {groupTiles.map((gt) => {
                    const ownerId = state.properties[gt.index]?.ownerId;
                    const isThis = gt.index === tile.index;
                    const isMine = ownerId === currentPlayer.id;
                    const isOther = Boolean(ownerId && !isMine);
                    return (
                      <span
                        key={gt.index}
                        className={`vg-dot ${isMine ? 'mine' : isThis ? 'target' : isOther ? 'other' : 'free'}`}
                        style={{
                          background: isMine ? headerColor : isOther ? '#8B7BA8' : '#FFFFFF',
                          borderColor: headerColor,
                        }}
                      >
                        {isMine ? '✓' : isThis ? '+' : isOther ? '•' : ''}
                      </span>
                    );
                  })}
                </div>
                <span className="vg-label">
                  {completesGroup
                    ? '★ ¡COMPLETA GRUPO!'
                    : `${mine}/${groupTiles.length} tuyas`}
                </span>
              </div>
            )}

            {/* Ultra-visual stat pills (scannable in 0.5 seconds!) */}
            {tile.group === 'rail' ? (
              <div className="visual-stat-grid cols-4">
                {[25, 50, 100, 200].map((rent, idx) => (
                  <div key={rent} className="visual-stat-tile">
                    <span className="vst-icon">{'🚂'.repeat(Math.min(2, idx + 1))}</span>
                    <span className="vst-label">{idx + 1} est.</span>
                    <span className="vst-val">{rent} €</span>
                  </div>
                ))}
              </div>
            ) : tile.group === 'utility' ? (
              <div className="visual-stat-grid cols-2">
                <div className="visual-stat-tile">
                  <span className="vst-icon">🎲</span>
                  <span className="vst-label">1 compañía</span>
                  <span className="vst-val">4× dados</span>
                </div>
                <div className="visual-stat-tile highlight">
                  <span className="vst-icon">⚡🎲</span>
                  <span className="vst-label">Ambas</span>
                  <span className="vst-val">10× dados</span>
                </div>
              </div>
            ) : (
              <>
                <div className="visual-stat-grid cols-3">
                  <div className="visual-stat-tile">
                    <span className="vst-icon">🏷️</span>
                    <span className="vst-label">Alquiler</span>
                    <span className="vst-val">{tile.rents?.[0]} €</span>
                  </div>
                  <div className="visual-stat-tile">
                    <span className="vst-icon">🏠</span>
                    <span className="vst-label">Casas</span>
                    <span className="vst-val">
                      {tile.rents?.[1]}–{tile.rents?.[4]} €
                    </span>
                  </div>
                  <div className="visual-stat-tile highlight">
                    <span className="vst-icon">🏨</span>
                    <span className="vst-label">Hotel</span>
                    <span className="vst-val">{tile.rents?.[5]} €</span>
                  </div>
                </div>
                <div className="visual-meta-strip">
                  <span>🏗️ Casa: {tile.build_cost} €</span>
                  <span>🏦 Hipoteca: {tile.mortgage} €</span>
                </div>
              </>
            )}

            <div className="choice-row choice-row-2">
              <button
                type="button"
                disabled={!canAct || !canAfford}
                className="toy-btn toy-btn-mint"
                style={{ fontSize: 'calc(27 * var(--u))' }}
                onClick={onBuy}
              >
                🪙 {price} €
              </button>
              <button
                type="button"
                disabled={!canAct}
                className="toy-btn toy-btn-coral"
                style={{ fontSize: 'calc(27 * var(--u))' }}
                onClick={onStartAuction}
              >
                🔨 Subastar
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 2. Interactive 3-second Tax Timing Minigame (for both Impuesto municipal & patrimonio)
  if (state.phase === 'tax_choice' && state.pendingTaxTile !== null) {
    return (
      <TaxMinigameModal
        key={`tax_${state.turnNumber}_${state.pendingTaxTile}_${state.seq}`}
        state={state}
        canAct={canAct}
        onResolveTax={onChooseTax}
      />
    );
  }

  // 2b. 3-Chest Treasure Pick Minigame (on Salida or owned Station/Utility)
  if (state.phase === 'bonus_chest' && state.pendingChest) {
    return (
      <BonusChestModal
        key={`chest_${state.turnNumber}_${state.pendingChest.tileIndex}_${state.seq}`}
        state={state}
        canAct={canAct}
        onPickChest={onPickChest}
      />
    );
  }

  // 3. Luck / Community card reveal is handled seamlessly inside CardPackModal

  // 4. Inherited / Traded Mortgage Transfer Interest Choice
  if (state.phase === 'mortgage_transfer' && state.mortgageTransfers.length > 0) {
    const item = state.mortgageTransfers[0];
    const tile = city.tiles[item.tileIndex];
    const recipient = state.players.find((p) => p.id === item.recipientId);
    const canUnmortgage = (recipient?.cash ?? 0) >= item.unmortgageCost;

    return (
      <div className="card-sheet-backdrop">
        <div className="action-card">
          <div className="action-card-header" style={{ background: '#5A527A' }}>
            <CardEmblem kind="municipal_tax" size={44} />
            <h3 className="action-card-title" style={{ fontSize: 'calc(30 * var(--u))' }}>
              Hipoteca recibida · {tile.name}
            </h3>
          </div>
          <div className="action-card-body">
            <p style={{ margin: 0, fontWeight: 700, fontSize: 'calc(23 * var(--u))' }}>
              {recipient?.name}: paga el 10 % de interés ({item.interestCost} €) y decide si la levantas ahora.
            </p>
            <div className="choice-row choice-row-2">
              <button
                type="button"
                disabled={!canAct}
                className="toy-btn toy-btn-purple"
                style={{ fontSize: 'calc(23 * var(--u))' }}
                onClick={() => onResolveMortgageTransfer(item.tileIndex, false)}
              >
                Mantener ({item.interestCost} €)
              </button>
              <button
                type="button"
                disabled={!canAct || !canUnmortgage}
                className="toy-btn toy-btn-mint"
                style={{ fontSize: 'calc(23 * var(--u))' }}
                onClick={() => onResolveMortgageTransfer(item.tileIndex, true)}
              >
                Levantar ({item.unmortgageCost} €)
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 5. Celebratory Victory Podium & Rematch
  if (state.phase === 'game_over' && state.gameOver) {
    const { isTie, winnerIds, standings, reason } = state.gameOver;
    const winners = winnerIds
      .map((id) => state.players.find((p) => p.id === id)?.name ?? id)
      .join(' y ');
    const medals = ['🥇', '🥈', '🥉', '4º'];

    return (
      <div className="card-sheet-backdrop victory-backdrop" style={{ justifyContent: 'center' }}>
        <div className="victory-confetti-layer" aria-hidden="true">
          {CONFETTI_PIECES.map((c) => (
            <span
              key={c.id}
              className="victory-confetti-piece"
              style={{
                left: c.left,
                background: c.color,
                animationDelay: c.delay,
                animationDuration: c.duration,
              }}
            />
          ))}
        </div>

        <div className="action-card victory-card">
          <div className="action-card-header victory-header">
            <div className="victory-crown-badge" aria-hidden="true">
              👑
            </div>
            <div>
              <h3 className="action-card-title" style={{ fontSize: 'calc(38 * var(--u))' }}>
                {isTie ? '¡EMPATE FINAL!' : '¡VICTORIA!'}
              </h3>
              <div style={{ fontWeight: 800, fontSize: 'calc(21 * var(--u))', opacity: 0.94 }}>
                {reason === 'time_limit' ? 'Fin por límite de tiempo' : 'Último jugador en pie'}
              </div>
            </div>
          </div>
          <div className="action-card-body">
            <div className="victory-winner-banner">
              {isTie ? `Ganadores: ${winners}` : `¡${winners} domina ${city.name}!`}
            </div>

            <div className="victory-standings">
              {standings.map((s, idx) => (
                <div
                  key={s.playerId}
                  className={`victory-standing-row ${idx === 0 ? 'is-champion' : ''}`}
                >
                  <span className="victory-medal">{medals[idx] ?? `#${idx + 1}`}</span>
                  <span className="victory-player-name">
                    {s.name} {s.bankrupt ? '(Quiebra)' : ''}
                  </span>
                  <span className="victory-networth">{s.netWorth} €</span>
                </div>
              ))}
            </div>

            <div className={onRematch ? 'choice-row choice-row-2' : ''}>
              {onRematch && (
                <button type="button" className="toy-btn toy-btn-gold" onClick={onRematch}>
                  ¡Revancha!
                </button>
              )}
              <button
                type="button"
                className="toy-btn toy-btn-purple"
                style={onRematch ? undefined : { width: '100%' }}
                onClick={onExitGameOver}
              >
                Inicio
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return null;
};
