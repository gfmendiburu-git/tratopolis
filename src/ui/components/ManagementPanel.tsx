import React, { useLayoutEffect, useRef, useState } from 'react';
import { getCityData } from '../../data';
import {
  calculateMaxLiquidableCash,
  calculateRent,
  canBuildOnTile,
  canMortgageTile,
  canPlayerManageProperties,
  canSellBuildingOnTile,
  canUnmortgageTile,
  getPlayerProperties,
  type GameState,
} from '../../engine';

interface Props {
  state: GameState;
  mode: 'offline' | 'lan_host' | 'lan_client';
  localPlayerId: string;
  onClose: () => void;
  onOpenTrade: (fromPlayerId: string) => void;
  onBuild: (actorId: string, tileIndex: number) => void;
  onSell: (actorId: string, tileIndex: number) => void;
  onMortgage: (actorId: string, tileIndex: number) => void;
  onUnmortgage: (actorId: string, tileIndex: number) => void;
  onPayDebt: (actorId: string) => void;
  onDeclareBankruptcy: (actorId: string) => void;
}

export const ManagementPanel: React.FC<Props> = ({
  state,
  mode,
  localPlayerId,
  onClose,
  onOpenTrade,
  onBuild,
  onSell,
  onMortgage,
  onUnmortgage,
  onPayDebt,
  onDeclareBankruptcy,
}) => {
  const city = getCityData(state.cityId);
  const activeTurnPlayer = state.players[state.currentPlayerIndex];
  const defaultSelectedId =
    mode === 'offline'
      ? state.phase === 'debt' && state.debt
        ? state.debt.debtorId
        : activeTurnPlayer.id
      : localPlayerId;

  const [selectedPlayerId, setSelectedPlayerId] = useState(defaultSelectedId);
  const effectivePlayerId = mode === 'offline' ? selectedPlayerId : localPlayerId;
  const player = state.players.find((p) => p.id === effectivePlayerId) ?? state.players[0];

  // Preserve vertical scroll offset strictly across property updates for the same player
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const savedScrollTopRef = useRef<number>(0);
  const lastOwnerRef = useRef<string>(player.id);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (lastOwnerRef.current === player.id) {
      el.scrollTop = savedScrollTopRef.current;
    } else {
      el.scrollTop = 0;
      savedScrollTopRef.current = 0;
      lastOwnerRef.current = player.id;
    }
  });

  const ownedProps = getPlayerProperties(state, player.id);
  const canManageNow = canPlayerManageProperties(state, player.id);
  const activeDebt = state.debt && state.debt.debtorId === player.id ? state.debt : null;
  const canPayDebtNow = activeDebt ? player.cash >= activeDebt.amount : false;
  const canBankruptNow = activeDebt
    ? calculateMaxLiquidableCash(state, player.id, city) < activeDebt.amount
    : false;
  const canTradeNow =
    canManageNow &&
    (state.phase === 'awaiting_roll' || state.phase === 'turn_end' || state.phase === 'debt');

  return (
    <div className="mgmt-overlay">
      <div className="mgmt-panel">
        {/* Fixed Header */}
        <div className="mgmt-header">
          <h2 className="display-title" style={{ margin: 0, fontSize: 'calc(36 * var(--u))', color: '#FFFFFF', textShadow: '0 3px 0 rgba(48,36,82,0.35)' }}>
            GESTIÓN
          </h2>
          <div style={{ display: 'flex', gap: 'calc(10 * var(--u))' }}>
            <button
              type="button"
              disabled={!canTradeNow}
              className="toy-btn toy-btn-gold toy-btn-compact"
              onClick={() => onOpenTrade(player.id)}
            >
              Negociar
            </button>
            <button
              type="button"
              className="toy-btn toy-btn-cream toy-btn-compact"
              onClick={onClose}
            >
              Volver
            </button>
          </div>
        </div>

        {/* Summary & Offline Player Switcher */}
        <div className="mgmt-summary">
          {mode === 'offline' && (
            <div style={{ display: 'flex', gap: 'calc(10 * var(--u))' }}>
              {state.players
                .filter((p) => !p.bankrupt)
                .map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`choice-pill ${p.id === player.id ? 'selected' : ''}`}
                    style={{ flex: 1, minHeight: 'calc(64 * var(--u))', fontSize: 'calc(22 * var(--u))' }}
                    onClick={() => setSelectedPlayerId(p.id)}
                  >
                    {p.name}
                  </button>
                ))}
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 'calc(12 * var(--u))' }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 800, fontSize: 'calc(26 * var(--u))', color: 'var(--plum)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {player.name}
              </div>
              <div style={{ fontWeight: 700, fontSize: 'calc(20 * var(--u))', color: 'var(--plum-muted)' }}>
                {ownedProps.length} propiedades · {player.jailCards.length} pases de prisión
              </div>
            </div>
            <div className="display-title" style={{ fontSize: 'calc(38 * var(--u))', color: 'var(--purple)', flexShrink: 0 }}>
              {player.cash} €
            </div>
          </div>

          {/* Debt alert shown ONLY when debt exists */}
          {activeDebt && (
            <div
              style={{
                padding: 'calc(14 * var(--u))',
                borderRadius: 'calc(20 * var(--u))',
                background: '#FFE4EC',
                border: 'calc(3 * var(--u)) solid var(--coral)',
                display: 'flex',
                flexDirection: 'column',
                gap: 'calc(10 * var(--u))',
              }}
            >
              <div style={{ fontWeight: 800, fontSize: 'calc(22 * var(--u))', color: '#9C183D' }}>
                Deuda pendiente: {activeDebt.amount} € — {activeDebt.reason}
              </div>
              <div className="choice-row choice-row-2">
                <button
                  type="button"
                  disabled={!canPayDebtNow}
                  className="toy-btn toy-btn-mint toy-btn-compact"
                  onClick={() => onPayDebt(player.id)}
                >
                  Pagar {activeDebt.amount} €
                </button>
                <button
                  type="button"
                  disabled={!canBankruptNow}
                  className="toy-btn toy-btn-coral toy-btn-compact"
                  onClick={() => onDeclareBankruptcy(player.id)}
                >
                  Quiebra
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Scrollable Property List */}
        <div
          ref={scrollRef}
          className="mgmt-scroll-body"
          onScroll={(e) => {
            savedScrollTopRef.current = e.currentTarget.scrollTop;
          }}
        >
          {ownedProps.length === 0 ? (
            <div
              style={{
                padding: 'calc(44 * var(--u)) calc(24 * var(--u))',
                borderRadius: 'calc(28 * var(--u))',
                background: 'rgba(255,255,255,0.85)',
                textAlign: 'center',
                display: 'flex',
                flexDirection: 'column',
                gap: 'calc(10 * var(--u))',
              }}
            >
              <div className="display-title" style={{ fontSize: 'calc(32 * var(--u))', color: 'var(--plum-muted)' }}>
                Sin propiedades todavía
              </div>
              <div style={{ fontWeight: 700, fontSize: 'calc(22 * var(--u))', color: 'var(--plum-muted)' }}>
                Compra calles, estaciones o compañías en el tablero o negocia con otros jugadores.
              </div>
            </div>
          ) : (
            ownedProps.map((prop) => {
              const tile = city.tiles[prop.tileIndex];
              const bandColor = tile.group ? city.group_colors[tile.group] : '#8B2DF5';
              const buildCheck = canBuildOnTile(state, city, player.id, prop.tileIndex);
              const sellCheck = canSellBuildingOnTile(state, city, player.id, prop.tileIndex);
              const mortCheck = canMortgageTile(state, city, player.id, prop.tileIndex);
              const unmortCheck = canUnmortgageTile(state, city, player.id, prop.tileIndex);
              const rentNow = calculateRent(state, city, prop.tileIndex, 7);

              const statusText = prop.mortgaged
                ? 'Hipotecada'
                : prop.level === 5
                  ? 'Hotel'
                  : prop.level > 0
                    ? `${prop.level} ${prop.level === 1 ? 'casa' : 'casas'}`
                    : 'Sin edificios';

              return (
                <div key={prop.tileIndex} className="prop-card">
                  <div className="prop-card-band" style={{ background: bandColor }} />
                  <div className="prop-card-inner">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 'calc(12 * var(--u))' }}>
                      <div
                        style={{
                          fontFamily: 'var(--font-display)',
                          fontSize: 'calc(28 * var(--u))',
                          lineHeight: 1.15,
                          color: 'var(--plum)',
                        }}
                      >
                        {tile.name}
                      </div>
                      <span
                        style={{
                          flexShrink: 0,
                          padding: 'calc(5 * var(--u)) calc(12 * var(--u))',
                          borderRadius: 'calc(14 * var(--u))',
                          background: prop.mortgaged ? '#FFE0E8' : '#EFE7FF',
                          color: prop.mortgaged ? '#A31B45' : 'var(--purple)',
                          fontWeight: 800,
                          fontSize: 'calc(19 * var(--u))',
                        }}
                      >
                        {statusText}
                      </span>
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, fontSize: 'calc(21 * var(--u))', color: 'var(--plum-muted)' }}>
                      <span>Valor: {tile.price} €</span>
                      <span>
                        {tile.group === 'utility'
                          ? prop.mortgaged
                            ? 'Alquiler: 0 €'
                            : '4× / 10× dados'
                          : `Alquiler: ${rentNow} €`}
                      </span>
                    </div>

                    {/* Two-column action buttons with label & price on separate lines */}
                    <div className="prop-actions-grid">
                      {tile.buildable ? (
                        <>
                          <button
                            type="button"
                            disabled={!canManageNow || activeDebt !== null || !buildCheck.ok}
                            className="prop-action-btn"
                            style={{ background: 'linear-gradient(180deg, #4FE8BC, #1AA882)' }}
                            onClick={() => onBuild(player.id, prop.tileIndex)}
                          >
                            <span className="prop-action-label">
                              {prop.level === 4 ? 'Construir hotel' : 'Construir'}
                            </span>
                            <span className="prop-action-price">{buildCheck.cost} €</span>
                          </button>
                          <button
                            type="button"
                            disabled={!canManageNow || !sellCheck.ok}
                            className="prop-action-btn"
                            style={{ background: 'linear-gradient(180deg, #FFAE52, #E07A18)' }}
                            onClick={() => onSell(player.id, prop.tileIndex)}
                          >
                            <span className="prop-action-label">Vender nivel</span>
                            <span className="prop-action-price">+{sellCheck.refund} €</span>
                          </button>
                        </>
                      ) : null}

                      {!prop.mortgaged ? (
                        <button
                          type="button"
                          disabled={!canManageNow || !mortCheck.ok}
                          className="prop-action-btn"
                          style={{
                            background: 'linear-gradient(180deg, #FF7094, #D62B5A)',
                            gridColumn: tile.buildable ? 'span 2' : 'span 2',
                          }}
                          onClick={() => onMortgage(player.id, prop.tileIndex)}
                        >
                          <span className="prop-action-label">Hipotecar</span>
                          <span className="prop-action-price">+{mortCheck.value} €</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={!canManageNow || activeDebt !== null || !unmortCheck.ok}
                          className="prop-action-btn"
                          style={{
                            background: 'linear-gradient(180deg, #52DAFF, #109FD0)',
                            gridColumn: 'span 2',
                          }}
                          onClick={() => onUnmortgage(player.id, prop.tileIndex)}
                        >
                          <span className="prop-action-label">Levantar hipoteca</span>
                          <span className="prop-action-price">−{unmortCheck.cost} €</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
