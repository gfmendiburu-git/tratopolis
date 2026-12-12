import React from 'react';

interface IconProps {
  size?: number | string;
}

/**
 * Text-free toy diorama placeholder illustration for the Home screen.
 * Houses a cyan cottage with coral roof, gold & ivory dice, gold coin, and gentle clouds.
 */
export const HomeDioramaIllustration: React.FC = () => (
  <svg
    viewBox="0 0 520 380"
    style={{ width: '100%', height: 'auto', display: 'block', overflow: 'visible' }}
    aria-hidden="true"
  >
    <defs>
      <radialGradient id="dioramaGlow" cx="50%" cy="55%" r="50%">
        <stop offset="0%" stopColor="#FFFDF7" stopOpacity="0.95" />
        <stop offset="100%" stopColor="#E4D2FF" stopOpacity="0" />
      </radialGradient>
      <linearGradient id="plinthGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#A65AFF" />
        <stop offset="100%" stopColor="#721EE0" />
      </linearGradient>
    </defs>

    <circle cx="260" cy="195" r="175" fill="url(#dioramaGlow)" />

    {/* Floating pastel toy clouds */}
    <g fill="#FFFFFF" opacity="0.92">
      <circle cx="96" cy="94" r="24" />
      <circle cx="122" cy="88" r="30" />
      <circle cx="148" cy="96" r="20" />
      <circle cx="384" cy="78" r="20" />
      <circle cx="408" cy="72" r="26" />
      <circle cx="432" cy="80" r="18" />
    </g>

    {/* Rounded island board plinth */}
    <ellipse cx="260" cy="296" rx="198" ry="52" fill="#302452" opacity="0.16" />
    <ellipse cx="260" cy="282" rx="188" ry="48" fill="url(#plinthGrad)" />
    <ellipse cx="260" cy="268" rx="182" ry="44" fill="#7DE5B6" stroke="#FFF4DC" strokeWidth="8" />

    {/* Stylized toy trees */}
    <g>
      <rect x="108" y="218" width="16" height="42" rx="7" fill="#9B6444" />
      <circle cx="116" cy="202" r="28" fill="#39B864" />
      <circle cx="102" cy="212" r="18" fill="#2AD8A8" />
      <rect x="394" y="222" width="14" height="36" rx="6" fill="#9B6444" />
      <circle cx="401" cy="206" r="24" fill="#2AD8A8" />
    </g>

    {/* Main Cyan House with Coral Roof (matching app icon motif) */}
    <g transform="translate(178, 128)">
      <rect x="18" y="64" width="128" height="92" rx="22" fill="#24CAFA" stroke="#FFFFFF" strokeWidth="5" />
      <rect x="108" y="20" width="22" height="38" rx="7" fill="#FFD34E" stroke="#FFFFFF" strokeWidth="4" />
      <path
        d="M4 72 L82 8 L160 72 Q166 84 152 84 L12 84 Q-2 84 4 72 Z"
        fill="#FF4B78"
        stroke="#FFFFFF"
        strokeWidth="5"
      />
      <rect x="64" y="104" width="36" height="52" rx="14" fill="#8B2DF5" />
      <circle cx="91" cy="132" r="4" fill="#FFD34E" />
      <rect x="30" y="96" width="24" height="24" rx="7" fill="#FFF4DC" />
      <rect x="110" y="96" width="24" height="24" rx="7" fill="#FFF4DC" />
    </g>

    {/* Ivory & Gold beveled dice */}
    <g transform="translate(132, 232) rotate(-14)">
      <rect x="0" y="0" width="56" height="56" rx="14" fill="#FFF7E6" stroke="#302452" strokeWidth="4" />
      <circle cx="18" cy="18" r="5" fill="#302452" />
      <circle cx="38" cy="38" r="5" fill="#302452" />
      <circle cx="28" cy="28" r="5" fill="#FF4B78" />
    </g>

    <g transform="translate(328, 224) rotate(12)">
      <rect x="0" y="0" width="58" height="58" rx="14" fill="#FFD34E" stroke="#302452" strokeWidth="4" />
      <circle cx="17" cy="17" r="4.8" fill="#302452" />
      <circle cx="41" cy="17" r="4.8" fill="#302452" />
      <circle cx="17" cy="41" r="4.8" fill="#302452" />
      <circle cx="41" cy="41" r="4.8" fill="#302452" />
      <circle cx="29" cy="29" r="4.8" fill="#302452" />
    </g>

    {/* Shiny gold coin */}
    <g transform="translate(260, 268)">
      <circle cx="0" cy="0" r="24" fill="#FFD34E" stroke="#FFFFFF" strokeWidth="4" />
      <circle cx="0" cy="0" r="16" fill="none" stroke="#DBA51B" strokeWidth="3" />
    </g>
  </svg>
);

export const WalkIcon: React.FC<IconProps> = ({ size = 44 }) => (
  <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
    <circle cx="34" cy="14" r="7" fill="currentColor" />
    <path
      d="M28 24 L37 25 L44 35 M33 25 L26 40 L18 52 M34 34 L43 44 L45 54 M28 26 L20 35"
      stroke="currentColor"
      strokeWidth="6"
      strokeLinecap="round"
      strokeLinejoin="round"
      fill="none"
    />
  </svg>
);

export const JumpIcon: React.FC<IconProps> = ({ size = 44 }) => (
  <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
    <circle cx="36" cy="12" r="7" fill="currentColor" />
    <path
      d="M24 26 L36 22 L48 16 M34 24 L28 38 L16 38 M35 32 L46 40 L42 50"
      stroke="currentColor"
      strokeWidth="6"
      strokeLinecap="round"
      strokeLinejoin="round"
      fill="none"
    />
    <path d="M12 56 Q32 46 52 56" stroke="currentColor" strokeWidth="4" strokeLinecap="round" fill="none" opacity="0.55" />
  </svg>
);

export const AtmosphereIcon: React.FC<{ kind: 'day' | 'sunset' | 'night'; size?: number }> = ({
  kind,
  size = 44,
}) => {
  if (kind === 'day') {
    return (
      <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
        <circle cx="32" cy="32" r="14" fill="#FFD34E" stroke="#302452" strokeWidth="3" />
        {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => (
          <line
            key={deg}
            x1="32"
            y1="8"
            x2="32"
            y2="14"
            stroke="#FFD34E"
            strokeWidth="5"
            strokeLinecap="round"
            transform={`rotate(${deg} 32 32)`}
          />
        ))}
      </svg>
    );
  }
  if (kind === 'sunset') {
    return (
      <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
        <path d="M12 42 A20 20 0 0 1 52 42 Z" fill="#FF7B54" stroke="#302452" strokeWidth="3" />
        <line x1="8" y1="44" x2="56" y2="44" stroke="#8B2DF5" strokeWidth="5" strokeLinecap="round" />
        <line x1="16" y1="53" x2="48" y2="53" stroke="#FF4B78" strokeWidth="4" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <path
        d="M42 14 A19 19 0 1 0 50 44 A15 15 0 1 1 42 14 Z"
        fill="#FFD34E"
        stroke="#302452"
        strokeWidth="3"
      />
      <circle cx="48" cy="18" r="3" fill="#FFF4DC" />
      <circle cx="52" cy="30" r="2.2" fill="#FFF4DC" />
    </svg>
  );
};

export const OverviewMapIcon: React.FC<IconProps> = ({ size = 34 }) => (
  <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
    <rect x="6" y="6" width="36" height="36" rx="9" fill="none" stroke="#FFFFFF" strokeWidth="4.5" />
    <rect x="15" y="15" width="18" height="18" rx="4" fill="#FFD34E" />
  </svg>
);

export const DiceIcon: React.FC<IconProps> = ({ size = 34 }) => (
  <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
    <rect x="5" y="10" width="24" height="24" rx="6" fill="#FFF7E6" stroke="#302452" strokeWidth="3" />
    <circle cx="17" cy="22" r="2.8" fill="#FF4B78" />
    <rect x="20" y="15" width="23" height="23" rx="6" fill="#FFD34E" stroke="#302452" strokeWidth="3" />
    <circle cx="27" cy="22" r="2.3" fill="#302452" />
    <circle cx="36" cy="31" r="2.3" fill="#302452" />
  </svg>
);

export const CardEmblem: React.FC<{ kind: string; size?: number }> = ({ kind, size = 44 }) => {
  switch (kind) {
    case 'luck':
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
          <path
            d="M24 5 L29 18 L43 19 L32 28 L36 42 L24 34 L12 42 L16 28 L5 19 L19 18 Z"
            fill="#FFF4DC"
            stroke="#302452"
            strokeWidth="3"
          />
        </svg>
      );
    case 'community':
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
          <rect x="8" y="16" width="32" height="24" rx="6" fill="#FFD34E" stroke="#302452" strokeWidth="3" />
          <path d="M8 24 H40" stroke="#FF4B78" strokeWidth="4" />
          <rect x="20" y="21" width="8" height="8" rx="2" fill="#FFF4DC" stroke="#302452" strokeWidth="2.5" />
        </svg>
      );
    case 'station':
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
          <rect x="10" y="11" width="28" height="22" rx="6" fill="#FFF4DC" stroke="#302452" strokeWidth="3" />
          <rect x="15" y="16" width="18" height="9" rx="3" fill="#24CAFA" />
          <circle cx="17" cy="36" r="4" fill="#FFD34E" stroke="#302452" strokeWidth="2.5" />
          <circle cx="31" cy="36" r="4" fill="#FFD34E" stroke="#302452" strokeWidth="2.5" />
        </svg>
      );
    case 'electricity':
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
          <path d="M27 6 L11 26 H23 L19 42 L37 20 H25 Z" fill="#FFD34E" stroke="#302452" strokeWidth="3" />
        </svg>
      );
    case 'water':
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
          <path
            d="M24 7 C24 7 11 22 11 31 A13 13 0 0 0 37 31 C37 22 24 7 24 7 Z"
            fill="#FFF4DC"
            stroke="#302452"
            strokeWidth="3"
          />
        </svg>
      );
    case 'jail':
    case 'go_to_jail':
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
          <rect x="9" y="9" width="30" height="30" rx="6" fill="#FFF4DC" stroke="#302452" strokeWidth="3" />
          <line x1="17" y1="10" x2="17" y2="38" stroke="#302452" strokeWidth="3.5" />
          <line x1="24" y1="10" x2="24" y2="38" stroke="#302452" strokeWidth="3.5" />
          <line x1="31" y1="10" x2="31" y2="38" stroke="#302452" strokeWidth="3.5" />
        </svg>
      );
    case 'municipal_tax':
    case 'wealth_tax':
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
          <circle cx="24" cy="24" r="16" fill="#FFD34E" stroke="#302452" strokeWidth="3" />
          <circle cx="24" cy="24" r="9" fill="none" stroke="#302452" strokeWidth="2.5" />
        </svg>
      );
    default:
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
          <path d="M9 24 L24 10 L39 24 V38 H9 Z" fill="#FFF4DC" stroke="#302452" strokeWidth="3" />
        </svg>
      );
  }
};
