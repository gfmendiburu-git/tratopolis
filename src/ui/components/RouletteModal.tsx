import React, { useEffect, useState } from 'react';
import { ROULETTE_SECTORS, type CardDeckId, type RouletteCategoryId } from '../../data/types';

interface Props {
  deck: CardDeckId;
  targetCategory: RouletteCategoryId;
  onSpinFinished: () => void;
}

export const RouletteModal: React.FC<Props> = ({ deck, targetCategory, onSpinFinished }) => {
  const sectorIndex = Math.max(
    0,
    ROULETTE_SECTORS.findIndex((s) => s.id === targetCategory),
  );
  const sliceDeg = 360 / ROULETTE_SECTORS.length;
  // Pointer is at top (-90deg in SVG coordinates); land squarely in the center of target sector
  const targetCenterDeg = sectorIndex * sliceDeg + sliceDeg / 2;
  const finalAngle = 360 * 4 + (360 - targetCenterDeg);

  const [angle, setAngle] = useState(0);

  useEffect(() => {
    const startTimer = window.setTimeout(() => {
      setAngle(finalAngle);
    }, 40);
    const doneTimer = window.setTimeout(() => {
      onSpinFinished();
    }, 2050);

    return () => {
      window.clearTimeout(startTimer);
      window.clearTimeout(doneTimer);
    };
  }, [finalAngle, onSpinFinished]);

  const deckTitle = deck === 'luck' ? 'RULETA DE SUERTE' : 'CAJA DE COMUNIDAD';

  return (
    <div className="card-sheet-backdrop" style={{ justifyContent: 'center' }}>
      <div
        className="action-card"
        style={{
          padding: 'calc(24 * var(--u))',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 'calc(18 * var(--u))',
        }}
      >
        <div
          className="display-title"
          style={{
            fontSize: 'calc(38 * var(--u))',
            color: deck === 'luck' ? '#D68900' : 'var(--purple)',
            textAlign: 'center',
          }}
        >
          {deckTitle}
        </div>

        <div style={{ position: 'relative', width: 'calc(460 * var(--u))', height: 'calc(460 * var(--u))' }}>
          {/* Top pointer triangle */}
          <div
            style={{
              position: 'absolute',
              top: 'calc(-14 * var(--u))',
              left: '50%',
              transform: 'translateX(-50%)',
              width: 0,
              height: 0,
              borderLeft: 'calc(20 * var(--u)) solid transparent',
              borderRight: 'calc(20 * var(--u)) solid transparent',
              borderTop: 'calc(34 * var(--u)) solid var(--coral)',
              zIndex: 4,
              filter: 'drop-shadow(0 3px 3px rgba(48,36,82,0.35))',
            }}
          />

          <svg
            viewBox="0 0 320 320"
            style={{
              width: '100%',
              height: '100%',
              transform: `rotate(${angle}deg)`,
              transition: 'transform 1.85s cubic-bezier(0.14, 0.88, 0.2, 1)',
            }}
          >
            <circle cx="160" cy="160" r="154" fill="#FFFFFF" stroke="#302452" strokeWidth="6" />
            {ROULETTE_SECTORS.map((sec, i) => {
              const startRad = ((i * sliceDeg - 90) * Math.PI) / 180;
              const endRad = (((i + 1) * sliceDeg - 90) * Math.PI) / 180;
              const x1 = 160 + 146 * Math.cos(startRad);
              const y1 = 160 + 146 * Math.sin(startRad);
              const x2 = 160 + 146 * Math.cos(endRad);
              const y2 = 160 + 146 * Math.sin(endRad);
              const midRad = (startRad + endRad) / 2;
              const tx = 160 + 96 * Math.cos(midRad);
              const ty = 160 + 96 * Math.sin(midRad);
              const labelRot = i * sliceDeg + sliceDeg / 2;

              return (
                <g key={sec.id}>
                  <path
                    d={`M 160 160 L ${x1} ${y1} A 146 146 0 0 1 ${x2} ${y2} Z`}
                    fill={sec.color}
                    stroke="#FFFFFF"
                    strokeWidth="3"
                  />
                  <text
                    x={tx}
                    y={ty}
                    textAnchor="middle"
                    dominantBaseline="middle"
                    fill="#302452"
                    fontWeight="900"
                    fontSize="13"
                    transform={`rotate(${labelRot} ${tx} ${ty})`}
                  >
                    {sec.label}
                  </text>
                </g>
              );
            })}
            <circle cx="160" cy="160" r="32" fill="#FFF4DC" stroke="#302452" strokeWidth="5" />
            <circle cx="160" cy="160" r="12" fill="#8B2DF5" />
          </svg>
        </div>

        <div style={{ fontWeight: 800, fontSize: 'calc(23 * var(--u))', color: 'var(--plum-muted)' }}>
          Revelando categoría…
        </div>
      </div>
    </div>
  );
};
