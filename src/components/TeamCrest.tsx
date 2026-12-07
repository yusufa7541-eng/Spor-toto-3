import React, { useId } from 'react';

interface TeamCrestProps {
  name: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
}

interface CrestStyle {
  primary: string;
  secondary: string;
  text: string;
  pattern: 'stripes' | 'halves' | 'sash' | 'hoops';
  abbr: string;
}

const TEAM_CRESTS: Array<{ match: string[]; style: Omit<CrestStyle, 'abbr'> & { abbr?: string } }> = [
  {
    match: ['galatasaray'],
    style: { primary: '#b91c1c', secondary: '#f59e0b', text: '#ffffff', pattern: 'halves', abbr: 'GS' }
  },
  {
    match: ['fenerbahçe', 'fenerbahce'],
    style: { primary: '#1e3a8a', secondary: '#facc15', text: '#ffffff', pattern: 'stripes', abbr: 'FB' }
  },
  {
    match: ['beşiktaş', 'besiktas'],
    style: { primary: '#111827', secondary: '#f8fafc', text: '#ffffff', pattern: 'stripes', abbr: 'BJK' }
  },
  {
    match: ['trabzon'],
    style: { primary: '#7f1d1d', secondary: '#38bdf8', text: '#ffffff', pattern: 'halves', abbr: 'TS' }
  },
  {
    match: ['başakşehir', 'basaksehir'],
    style: { primary: '#ea580c', secondary: '#1e3a8a', text: '#ffffff', pattern: 'sash', abbr: 'BFK' }
  },
  {
    match: ['samsun'],
    style: { primary: '#dc2626', secondary: '#f8fafc', text: '#ffffff', pattern: 'stripes', abbr: 'SAM' }
  },
  {
    match: ['göztepe', 'goztepe'],
    style: { primary: '#dc2626', secondary: '#facc15', text: '#ffffff', pattern: 'halves', abbr: 'GÖZ' }
  },
  {
    match: ['kocaeli'],
    style: { primary: '#15803d', secondary: '#111827', text: '#ffffff', pattern: 'stripes', abbr: 'KS' }
  },
  {
    match: ['kasımpaşa', 'kasimpasa'],
    style: { primary: '#1d4ed8', secondary: '#f8fafc', text: '#ffffff', pattern: 'stripes', abbr: 'KAS' }
  },
  {
    match: ['konya'],
    style: { primary: '#15803d', secondary: '#f8fafc', text: '#ffffff', pattern: 'stripes', abbr: 'KON' }
  },
  {
    match: ['antalya'],
    style: { primary: '#dc2626', secondary: '#f8fafc', text: '#ffffff', pattern: 'hoops', abbr: 'ANT' }
  },
  {
    match: ['alanya'],
    style: { primary: '#ea580c', secondary: '#16a34a', text: '#ffffff', pattern: 'halves', abbr: 'ALN' }
  },
  {
    match: ['rize'],
    style: { primary: '#15803d', secondary: '#2563eb', text: '#ffffff', pattern: 'stripes', abbr: 'RİZ' }
  },
  {
    match: ['gaziantep'],
    style: { primary: '#dc2626', secondary: '#111827', text: '#ffffff', pattern: 'stripes', abbr: 'GFK' }
  },
  {
    match: ['kayseri'],
    style: { primary: '#dc2626', secondary: '#facc15', text: '#ffffff', pattern: 'hoops', abbr: 'KYS' }
  },
  {
    match: ['eyüp', 'eyup'],
    style: { primary: '#6d28d9', secondary: '#facc15', text: '#ffffff', pattern: 'sash', abbr: 'EYP' }
  },
  {
    match: ['gençlerbirliği', 'genclerbirligi'],
    style: { primary: '#dc2626', secondary: '#111827', text: '#ffffff', pattern: 'stripes', abbr: 'GB' }
  },
  {
    match: ['barcelona'],
    style: { primary: '#1d4ed8', secondary: '#be123c', text: '#ffffff', pattern: 'stripes', abbr: 'FCB' }
  },
  {
    match: ['real madrid'],
    style: { primary: '#f8fafc', secondary: '#d97706', text: '#0f172a', pattern: 'sash', abbr: 'RM' }
  },
  {
    match: ['atletico'],
    style: { primary: '#dc2626', secondary: '#f8fafc', text: '#ffffff', pattern: 'stripes', abbr: 'ATM' }
  },
  {
    match: ['manchester city', 'man city', 'napoli', 'marseille', 'marsilya', 'lazio'],
    style: { primary: '#0284c7', secondary: '#e0f2fe', text: '#ffffff', pattern: 'sash', abbr: undefined }
  },
  {
    match: ['arsenal', 'liverpool', 'manchester united', 'man utd', 'bayern', 'benfica', 'ajax', 'sevilla'],
    style: { primary: '#dc2626', secondary: '#b91c1c', text: '#ffffff', pattern: 'halves', abbr: undefined }
  },
  {
    match: ['dortmund'],
    style: { primary: '#facc15', secondary: '#111827', text: '#111827', pattern: 'stripes', abbr: 'BVB' }
  },
  {
    match: ['inter', 'chelsea', 'porto', 'everton', 'leicester'],
    style: { primary: '#1d4ed8', secondary: '#1e293b', text: '#ffffff', pattern: 'stripes', abbr: undefined }
  },
  {
    match: ['juventus', 'newcastle', 'udinese'],
    style: { primary: '#0f172a', secondary: '#f1f5f9', text: '#ffffff', pattern: 'stripes', abbr: undefined }
  },
  {
    match: ['milan'],
    style: { primary: '#dc2626', secondary: '#111827', text: '#ffffff', pattern: 'stripes', abbr: 'ACM' }
  },
  {
    match: ['paris', 'psg', 'lyon'],
    style: { primary: '#1e3a8a', secondary: '#dc2626', text: '#ffffff', pattern: 'halves', abbr: undefined }
  },
  {
    match: ['roma'],
    style: { primary: '#991b1b', secondary: '#f59e0b', text: '#ffffff', pattern: 'hoops', abbr: 'ASR' }
  },
  {
    match: ['tottenham', 'spurs', 'valencia', 'frankfurt'],
    style: { primary: '#f1f5f9', secondary: '#1e293b', text: '#0f172a', pattern: 'sash', abbr: undefined }
  },
  {
    match: ['sporting', 'betis', 'celtic', 'werder', 'wolfsburg'],
    style: { primary: '#15803d', secondary: '#dcfce7', text: '#ffffff', pattern: 'hoops', abbr: undefined }
  }
];

const FALLBACK_PALETTES: Array<Omit<CrestStyle, 'abbr'>> = [
  { primary: '#059669', secondary: '#065f46', text: '#ffffff', pattern: 'halves' },
  { primary: '#2563eb', secondary: '#1e40af', text: '#ffffff', pattern: 'stripes' },
  { primary: '#d97706', secondary: '#92400e', text: '#ffffff', pattern: 'sash' },
  { primary: '#dc2626', secondary: '#991b1b', text: '#ffffff', pattern: 'hoops' },
  { primary: '#0f766e', secondary: '#115e59', text: '#ffffff', pattern: 'halves' },
  { primary: '#4f46e5', secondary: '#312e81', text: '#ffffff', pattern: 'stripes' }
];

function computeAbbr(name: string): string {
  const words = (name || 'TK')
    .replace(/[^\p{L}\s]/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0 && !['fc', 'sk', 'fk', 'as', 'ac', 'sc', 'rc', 'cf', 'sd', 'ud', 'cd'].includes(w.toLowerCase()));
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toLocaleUpperCase('tr-TR');
  }
  const clean = (words[0] || name || 'TK').replace(/[^\p{L}]/gu, '');
  return clean.slice(0, 2).toLocaleUpperCase('tr-TR') || 'TK';
}

function resolveCrestStyle(name: string): CrestStyle {
  const low = (name || '').toLowerCase();
  for (const item of TEAM_CRESTS) {
    if (item.match.some((kw) => low.includes(kw))) {
      return {
        primary: item.style.primary,
        secondary: item.style.secondary,
        text: item.style.text,
        pattern: item.style.pattern,
        abbr: item.style.abbr || computeAbbr(name)
      };
    }
  }
  let hash = 0;
  for (let i = 0; i < low.length; i++) {
    hash = (hash * 31 + low.charCodeAt(i)) >>> 0;
  }
  const pal = FALLBACK_PALETTES[hash % FALLBACK_PALETTES.length];
  return {
    ...pal,
    abbr: computeAbbr(name)
  };
}

export const TeamCrest: React.FC<TeamCrestProps> = ({ name, size = 'md' }) => {
  const clipId = useId();
  const style = resolveCrestStyle(name);

  const dims =
    size === 'lg'
      ? 'w-10 h-11'
      : size === 'md'
        ? 'w-8 h-9'
        : size === 'sm'
          ? 'w-6 h-7'
          : 'w-5 h-5';

  const fontSize =
    style.abbr.length >= 3
      ? size === 'xs'
        ? '8.5'
        : '9.5'
      : size === 'xs'
        ? '10'
        : '11';

  return (
    <span
      aria-hidden="true"
      title={name}
      className={`${dims} inline-flex items-center justify-center shrink-0 select-none drop-shadow-xs`}
    >
      <svg viewBox="0 0 32 36" className="w-full h-full overflow-visible">
        <defs>
          <clipPath id={clipId}>
            <path d="M16 2 L29 6.2 V16.5 C29 24.8 23.4 31.3 16 34.5 C8.6 31.3 3 24.8 3 16.5 V6.2 Z" />
          </clipPath>
        </defs>

        <g clipPath={`url(#${clipId})`}>
          <rect x="0" y="0" width="32" height="36" fill={style.primary} />
          {style.pattern === 'stripes' && (
            <>
              <rect x="7" y="0" width="5" height="36" fill={style.secondary} opacity="0.88" />
              <rect x="19" y="0" width="5" height="36" fill={style.secondary} opacity="0.88" />
            </>
          )}
          {style.pattern === 'halves' && (
            <rect x="16" y="0" width="16" height="36" fill={style.secondary} opacity="0.9" />
          )}
          {style.pattern === 'sash' && (
            <polygon points="-4,26 26,-4 36,6 6,36" fill={style.secondary} opacity="0.85" />
          )}
          {style.pattern === 'hoops' && (
            <>
              <rect x="0" y="9" width="32" height="6" fill={style.secondary} opacity="0.88" />
              <rect x="0" y="21" width="32" height="6" fill={style.secondary} opacity="0.88" />
            </>
          )}
          <rect x="3" y="10.5" width="26" height="14" rx="2" fill="rgba(15, 23, 42, 0.45)" />
        </g>

        <path
          d="M16 2 L29 6.2 V16.5 C29 24.8 23.4 31.3 16 34.5 C8.6 31.3 3 24.8 3 16.5 V6.2 Z"
          fill="none"
          stroke="rgba(15, 23, 42, 0.25)"
          strokeWidth="1.6"
        />
        <path
          d="M16 3.2 L27.6 7 V16.4 C27.6 24 22.5 30 16 33 C9.5 30 4.4 24 4.4 16.4 V7 Z"
          fill="none"
          stroke="rgba(255, 255, 255, 0.65)"
          strokeWidth="0.9"
        />

        <text
          x="16"
          y="21"
          textAnchor="middle"
          fill="#ffffff"
          fontSize={fontSize}
          fontWeight="800"
          fontFamily="Plus Jakarta Sans, system-ui, sans-serif"
          letterSpacing="-0.3"
        >
          {style.abbr}
        </text>
      </svg>
    </span>
  );
};
