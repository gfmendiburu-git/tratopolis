import React from 'react';
import { resourceManager } from '../../assets';
import { playCharacterSwitchSfx, playReadySfx, playUiTapSfx } from '../../audio/sfx';
import type { LobbyState } from '../../net';
import { CharacterPreviewCanvas } from '../components/CharacterPreviewCanvas';

interface Props {
  lobby: LobbyState;
  mode: 'offline' | 'lan_host' | 'lan_client';
  activePlayerId: string;
  onSelectCharacter: (characterId: string) => void;
  onToggleReady: (ready: boolean) => void;
  onSwitchOfflinePlayer?: (playerId: string) => void;
  onLeave: () => void;
}

export const LobbyScreen: React.FC<Props> = ({
  lobby,
  mode,
  activePlayerId,
  onSelectCharacter,
  onToggleReady,
  onSwitchOfflinePlayer,
  onLeave,
}) => {
  const characters = resourceManager.getCharacters();
  const currentPlayer = lobby.players.find((p) => p.id === activePlayerId) ?? lobby.players[0];
  const takenByOthers = new Set(
    lobby.players
      .filter((p) => p.id !== currentPlayer?.id && p.characterId)
      .map((p) => p.characterId!),
  );

  const selectedCharId = currentPlayer?.characterId ?? characters[0].id;
  const selectedChar = resourceManager.getCharacterById(selectedCharId);

  const stepCharacter = (direction: -1 | 1) => {
    const startIdx = Math.max(
      0,
      characters.findIndex((c) => c.id === selectedCharId),
    );
    // Automatically skip characters already chosen by other players
    for (let offset = 1; offset <= characters.length; offset++) {
      const nextIdx = (startIdx + direction * offset + characters.length) % characters.length;
      const candidate = characters[nextIdx];
      if (!takenByOthers.has(candidate.id)) {
        playCharacterSwitchSfx(direction);
        onSelectCharacter(candidate.id);
        return;
      }
    }
  };

  return (
    <div className="menu-screen">
      <div className="menu-bg-curve-top" />
      <div className="menu-bg-curve-bottom" />

      <div className="menu-scroll-content" style={{ justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'calc(12 * var(--u))' }}>
          <button
            type="button"
            className="toy-btn toy-btn-cream toy-btn-compact"
            onClick={() => {
              playUiTapSfx();
              onLeave();
            }}
          >
            ← Salir
          </button>
          <div style={{ textAlign: 'right', minWidth: 0 }}>
            <div
              style={{
                fontFamily: 'var(--font-display)',
                fontSize: 'calc(30 * var(--u))',
                color: 'var(--purple)',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {lobby.settings.roomName}
            </div>
            {mode !== 'offline' && (
              <div style={{ fontSize: 'calc(20 * var(--u))', fontWeight: 800, color: 'var(--plum-muted)' }}>
                IP: {lobby.hostIp} · {lobby.players.length}/{lobby.settings.maxPlayers}
              </div>
            )}
          </div>
        </div>

        {/* Stage 1: Waiting for players (auto-advances when full) */}
        {lobby.stage === 'waiting_players' ? (
          <div
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
              gap: 'calc(22 * var(--u))',
            }}
          >
            <div
              style={{
                padding: 'calc(30 * var(--u))',
                borderRadius: 'calc(32 * var(--u))',
                background: 'rgba(255,255,255,0.9)',
                border: 'calc(4 * var(--u)) solid #FFFFFF',
                textAlign: 'center',
                display: 'flex',
                flexDirection: 'column',
                gap: 'calc(14 * var(--u))',
              }}
            >
              <h2 className="display-title" style={{ margin: 0, fontSize: 'calc(44 * var(--u))' }}>
                ESPERANDO JUGADORES
              </h2>
              <p style={{ margin: 0, fontWeight: 800, fontSize: 'calc(28 * var(--u))', color: 'var(--plum)' }}>
                {lobby.players.length} de {lobby.settings.maxPlayers} conectados
              </p>
              <p style={{ margin: 0, fontWeight: 700, fontSize: 'calc(22 * var(--u))', color: 'var(--plum-muted)' }}>
                Al completarse las plazas pasaréis automáticamente a elegir personaje.
              </p>
              {lobby.settings.isPrivate && (
                <p style={{ margin: 0, fontWeight: 800, fontSize: 'calc(23 * var(--u))', color: 'var(--purple)' }}>
                  Sala privada · Comparte tu IP: {lobby.hostIp}
                </p>
              )}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 'calc(12 * var(--u))' }}>
              {lobby.players.map((p) => (
                <div
                  key={p.id}
                  style={{
                    padding: 'calc(16 * var(--u)) calc(22 * var(--u))',
                    borderRadius: 'calc(22 * var(--u))',
                    background: '#FFFFFF',
                    fontWeight: 800,
                    fontSize: 'calc(25 * var(--u))',
                    display: 'flex',
                    justifyContent: 'space-between',
                  }}
                >
                  <span>{p.name}</span>
                  <span style={{ color: 'var(--purple)' }}>{p.isHost ? 'Anfitrión' : 'Conectado'}</span>
                </div>
              ))}
            </div>
          </div>
        ) : (
          /* Stage 2: Single persistent 3D character preview + left/right arrows */
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 'calc(16 * var(--u))' }}>
            {mode === 'offline' && onSwitchOfflinePlayer && (
              <div className="choice-row choice-row-2">
                {lobby.players.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`choice-pill ${p.id === activePlayerId ? 'selected' : ''}`}
                    style={{ minHeight: 'calc(76 * var(--u))', fontSize: 'calc(24 * var(--u))' }}
                    onClick={() => {
                      playUiTapSfx();
                      onSwitchOfflinePlayer(p.id);
                    }}
                  >
                    <span>{p.name}</span>
                    {p.ready && <span className="check-badge">✓</span>}
                  </button>
                ))}
              </div>
            )}

            <div className="preview-stage">
              <button
                type="button"
                aria-label="Personaje anterior"
                className="preview-arrow preview-arrow-left"
                onClick={() => stepCharacter(-1)}
              >
                <svg width="46%" height="46%" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    d="M15 5 L8 12 L15 19"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="3.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>

              <CharacterPreviewCanvas characterId={selectedCharId} />

              <button
                type="button"
                aria-label="Siguiente personaje"
                className="preview-arrow preview-arrow-right"
                onClick={() => stepCharacter(1)}
              >
                <svg width="46%" height="46%" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    d="M9 5 L16 12 L9 19"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="3.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            </div>

            {/* Stable control area height whether ready or not */}
            <div className="lobby-controls-stable">
              <div style={{ textAlign: 'center' }}>
                <div
                  className="display-title"
                  style={{ fontSize: 'calc(48 * var(--u))', margin: 0, color: 'var(--plum)' }}
                >
                  {selectedChar.display_name}
                </div>
                <div style={{ fontWeight: 800, fontSize: 'calc(22 * var(--u))', color: 'var(--plum-muted)' }}>
                  {lobby.players.filter((p) => p.ready).length} / {lobby.players.length} listos
                </div>
              </div>

              <button
                type="button"
                className={`toy-btn ${currentPlayer?.ready ? 'toy-btn-mint' : 'toy-btn-purple'}`}
                onClick={() => {
                  const nextReady = !currentPlayer?.ready;
                  playReadySfx(nextReady);
                  onToggleReady(nextReady);
                }}
              >
                {currentPlayer?.ready ? '✓ Listo (esperando)' : '¡Listo!'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
