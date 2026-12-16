import React from 'react';
import { playUiTapSfx } from '../../audio/sfx';
import { HomeDioramaIllustration } from '../components/Emblems';

interface Props {
  onCreateMatch: () => void;
  onJoinMatch: () => void;
  onOfflineTest: () => void;
}

export const HomeScreen: React.FC<Props> = ({ onCreateMatch, onJoinMatch, onOfflineTest }) => {
  return (
    <div className="menu-screen">
      <div className="menu-bg-curve-top" />
      <div className="menu-bg-curve-bottom" />

      <div className="menu-scroll-content" style={{ justifyContent: 'space-between' }}>
        <div className="home-hero-block">
          <div className="home-diorama-wrap">
            <HomeDioramaIllustration />
          </div>
          <h1 className="display-title home-title-main">TRATÓPOLIS</h1>
          <p className="home-subtitle">Tudela · Edición de tablero</p>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 'calc(18 * var(--u))' }}>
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
            Pruebas offline
          </button>
        </div>
      </div>
    </div>
  );
};
