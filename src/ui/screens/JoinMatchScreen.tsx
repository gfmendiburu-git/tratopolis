import React, { useEffect, useState } from 'react';
import { LAN_GAME_PORT, type DiscoveredRoom } from '../../net';

interface Props {
  discoveredRooms: DiscoveredRoom[];
  errorMessage: string | null;
  connecting: boolean;
  onBack: () => void;
  onStartDiscovery: () => void;
  onStopDiscovery: () => void;
  onJoin: (hostIp: string, port: number, playerName: string) => void;
}

export const JoinMatchScreen: React.FC<Props> = ({
  discoveredRooms,
  errorMessage,
  connecting,
  onBack,
  onStartDiscovery,
  onStopDiscovery,
  onJoin,
}) => {
  const [playerName, setPlayerName] = useState('Invitado');
  const [manualIp, setManualIp] = useState('');

  useEffect(() => {
    onStartDiscovery();
    return () => {
      onStopDiscovery();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleManualConnect = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualIp.trim()) return;
    const [ipPart, portPart] = manualIp.trim().split(':');
    const port = portPart ? parseInt(portPart, 10) || LAN_GAME_PORT : LAN_GAME_PORT;
    onJoin(ipPart, port, playerName.trim() || 'Invitado');
  };

  return (
    <div className="menu-screen">
      <div className="menu-bg-curve-top" />
      <div className="menu-bg-curve-bottom" />

      <div className="menu-scroll-content">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'calc(14 * var(--u))' }}>
          <button type="button" className="toy-btn toy-btn-cream toy-btn-compact" onClick={onBack}>
            ← Volver
          </button>
          <h2 className="display-title" style={{ margin: 0, fontSize: 'calc(42 * var(--u))' }}>
            UNIRSE EN WI-FI
          </h2>
        </div>

        <div>
          <label className="section-label" htmlFor="joinNameInput">
            Tu nombre
          </label>
          <input
            id="joinNameInput"
            className="toy-input"
            value={playerName}
            maxLength={22}
            onChange={(e) => setPlayerName(e.target.value)}
            placeholder="Tu nombre"
          />
        </div>

        {errorMessage && (
          <div
            style={{
              padding: 'calc(16 * var(--u)) calc(20 * var(--u))',
              borderRadius: 'calc(22 * var(--u))',
              background: '#FFE0E8',
              border: 'calc(3 * var(--u)) solid var(--coral)',
              fontWeight: 800,
              fontSize: 'calc(23 * var(--u))',
              color: '#9C183D',
            }}
          >
            {errorMessage}
          </div>
        )}

        {/* Discovered public rooms */}
        <div>
          <p className="section-label">Salas públicas en tu red</p>
          {discoveredRooms.length === 0 ? (
            <div
              style={{
                padding: 'calc(26 * var(--u))',
                borderRadius: 'calc(26 * var(--u))',
                background: 'rgba(255,255,255,0.82)',
                textAlign: 'center',
                fontWeight: 700,
                fontSize: 'calc(24 * var(--u))',
                color: 'var(--plum-muted)',
              }}
            >
              Buscando salas públicas en la misma red Wi-Fi…
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'calc(14 * var(--u))' }}>
              {discoveredRooms.map((room) => {
                const isFull = room.playerCount >= room.maxPlayers || room.stage !== 'waiting_players';
                const canEnter = room.compatible && !isFull && !connecting;
                return (
                  <div
                    key={room.roomId}
                    style={{
                      padding: 'calc(18 * var(--u))',
                      borderRadius: 'calc(26 * var(--u))',
                      background: '#FFFFFF',
                      border: 'calc(3 * var(--u)) solid rgba(48,36,82,0.12)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 'calc(14 * var(--u))',
                    }}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div
                        style={{
                          fontFamily: 'var(--font-display)',
                          fontSize: 'calc(29 * var(--u))',
                          color: 'var(--plum)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {room.roomName}
                      </div>
                      <div style={{ fontSize: 'calc(21 * var(--u))', fontWeight: 700, color: 'var(--plum-muted)' }}>
                        {room.hostName} · {room.playerCount}/{room.maxPlayers} ·{' '}
                        {!room.compatible
                          ? 'Incompatible'
                          : isFull
                            ? 'En selección / Llena'
                            : 'Compatible'}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={!canEnter}
                      className="toy-btn toy-btn-cyan toy-btn-compact"
                      onClick={() => onJoin(room.hostIp, room.port, playerName.trim() || 'Invitado')}
                    >
                      Entrar
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Manual IP entry (also for private rooms) */}
        <form onSubmit={handleManualConnect} style={{ display: 'flex', flexDirection: 'column', gap: 'calc(14 * var(--u))' }}>
          <label className="section-label" htmlFor="manualIpInput">
            Conexión por IP (salas privadas)
          </label>
          <input
            id="manualIpInput"
            className="toy-input"
            value={manualIp}
            onChange={(e) => setManualIp(e.target.value)}
            placeholder="Ej. 192.168.1.42"
          />
          <button
            type="submit"
            disabled={!manualIp.trim() || connecting}
            className="toy-btn toy-btn-purple"
          >
            {connecting ? 'Conectando…' : 'Conectar por IP'}
          </button>
        </form>
      </div>
    </div>
  );
};
