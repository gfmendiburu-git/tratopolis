import React, { useState } from 'react';
import { getCityData } from '../../data';
import { getPlayerProperties, groupHasBuildings, type GameState } from '../../engine';

interface ProposeProps {
  state: GameState;
  fromPlayerId: string;
  onCancel: () => void;
  onPropose: (payload: {
    toPlayerId: string;
    offerCash: number;
    requestCash: number;
    offerTiles: number[];
    requestTiles: number[];
    offerJailCards: number;
    requestJailCards: number;
  }) => void;
}

export const TradeComposerModal: React.FC<ProposeProps> = ({
  state,
  fromPlayerId,
  onCancel,
  onPropose,
}) => {
  const city = getCityData(state.cityId);
  const fromPlayer = state.players.find((p) => p.id === fromPlayerId)!;
  const opponents = state.players.filter((p) => !p.bankrupt && p.id !== fromPlayerId);
  const [targetId, setTargetId] = useState(opponents[0]?.id ?? '');
  const [offerCash, setOfferCash] = useState(0);
  const [requestCash, setRequestCash] = useState(0);
  const [offerTiles, setOfferTiles] = useState<number[]>([]);
  const [requestTiles, setRequestTiles] = useState<number[]>([]);
  const [offerJail, setOfferJail] = useState(0);
  const [requestJail, setRequestJail] = useState(0);

  const target = opponents.find((p) => p.id === targetId);
  if (!target) return null;

  const myTradable = getPlayerProperties(state, fromPlayer.id).filter((p) => {
    const t = city.tiles[p.tileIndex];
    return !t.group || !groupHasBuildings(state, city, t.group);
  });
  const theirTradable = getPlayerProperties(state, target.id).filter((p) => {
    const t = city.tiles[p.tileIndex];
    return !t.group || !groupHasBuildings(state, city, t.group);
  });

  const toggleItem = (list: number[], val: number, setter: (next: number[]) => void) => {
    setter(list.includes(val) ? list.filter((x) => x !== val) : [...list, val]);
  };

  const hasContent =
    offerCash > 0 ||
    requestCash > 0 ||
    offerTiles.length > 0 ||
    requestTiles.length > 0 ||
    offerJail > 0 ||
    requestJail > 0;

  return (
    <div className="mgmt-overlay">
      <div className="mgmt-panel">
        <div className="mgmt-header">
          <h2 className="display-title" style={{ margin: 0, fontSize: 'calc(34 * var(--u))', color: '#FFFFFF' }}>
            NEGOCIAR TRATO
          </h2>
          <button type="button" className="toy-btn toy-btn-cream toy-btn-compact" onClick={onCancel}>
            Cancelar
          </button>
        </div>

        <div className="mgmt-scroll-body">
          {/* Opponent selector */}
          <div style={{ display: 'flex', gap: 'calc(10 * var(--u))' }}>
            {opponents.map((opp) => (
              <button
                key={opp.id}
                type="button"
                className={`choice-pill ${opp.id === target.id ? 'selected' : ''}`}
                style={{ flex: 1, minHeight: 'calc(72 * var(--u))', fontSize: 'calc(23 * var(--u))' }}
                onClick={() => {
                  setTargetId(opp.id);
                  setRequestTiles([]);
                  setRequestCash(0);
                  setRequestJail(0);
                }}
              >
                {opp.name}
              </button>
            ))}
          </div>

          {/* What I offer */}
          <div className="prop-card" style={{ padding: 'calc(16 * var(--u))' }}>
            <p className="section-label">Ofreces ({fromPlayer.name} · {fromPlayer.cash} €)</p>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              max={fromPlayer.cash}
              className="toy-input"
              style={{ minHeight: 'calc(72 * var(--u))', marginBottom: 'calc(12 * var(--u))' }}
              value={offerCash}
              onChange={(e) => setOfferCash(Math.min(fromPlayer.cash, Math.max(0, parseInt(e.target.value, 10) || 0)))}
              placeholder="Dinero a ofrecer (€)"
            />
            {fromPlayer.jailCards.length > 0 && (
              <button
                type="button"
                className={`choice-pill ${offerJail > 0 ? 'selected' : ''}`}
                style={{ width: '100%', minHeight: 'calc(66 * var(--u))', marginBottom: 'calc(10 * var(--u))', fontSize: 'calc(22 * var(--u))' }}
                onClick={() => setOfferJail((v) => (v > 0 ? 0 : 1))}
              >
                {offerJail > 0 ? '✓ Incluir pase de prisión' : 'Incluir pase de prisión'}
              </button>
            )}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'calc(8 * var(--u))' }}>
              {myTradable.map((p) => {
                const tile = city.tiles[p.tileIndex];
                const active = offerTiles.includes(p.tileIndex);
                return (
                  <button
                    key={p.tileIndex}
                    type="button"
                    className={`choice-pill ${active ? 'selected' : ''}`}
                    style={{ minHeight: 'calc(62 * var(--u))', padding: '0 calc(16 * var(--u))', fontSize: 'calc(20 * var(--u))' }}
                    onClick={() => toggleItem(offerTiles, p.tileIndex, setOfferTiles)}
                  >
                    {tile.name}{p.mortgaged ? ' (Hip.)' : ''}
                  </button>
                );
              })}
            </div>
          </div>

          {/* What I request */}
          <div className="prop-card" style={{ padding: 'calc(16 * var(--u))' }}>
            <p className="section-label">Pides a {target.name} ({target.cash} €)</p>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              max={target.cash}
              className="toy-input"
              style={{ minHeight: 'calc(72 * var(--u))', marginBottom: 'calc(12 * var(--u))' }}
              value={requestCash}
              onChange={(e) => setRequestCash(Math.min(target.cash, Math.max(0, parseInt(e.target.value, 10) || 0)))}
              placeholder="Dinero a pedir (€)"
            />
            {target.jailCards.length > 0 && (
              <button
                type="button"
                className={`choice-pill ${requestJail > 0 ? 'selected' : ''}`}
                style={{ width: '100%', minHeight: 'calc(66 * var(--u))', marginBottom: 'calc(10 * var(--u))', fontSize: 'calc(22 * var(--u))' }}
                onClick={() => setRequestJail((v) => (v > 0 ? 0 : 1))}
              >
                {requestJail > 0 ? '✓ Pedir pase de prisión' : 'Pedir pase de prisión'}
              </button>
            )}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'calc(8 * var(--u))' }}>
              {theirTradable.map((p) => {
                const tile = city.tiles[p.tileIndex];
                const active = requestTiles.includes(p.tileIndex);
                return (
                  <button
                    key={p.tileIndex}
                    type="button"
                    className={`choice-pill ${active ? 'selected' : ''}`}
                    style={{ minHeight: 'calc(62 * var(--u))', padding: '0 calc(16 * var(--u))', fontSize: 'calc(20 * var(--u))' }}
                    onClick={() => toggleItem(requestTiles, p.tileIndex, setRequestTiles)}
                  >
                    {tile.name}{p.mortgaged ? ' (Hip.)' : ''}
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            disabled={!hasContent}
            className="toy-btn toy-btn-purple"
            onClick={() =>
              onPropose({
                toPlayerId: target.id,
                offerCash,
                requestCash,
                offerTiles,
                requestTiles,
                offerJailCards: offerJail,
                requestJailCards: requestJail,
              })
            }
          >
            Enviar oferta
          </button>
        </div>
      </div>
    </div>
  );
};

interface ReviewProps {
  state: GameState;
  canRespond: boolean;
  onRespond: (actorId: string, accept: boolean) => void;
}

export const TradeOfferReviewModal: React.FC<ReviewProps> = ({ state, canRespond, onRespond }) => {
  const offer = state.tradeOffer;
  if (!offer) return null;
  const city = getCityData(state.cityId);
  const from = state.players.find((p) => p.id === offer.fromPlayerId);
  const to = state.players.find((p) => p.id === offer.toPlayerId);

  return (
    <div className="card-sheet-backdrop" style={{ justifyContent: 'center' }}>
      <div className="action-card">
        <div className="action-card-header" style={{ background: '#8B2DF5' }}>
          <h3 className="action-card-title" style={{ fontSize: 'calc(32 * var(--u))' }}>
            OFERTA DE TRATO
          </h3>
        </div>
        <div className="action-card-body">
          <div style={{ fontWeight: 800, fontSize: 'calc(23 * var(--u))' }}>
            {from?.name} propone a {to?.name}:
          </div>
          <div className="rent-table">
            <span>{from?.name} entrega</span>
            <span>
              {[
                offer.offerCash > 0 ? `${offer.offerCash} €` : null,
                offer.offerJailCards > 0 ? `${offer.offerJailCards} pase prisión` : null,
                ...offer.offerTiles.map((i) => city.tiles[i].name),
              ]
                .filter(Boolean)
                .join(', ') || 'Nada'}
            </span>
            <span>{to?.name} entrega</span>
            <span>
              {[
                offer.requestCash > 0 ? `${offer.requestCash} €` : null,
                offer.requestJailCards > 0 ? `${offer.requestJailCards} pase prisión` : null,
                ...offer.requestTiles.map((i) => city.tiles[i].name),
              ]
                .filter(Boolean)
                .join(', ') || 'Nada'}
            </span>
          </div>

          <div className="choice-row choice-row-2">
            <button
              type="button"
              disabled={!canRespond}
              className="toy-btn toy-btn-mint"
              style={{ fontSize: 'calc(26 * var(--u))' }}
              onClick={() => to && onRespond(to.id, true)}
            >
              Aceptar
            </button>
            <button
              type="button"
              disabled={!canRespond}
              className="toy-btn toy-btn-coral"
              style={{ fontSize: 'calc(26 * var(--u))' }}
              onClick={() => to && onRespond(to.id, false)}
            >
              Rechazar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
