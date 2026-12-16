import React, { useState } from 'react';
import type { GameEvent } from '../../engine';
import { playUiTapSfx, playUiToggleSfx } from '../../audio/sfx';
import { triggerHaptic } from '../../audio/haptics';

interface Props {
  sfxMuted: boolean;
  hapticsEnabled: boolean;
  fastMoveSpeed: boolean;
  autoEndTurn: boolean;
  events: GameEvent[];
  onToggleSfx: () => void;
  onToggleHaptics: () => void;
  onToggleFastMove: () => void;
  onToggleAutoEndTurn: () => void;
  onClose: () => void;
  onConfirmLeave: () => void;
}

export const MatchMenuModal: React.FC<Props> = ({
  sfxMuted,
  hapticsEnabled,
  fastMoveSpeed,
  autoEndTurn,
  events,
  onToggleSfx,
  onToggleHaptics,
  onToggleFastMove,
  onToggleAutoEndTurn,
  onClose,
  onConfirmLeave,
}) => {
  const [confirmExit, setConfirmExit] = useState(false);

  const recentEvents = events
    .filter((ev) => ev.message && ev.type !== 'cash_delta')
    .slice(-10)
    .reverse();

  return (
    <div
      className="card-sheet-backdrop"
      style={{ justifyContent: 'center', zIndex: 55 }}
      onClick={() => {
        playUiTapSfx();
        onClose();
      }}
    >
      <div className="action-card" style={{ maxHeight: '84dvh', display: 'flex', flexDirection: 'column' }} onClick={(e) => e.stopPropagation()}>
        <div className="action-card-header" style={{ background: 'linear-gradient(90deg, #8B2DF5, #6D2CE6)' }}>
          <h3 className="action-card-title" style={{ fontSize: 'calc(34 * var(--u))', flex: 1 }}>
            MENÚ DE PARTIDA
          </h3>
          <button
            type="button"
            className="toy-btn toy-btn-cream toy-btn-compact"
            style={{ minHeight: 'calc(60 * var(--u))', fontSize: 'calc(22 * var(--u))' }}
            onClick={() => {
              playUiTapSfx();
              onClose();
            }}
          >
            Volver
          </button>
        </div>

        <div className="action-card-body" style={{ overflowY: 'auto' }}>
          <div className="menu-toggles-grid">
            <button
              type="button"
              className={`choice-pill ${!sfxMuted ? 'selected' : ''}`}
              style={{ minHeight: 'calc(76 * var(--u))', fontSize: 'calc(22 * var(--u))' }}
              onClick={() => {
                onToggleSfx();
                playUiToggleSfx(sfxMuted);
              }}
            >
              <span>{sfxMuted ? '🔇 Silencio' : '🔊 Sonido'}</span>
            </button>

            <button
              type="button"
              className={`choice-pill ${hapticsEnabled ? 'selected' : ''}`}
              style={{ minHeight: 'calc(76 * var(--u))', fontSize: 'calc(22 * var(--u))' }}
              onClick={() => {
                onToggleHaptics();
                playUiToggleSfx(!hapticsEnabled);
                if (!hapticsEnabled) triggerHaptic('tap');
              }}
            >
              <span>{hapticsEnabled ? '📳 Háptica Sí' : '📳 Háptica No'}</span>
            </button>

            <button
              type="button"
              className={`choice-pill ${fastMoveSpeed ? 'selected' : ''}`}
              style={{ minHeight: 'calc(76 * var(--u))', fontSize: 'calc(22 * var(--u))' }}
              onClick={() => {
                onToggleFastMove();
                playUiToggleSfx(!fastMoveSpeed);
              }}
            >
              <span>{fastMoveSpeed ? '⚡ Ritmo 1,5×' : '🚶 Ritmo 1×'}</span>
            </button>

            <button
              type="button"
              className={`choice-pill ${autoEndTurn ? 'selected' : ''}`}
              style={{ minHeight: 'calc(76 * var(--u))', fontSize: 'calc(22 * var(--u))' }}
              onClick={() => {
                onToggleAutoEndTurn();
                playUiToggleSfx(!autoEndTurn);
              }}
            >
              <span>{autoEndTurn ? '⏭ Auto-fin Sí' : '⏭ Auto-fin No'}</span>
            </button>
          </div>

          <div className="match-log-box">
            <div className="match-log-title">Actividad reciente</div>
            {recentEvents.length === 0 ? (
              <div className="match-log-empty">Todavía no hay movimientos registrados.</div>
            ) : (
              <div className="match-log-list">
                {recentEvents.map((ev) => (
                  <div key={ev.id} className="match-log-item">
                    {ev.message}
                  </div>
                ))}
              </div>
            )}
          </div>

          {!confirmExit ? (
            <button
              type="button"
              className="toy-btn toy-btn-coral toy-btn-compact"
              onClick={() => {
                playUiTapSfx();
                setConfirmExit(true);
              }}
            >
              Salir al menú principal
            </button>
          ) : (
            <div className="choice-row choice-row-2">
              <button
                type="button"
                className="toy-btn toy-btn-cream toy-btn-compact"
                onClick={() => {
                  playUiTapSfx();
                  setConfirmExit(false);
                }}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="toy-btn toy-btn-coral toy-btn-compact"
                onClick={() => {
                  playUiTapSfx();
                  onConfirmLeave();
                }}
              >
                Confirmar salida
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
