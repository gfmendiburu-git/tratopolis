import React from 'react';
import { getCityData } from '../../data';
import { playUiTapSfx } from '../../audio/sfx';
import type { SavedOfflineMatch } from '../../storage/offlineSave';
import { HomeDiorama3D } from '../components/HomeDiorama3D';

interface Props {
  savedMatch?: SavedOfflineMatch | null;
  onResumeOffline?: () => void;
  onCreateMatch: () => void;
  onJoinMatch: () => void;
  onOfflineTest: () => void;
}

export const HomeScreen: React.FC<Props> = ({
  savedMatch,
  onResumeOffline,
  onCreateMatch,
  onJoinMatch,
  onOfflineTest,
}) => {
  const savedCity = savedMatch ? getCityData(savedMatch.gameState.cityId) : null;

  return (
    <div className="menu-screen">
      <div className="menu-bg-curve-top" />
      <div className="menu-bg-curve-bottom" />
      <div className="menu-edge-sparkles" aria-hidden="true">
        <span className="edge-sparkle sp-1" />
        <span className="edge-sparkle sp-2" />
        <span className="edge-sparkle sp-3" />
        <span className="edge-sparkle sp-4" />
      </div>

      <div className="menu-scroll-content" style={{ justifyContent: 'space-between' }}>
        <div className="home-hero-block">
          <div className="home-diorama-wrap home-diorama-3d-wrap">
            <HomeDiorama3D />
          </div>
          <h1 className="display-title home-title-main">TRATÓPOLIS</h1>
          <p className="home-subtitle">Tudela · Edición de tablero</p>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 'calc(16 * var(--u))' }}>
          {savedMatch && onResumeOffline && (
            <button
              type="button"
              className="toy-btn toy-btn-mint"
              style={{
                flexDirection: 'column',
                gap: 'calc(2 * var(--u))',
                minHeight: 'calc(104 * var(--u))',
                padding: 'calc(12 * var(--u)) calc(22 * var(--u))',
              }}
              onClick={() => {
                playUiTapSfx();
                onResumeOffline();
              }}
            >
              <span>Reanudar partida</span>
              <span
                style={{
                  fontFamily: 'var(--font-ui)',
                  fontSize: 'calc(20 * var(--u))',
                  fontWeight: 800,
                  opacity: 0.92,
                  textShadow: 'none',
                }}
              >
                {savedCity?.name ?? 'Tudela'} · Turno {savedMatch.gameState.turnNumber} ·{' '}
                {savedMatch.gameState.players.length} jugadores
              </span>
            </button>
          )}
          <button
            type="button"
            className="toy-btn toy-btn-purple"
            onClick={() => {
              playUiTapSfx();
              onCreateMatch();
            }}
          >
            Crear partida
          </button>
          <button
            type="button"
            className="toy-btn toy-btn-cyan"
            onClick={() => {
              playUiTapSfx();
              onJoinMatch();
            }}
          >
            Unirse a partida
          </button>
          <button
            type="button"
            className="toy-btn toy-btn-gold"
            onClick={() => {
              playUiTapSfx();
              onOfflineTest();
            }}
          >
            Jugar offline / Bots
          </button>
        </div>
      </div>
    </div>
  );
};
