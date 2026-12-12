import React, { useState } from 'react';
import type { AtmosphereId, MovementStyleId } from '../../data/palette';
import { DEFAULT_MATCH_SETTINGS, type MatchSettings } from '../../engine';
import { AtmosphereIcon, JumpIcon, WalkIcon } from '../components/Emblems';

interface Props {
  offlineMode?: boolean;
  onBack: () => void;
  onSubmit: (hostName: string, settings: MatchSettings, secondPlayerName?: string) => void;
}

type TimePreset = 'free' | '30' | '60' | 'custom';

export const CreateMatchScreen: React.FC<Props> = ({ offlineMode = false, onBack, onSubmit }) => {
  const [playerName, setPlayerName] = useState(offlineMode ? 'Jugador 1' : 'Anfitrión');
  const [player2Name, setPlayer2Name] = useState('Jugador 2');
  const [roomName, setRoomName] = useState(DEFAULT_MATCH_SETTINGS.roomName);
  const [maxPlayers, setMaxPlayers] = useState<2 | 3 | 4>(2);
  const [timePreset, setTimePreset] = useState<TimePreset>('free');
  const [customMinutes, setCustomMinutes] = useState<number>(45);
  const [movementStyle, setMovementStyle] = useState<MovementStyleId>('walk');
  const [atmosphere, setAtmosphere] = useState<AtmosphereId>('day');
  const [moreOpen, setMoreOpen] = useState(false);
  const [parkingPotEnabled, setParkingPotEnabled] = useState(true);
  const [isPrivate, setIsPrivate] = useState(false);

  const effectiveTimeMinutes =
    timePreset === 'free'
      ? 0
      : timePreset === '30'
        ? 30
        : timePreset === '60'
          ? 60
          : Math.min(240, Math.max(0, customMinutes));

  const adjustCustomMinutes = (delta: number) => {
    setCustomMinutes((prev) => Math.min(240, Math.max(0, prev + delta)));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const settings: MatchSettings = {
      roomName: roomName.trim() || 'Partida en Tudela',
      cityId: 'tudela',
      maxPlayers: offlineMode ? 2 : maxPlayers,
      timeLimitMinutes: effectiveTimeMinutes,
      movementStyle,
      atmosphere,
      parkingPotEnabled,
      isPrivate: offlineMode ? true : isPrivate,
    };
    onSubmit(playerName.trim() || 'Jugador 1', settings, player2Name.trim() || 'Jugador 2');
  };

  return (
    <div className="menu-screen">
      <div className="menu-bg-curve-top" />
      <div className="menu-bg-curve-bottom" />

      <form className="menu-scroll-content" onSubmit={handleSubmit}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'calc(14 * var(--u))' }}>
          <button type="button" className="toy-btn toy-btn-cream toy-btn-compact" onClick={onBack}>
            ← Volver
          </button>
          <h2 className="display-title" style={{ margin: 0, fontSize: 'calc(44 * var(--u))' }}>
            {offlineMode ? 'PRUEBAS OFFLINE' : 'CREAR PARTIDA'}
          </h2>
        </div>

        {/* Names */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'calc(14 * var(--u))' }}>
          <label className="section-label" htmlFor="playerNameInput">
            {offlineMode ? 'Jugador 1' : 'Tu nombre'}
          </label>
          <input
            id="playerNameInput"
            className="toy-input"
            value={playerName}
            maxLength={22}
            onChange={(e) => setPlayerName(e.target.value)}
            placeholder="Tu nombre"
          />

          {offlineMode ? (
            <>
              <label className="section-label" htmlFor="player2NameInput">
                Jugador 2
              </label>
              <input
                id="player2NameInput"
                className="toy-input"
                value={player2Name}
                maxLength={22}
                onChange={(e) => setPlayer2Name(e.target.value)}
                placeholder="Jugador 2"
              />
            </>
          ) : (
            <>
              <label className="section-label" htmlFor="roomNameInput">
                Nombre de la partida
              </label>
              <input
                id="roomNameInput"
                className="toy-input"
                value={roomName}
                maxLength={28}
                onChange={(e) => setRoomName(e.target.value)}
                placeholder="Partida en Tudela"
              />
            </>
          )}
        </div>

        {/* Players count (hidden in offline 2P test mode) */}
        {!offlineMode && (
          <div>
            <p className="section-label">Jugadores</p>
            <div className="choice-row choice-row-3">
              {([2, 3, 4] as const).map((n) => (
                <button
                  key={n}
                  type="button"
                  className={`choice-pill ${maxPlayers === n ? 'selected' : ''}`}
                  onClick={() => setMaxPlayers(n)}
                >
                  {n}
                  {maxPlayers === n && <span className="check-badge">✓</span>}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Time limit */}
        <div>
          <p className="section-label">Tiempo</p>
          <div className="choice-row choice-row-4">
            {(
              [
                ['free', 'Libre'],
                ['30', '30 min'],
                ['60', '60 min'],
                ['custom', 'Otro'],
              ] as Array<[TimePreset, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`choice-pill ${timePreset === key ? 'selected' : ''}`}
                style={{ fontSize: 'calc(23 * var(--u))' }}
                onClick={() => setTimePreset(key)}
              >
                {label}
                {timePreset === key && <span className="check-badge">✓</span>}
              </button>
            ))}
          </div>

          {timePreset === 'custom' && (
            <div
              style={{
                marginTop: 'calc(14 * var(--u))',
                display: 'flex',
                alignItems: 'center',
                gap: 'calc(12 * var(--u))',
              }}
            >
              <button
                type="button"
                className="toy-btn toy-btn-cream"
                style={{ minWidth: 'calc(110 * var(--u))', padding: '0 calc(16 * var(--u))' }}
                onClick={() => adjustCustomMinutes(-15)}
              >
                −15
              </button>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                max={240}
                className="toy-input"
                style={{ textAlign: 'center' }}
                value={customMinutes}
                onChange={(e) => {
                  const val = parseInt(e.target.value, 10);
                  setCustomMinutes(Number.isNaN(val) ? 0 : Math.min(240, Math.max(0, val)));
                }}
              />
              <button
                type="button"
                className="toy-btn toy-btn-cream"
                style={{ minWidth: 'calc(110 * var(--u))', padding: '0 calc(16 * var(--u))' }}
                onClick={() => adjustCustomMinutes(15)}
              >
                +15
              </button>
            </div>
          )}
          {timePreset === 'custom' && (
            <p style={{ margin: 'calc(8 * var(--u)) 0 0', fontSize: 'calc(20 * var(--u))', fontWeight: 700, color: 'var(--plum-muted)' }}>
              {customMinutes === 0 ? '0 min = sin límite de tiempo' : `Límite: ${customMinutes} minutos (0–240)`}
            </p>
          )}
        </div>

        {/* Movement style (2 icon cards, 144u) */}
        <div>
          <p className="section-label">Movimiento</p>
          <div className="choice-row choice-row-2">
            {(
              [
                ['walk', 'Andar', <WalkIcon key="w" size={44} />],
                ['jump', 'Saltar', <JumpIcon key="j" size={44} />],
              ] as Array<[MovementStyleId, string, React.ReactNode]>
            ).map(([id, label, icon]) => (
              <button
                key={id}
                type="button"
                className={`icon-card-btn ${movementStyle === id ? 'selected' : ''}`}
                onClick={() => setMovementStyle(id)}
              >
                {icon}
                <span>{label}</span>
                {movementStyle === id && <span className="check-badge">✓</span>}
              </button>
            ))}
          </div>
        </div>

        {/* Atmosphere (3 icon cards, 144u) */}
        <div>
          <p className="section-label">Ambiente</p>
          <div className="choice-row choice-row-3">
            {(
              [
                ['day', 'Día'],
                ['sunset', 'Tarde'],
                ['night', 'Noche'],
              ] as Array<[AtmosphereId, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`icon-card-btn ${atmosphere === id ? 'selected' : ''}`}
                onClick={() => setAtmosphere(id)}
              >
                <AtmosphereIcon kind={id} size={46} />
                <span>{label}</span>
                {atmosphere === id && <span className="check-badge">✓</span>}
              </button>
            ))}
          </div>
        </div>

        {/* More options (collapsed by default) */}
        <div>
          <button
            type="button"
            className="toy-btn toy-btn-cream toy-btn-compact"
            style={{ width: '100%', justifyContent: 'space-between' }}
            onClick={() => setMoreOpen((v) => !v)}
          >
            <span>Más opciones</span>
            <span>{moreOpen ? '▲' : '▼'}</span>
          </button>

          {moreOpen && (
            <div
              style={{
                marginTop: 'calc(14 * var(--u))',
                padding: 'calc(18 * var(--u))',
                borderRadius: 'calc(24 * var(--u))',
                background: 'rgba(255,255,255,0.82)',
                display: 'flex',
                flexDirection: 'column',
                gap: 'calc(14 * var(--u))',
              }}
            >
              <button
                type="button"
                className={`choice-pill ${parkingPotEnabled ? 'selected' : ''}`}
                style={{ justifyContent: 'space-between', padding: '0 calc(24 * var(--u))' }}
                onClick={() => setParkingPotEnabled((v) => !v)}
              >
                <span>Bote de Aparcamiento</span>
                <span>{parkingPotEnabled ? '✓ Activado' : 'Desactivado'}</span>
              </button>
              <p style={{ margin: 0, fontSize: 'calc(20 * var(--u))', color: 'var(--plum-muted)', fontWeight: 600 }}>
                Acumula impuestos y multas señaladas para quien caiga en Aparcamiento.
              </p>

              {!offlineMode && (
                <>
                  <button
                    type="button"
                    className={`choice-pill ${isPrivate ? 'selected' : ''}`}
                    style={{ justifyContent: 'space-between', padding: '0 calc(24 * var(--u))' }}
                    onClick={() => setIsPrivate((v) => !v)}
                  >
                    <span>Partida privada</span>
                    <span>{isPrivate ? '✓ Solo por IP' : 'Pública en Wi-Fi'}</span>
                  </button>
                  <p style={{ margin: 0, fontSize: 'calc(20 * var(--u))', color: 'var(--plum-muted)', fontWeight: 600 }}>
                    Las salas privadas no se anuncian al escanear; se accede con tu IP local.
                  </p>
                </>
              )}
            </div>
          )}
        </div>

        <button type="submit" className="toy-btn toy-btn-purple" style={{ marginTop: 'calc(8 * var(--u))' }}>
          {offlineMode ? 'Elegir personajes' : 'Abrir sala'}
        </button>
      </form>
    </div>
  );
};
