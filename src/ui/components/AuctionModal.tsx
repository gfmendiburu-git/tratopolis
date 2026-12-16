import React, { useEffect, useState } from 'react';
import { playAuctionBidSfx, playUiTapSfx, playUiToggleSfx } from '../../audio/sfx';
import { getCityData } from '../../data';
import type { GameState } from '../../engine';
import { CardEmblem } from './Emblems';

interface Props {
  state: GameState;
  canLocalAct: boolean;
  onBid: (actorId: string, amount: number) => void;
  onPass: (actorId: string) => void;
}

export const AuctionModal: React.FC<Props> = ({ state, canLocalAct, onBid, onPass }) => {
  const auction = state.auction;
  const minNextBid = auction ? Math.max(1, auction.currentBid + 1) : 1;
  const [bidAmount, setBidAmount] = useState(minNextBid);

  useEffect(() => {
    setBidAmount(auction ? Math.max(10, auction.currentBid + 10) : 10);
  }, [auction?.currentBid, auction?.tileIndex]);

  if (!auction) return null;

  const city = getCityData(state.cityId);
  const tile = city.tiles[auction.tileIndex];
  const headerColor = tile.group ? city.group_colors[tile.group] : '#8B2DF5';
  const currentBidderId = auction.activePlayerIds[auction.currentBidderIndex];
  const currentBidder = state.players.find((p) => p.id === currentBidderId);
  const highestBidder = state.players.find((p) => p.id === auction.highestBidderId);
  const maxCash = currentBidder?.cash ?? 0;

  return (
    <div className="card-sheet-backdrop">
      <div className="action-card">
        <div className="action-card-header" style={{ background: headerColor }}>
          <CardEmblem kind={tile.card_type ?? 'street'} size={44} />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontWeight: 800, fontSize: 'calc(20 * var(--u))', opacity: 0.92 }}>
              SUBASTA ACTIVA
            </div>
            <h3 className="action-card-title" style={{ fontSize: 'calc(32 * var(--u))' }}>
              {tile.name}
            </h3>
          </div>
        </div>

        <div className="action-card-body">
          <div className="rent-table">
            <span>Puja actual</span>
            <span>{auction.currentBid > 0 ? `${auction.currentBid} €` : 'Sin pujas'}</span>
            <span>Mejor postor</span>
            <span>{highestBidder ? highestBidder.name : '—'}</span>
            <span>Turno de puja</span>
            <span>{currentBidder?.name} ({maxCash} €)</span>
          </div>

          <div style={{ display: 'flex', gap: 'calc(10 * var(--u))', flexWrap: 'wrap' }}>
            {[10, 25, 50].map((inc) => {
              const nextVal = auction.currentBid + inc;
              return (
                <button
                  key={inc}
                  type="button"
                  disabled={!canLocalAct || nextVal > maxCash}
                  className="toy-btn toy-btn-cream toy-btn-compact"
                  style={{ flex: 1 }}
                  onClick={() => {
                    playUiTapSfx();
                    setBidAmount(nextVal);
                  }}
                >
                  +{inc} €
                </button>
              );
            })}
          </div>

          <input
            type="number"
            inputMode="numeric"
            min={minNextBid}
            max={maxCash}
            disabled={!canLocalAct}
            className="toy-input"
            style={{ textAlign: 'center', minHeight: 'calc(80 * var(--u))' }}
            value={bidAmount}
            onChange={(e) => setBidAmount(Math.max(0, parseInt(e.target.value, 10) || 0))}
          />

          <div className="choice-row choice-row-2">
            <button
              type="button"
              disabled={!canLocalAct || bidAmount < minNextBid || bidAmount > maxCash}
              className="toy-btn toy-btn-mint"
              style={{ fontSize: 'calc(26 * var(--u))' }}
              onClick={() => {
                if (!currentBidder) return;
                playAuctionBidSfx(Math.max(1, Math.floor(bidAmount / 25)));
                onBid(currentBidder.id, bidAmount);
              }}
            >
              Pujar {bidAmount} €
            </button>
            <button
              type="button"
              disabled={!canLocalAct}
              className="toy-btn toy-btn-coral"
              style={{ fontSize: 'calc(26 * var(--u))' }}
              onClick={() => {
                if (!currentBidder) return;
                playUiToggleSfx(false);
                onPass(currentBidder.id);
              }}
            >
              Retirarse
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
