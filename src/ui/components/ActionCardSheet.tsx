import React from 'react';
import { getCityData } from '../../data';
import type { PropertyGroupId } from '../../data/types';
import { calculateNetWorth, getGroupTiles, type GameState } from '../../engine';
import { CardEmblem } from './Emblems';

const GROUP_LABELS: Record<PropertyGroupId, string> = {
  coral: 'Coral',
  mint: 'Menta',
  pink: 'Rosa',
  orange: 'Naranja',
  red: 'Rojo',
  gold: 'Dorado',
  green: 'Verde',
  blue: 'Azul',
  rail: 'Estaciones',
  utility: 'Compañías',
};

interface Props {
  state: GameState;
  canAct: boolean;
  onBuy: () => void;
  onStartAuction: () => void;
  onChooseTax: (mode: 'fixed' | 'percent') => void;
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
  onResolveMortgageTransfer,
  onRematch,
  onExitGameOver,
}) => {
  const city = getCityData(state.cityId);
  const currentPlayer = state.players[state.currentPlayerIndex];

  // 1. Unowned property purchase / auction decision
  if (state.phase === 'buy_decision' && state.pendingBuyTile !== null) {
    const tile = city.tiles[state.pendingBuyTile];
    const headerColor = tile.group ? city.group_colors[tile.group] : '#8B2DF5';
    const price = tile.price ?? 0;
    const canAfford = currentPlayer.cash >= price;
    const titleFontSize = tile.name.length > 20 ? 'calc(30 * var(--u))' : 'calc(36 * var(--u))';

    // Tactical group ownership breakdown for quick buy/auction decisions
    let groupSummaryText = '';
    let completesGroup = false;
    if (tile.group) {
      const groupTiles = getGroupTiles(city, tile.group);
      const total = groupTiles.length;
      let mine = 0;
      const otherCounts = new Map<string, number>();
      for (const gt of groupTiles) {
        const ownerId = state.properties[gt.index]?.ownerId;
        if (!ownerId) continue;
        if (ownerId === currentPlayer.id) {
          mine += 1;
        } else {
          otherCounts.set(ownerId, (otherCounts.get(ownerId) ?? 0) + 1);
        }
      }
      const label = GROUP_LABELS[tile.group];
      if (mine === total - 1 && otherCounts.size === 0) {
        completesGroup = true;
        groupSummaryText = `★ ¡Completa el grupo ${label} (${total}/${total})!`;
      } else {
        const parts: string[] = [`Tienes ${mine}/${total}`];
        for (const [oid, count] of otherCounts.entries()) {
          const otherName = state.players.find((p) => p.id === oid)?.name ?? 'Rival';
          parts.push(`${otherName}: ${count}/${total}`);
        }
        groupSummaryText = `${label} · ${parts.join(' · ')}`;
      }
    }

    return (
      <div className="card-sheet-backdrop">
        <div className="action-card">
          <div className="action-card-header" style={{ background: headerColor }}>
            <CardEmblem kind={tile.card_type ?? 'street'} size={44} />
            <div style={{ minWidth: 0, flex: 1 }}>
              <h3 className="action-card-title" style={{ fontSize: titleFontSize }}>
                {tile.name}
              </h3>
              <div style={{ fontWeight: 800, fontSize: 'calc(23 * var(--u))', opacity: 0.95 }}>
                Precio: {price} €
              </div>
            </div>
          </div>

          <div className="action-card-body">
            {groupSummaryText && (
              <div className={`buy-group-banner ${completesGroup ? 'completes-group' : ''}`}>
                {groupSummaryText}
              </div>
            )}

            {tile.group === 'rail' ? (
              <div className="rent-table">
                <span>1 estación</span><span>25 €</span>
                <span>2 estaciones</span><span>50 €</span>
                <span>3 estaciones</span><span>100 €</span>
                <span>4 estaciones</span><span>200 €</span>
                <span>Valor hipoteca</span><span>{tile.mortgage} €</span>
              </div>
            ) : tile.group === 'utility' ? (
              <div className="rent-table">
                <span>1 compañía</span><span>4 × dados</span>
                <span>Ambas compañías</span><span>10 × dados</span>
                <span>Valor hipoteca</span><span>{tile.mortgage} €</span>
              </div>
            ) : (
              <div className="rent-table">
                <span>Alquiler base</span><span>{tile.rents?.[0]} €</span>
                <span>Grupo completo</span><span>{(tile.rents?.[0] ?? 0) * 2} €</span>
                <span>1 / 2 / 3 casas</span>
                <span>{tile.rents?.[1]} / {tile.rents?.[2]} / {tile.rents?.[3]} €</span>
                <span>4 casas / Hotel</span>
                <span>{tile.rents?.[4]} / {tile.rents?.[5]} €</span>
                <span>Coste edificio / Hipoteca</span>
                <span>{tile.build_cost} € / {tile.mortgage} €</span>
              </div>
            )}

            <div className="choice-row choice-row-2">
              <button
                type="button"
                disabled={!canAct || !canAfford}
                className="toy-btn toy-btn-mint"
                style={{ fontSize: 'calc(27 * var(--u))' }}
                onClick={onBuy}
              >
                Comprar ({price} €)
              </button>
              <button
                type="button"
                disabled={!canAct}
                className="toy-btn toy-btn-coral"
                style={{ fontSize: 'calc(27 * var(--u))' }}
                onClick={onStartAuction}
              >
                Subastar
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 2. Municipal Tax choice (200 € vs 10% net worth)
  if (state.phase === 'tax_choice' && state.pendingTaxTile !== null) {
    const tile = city.tiles[state.pendingTaxTile];
    const fixedAmt = tile.amount ?? 200;
    const netWorth = calculateNetWorth(state, currentPlayer.id, city);
    const percentAmt = Math.floor(netWorth * 0.1);

    return (
      <div className="card-sheet-backdrop">
        <div className="action-card">
          <div className="action-card-header" style={{ background: '#8B2DF5' }}>
            <CardEmblem kind="municipal_tax" size={44} />
            <h3 className="action-card-title" style={{ fontSize: 'calc(34 * var(--u))' }}>
              {tile.name}
            </h3>
          </div>
          <div className="action-card-body">
            <p style={{ margin: 0, fontWeight: 700, fontSize: 'calc(24 * var(--u))', color: 'var(--plum)' }}>
              {tile.description}
            </p>
            <div style={{ fontWeight: 800, fontSize: 'calc(22 * var(--u))', color: 'var(--plum-muted)' }}>
              Tu patrimonio actual: {netWorth} €
            </div>
            <div className="choice-row choice-row-2">
              <button
                type="button"
                disabled={!canAct}
                className="toy-btn toy-btn-purple"
                style={{ fontSize: 'calc(26 * var(--u))' }}
                onClick={() => onChooseTax('fixed')}
              >
                Pagar {fixedAmt} €
              </button>
              <button
                type="button"
                disabled={!canAct}
                className="toy-btn toy-btn-cyan"
                style={{ fontSize: 'calc(26 * var(--u))' }}
                onClick={() => onChooseTax('percent')}
              >
                10 % ({percentAmt} €)
              </button>
            </div>
          </div>
        </div>
      </div>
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
