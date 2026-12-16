import React from 'react';
import { getCityData } from '../../data';
import type { PropertyGroupId } from '../../data/types';
import { resourceManager } from '../../assets';
import { calculateRent, getGroupTiles, type GameState } from '../../engine';
import { playUiTapSfx } from '../../audio/sfx';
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
  tileIndex: number;
  onClose: () => void;
}

export const TileInspectorModal: React.FC<Props> = ({ state, tileIndex, onClose }) => {
  const city = getCityData(state.cityId);
  const tile = city.tiles[tileIndex];
  if (!tile) return null;

  const prop = state.properties[tileIndex];
  const owner = prop?.ownerId ? state.players.find((p) => p.id === prop.ownerId) ?? null : null;
  const ownerChar = owner ? resourceManager.getCharacterById(owner.characterId) : null;
  const headerColor = tile.group
    ? city.group_colors[tile.group]
    : tile.kind === 'start'
      ? '#2AD8A8'
      : tile.kind === 'go_to_jail'
        ? '#FF4B78'
        : tile.card_type === 'luck'
          ? '#F3B626'
          : tile.card_type === 'community'
            ? '#24CAFA'
            : '#8B2DF5';

  const groupTiles = tile.group ? getGroupTiles(city, tile.group) : [];
  const currentRent =
    prop && prop.ownerId && !prop.mortgaged ? calculateRent(state, city, tileIndex, 7) : null;
  const titleFontSize = tile.name.length > 20 ? 'calc(30 * var(--u))' : 'calc(35 * var(--u))';

  return (
    <div
      className="card-sheet-backdrop"
      onClick={() => {
        playUiTapSfx();
        onClose();
      }}
    >
      <div className="action-card" onClick={(e) => e.stopPropagation()}>
        <div className="action-card-header" style={{ background: headerColor }}>
          <CardEmblem kind={tile.card_type ?? (tile.group === 'rail' ? 'station' : 'street')} size={42} />
          <div style={{ minWidth: 0, flex: 1 }}>
            <h3 className="action-card-title" style={{ fontSize: titleFontSize }}>
              {tile.name}
            </h3>
            <div style={{ fontWeight: 800, fontSize: 'calc(21 * var(--u))', opacity: 0.94 }}>
              Casilla #{tileIndex}
              {tile.group ? ` · Grupo ${GROUP_LABELS[tile.group]}` : ''}
            </div>
          </div>
        </div>

        <div className="action-card-body">
          {tile.kind === 'property' && prop ? (
            <>
              <div className="inspector-owner-row">
                {owner && ownerChar ? (
                  <>
                    <span
                      className="inspector-owner-dot"
                      style={{ background: ownerChar.accent_color }}
                    />
                    <span style={{ fontWeight: 800, color: 'var(--plum)' }}>
                      Dueño: {owner.name}
                    </span>
                    {prop.mortgaged ? (
                      <span className="inspector-tag tag-warn">Hipotecada</span>
                    ) : prop.level > 0 ? (
                      <span className="inspector-tag tag-good">
                        {prop.level === 5 ? '🏨 Hotel' : `🏠 ${prop.level} ${prop.level === 1 ? 'casa' : 'casas'}`}
                      </span>
                    ) : null}
                  </>
                ) : (
                  <span style={{ fontWeight: 800, color: 'var(--plum-muted)' }}>
                    Disponible · Precio {tile.price} €
                  </span>
                )}
              </div>

              {tile.group === 'rail' ? (
                <div className="rent-table">
                  <span>1 / 2 / 3 / 4 estaciones</span>
                  <span>25 / 50 / 100 / 200 €</span>
                  <span>Hipoteca</span>
                  <span>{tile.mortgage} €</span>
                  {currentRent !== null && (
                    <>
                      <span>Alquiler actual</span>
                      <span>{currentRent} €</span>
                    </>
                  )}
                </div>
              ) : tile.group === 'utility' ? (
                <div className="rent-table">
                  <span>1 / 2 compañías</span>
                  <span>4× / 10× dados</span>
                  <span>Hipoteca</span>
                  <span>{tile.mortgage} €</span>
                </div>
              ) : (
                <div className="rent-table">
                  <span>Alquiler base / Grupo</span>
                  <span>
                    {tile.rents?.[0]} € / {(tile.rents?.[0] ?? 0) * 2} €
                  </span>
                  <span>1 / 2 / 3 casas</span>
                  <span>
                    {tile.rents?.[1]} / {tile.rents?.[2]} / {tile.rents?.[3]} €
                  </span>
                  <span>4 casas / Hotel</span>
                  <span>
                    {tile.rents?.[4]} / {tile.rents?.[5]} €
                  </span>
                  <span>Edificio / Hipoteca</span>
                  <span>
                    {tile.build_cost} € / {tile.mortgage} €
                  </span>
                  {currentRent !== null && (
                    <>
                      <span>Alquiler actual</span>
                      <span>{currentRent} €</span>
                    </>
                  )}
                </div>
              )}

              {groupTiles.length > 0 && (
                <div className="group-context-pill">
                  {groupTiles.map((gt) => {
                    const gp = state.properties[gt.index];
                    const gOwner = gp?.ownerId
                      ? state.players.find((p) => p.id === gp.ownerId)?.name ?? '?'
                      : 'Libre';
                    return (
                      <div key={gt.index} className="group-context-line">
                        <span>{gt.name}</span>
                        <span>{gp?.mortgaged ? `${gOwner} (Hip.)` : gOwner}</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          ) : (
            <p style={{ margin: 0, fontWeight: 700, fontSize: 'calc(23 * var(--u))', color: 'var(--plum)' }}>
              {tile.kind === 'start'
                ? 'Pasa por Salida en avance normal para cobrar 200 €.'
                : tile.kind === 'go_to_jail'
                  ? 'Envía directamente a prisión sin cobrar el premio de Salida.'
                  : tile.card_type === 'parking'
                    ? state.settings.parkingPotEnabled
                      ? `Bote acumulado actual: ${state.parkingPot} €.`
                      : 'Casilla de descanso gratuito.'
                    : tile.card_type === 'luck'
                      ? 'Saca un sobre sorpresa de la baraja de Suerte.'
                      : tile.card_type === 'community'
                        ? 'Saca un sobre sorpresa de Caja de comunidad.'
                        : tile.description || `Casilla especial (${tile.name}).`}
            </p>
          )}

          <button
            type="button"
            className="toy-btn toy-btn-purple toy-btn-compact"
            onClick={() => {
              playUiTapSfx();
              onClose();
            }}
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
};
