import { useId, useState } from 'react';

export function MeriPoboLogo({
  className = 'w-32 h-32',
  textTone = 'auto',
}: {
  className?: string;
  textTone?: 'auto' | 'dark' | 'light';
}) {
  const [imgError, setImgError] = useState(false);
  const uid = useId().replace(/:/g, '');
  const clipId = `meri-emblem-clip-${uid}`;
  const arcId = `meri-pobo-arc-${uid}`;
  const textShadowId = `meri-text-shadow-${uid}`;
  const isLightText = textTone === 'light';

  const titleFillClass =
    textTone === 'light'
      ? 'fill-white'
      : textTone === 'dark'
        ? 'fill-slate-900'
        : 'fill-slate-900 dark:fill-white transition-colors';

  if (imgError) {
    return (
      <div className={`mx-auto flex flex-col items-center justify-center text-center ${className}`}>
        <span
          className={`text-lg font-extrabold tracking-tight ${
            textTone === 'light'
              ? 'text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)]'
              : textTone === 'dark'
                ? 'text-slate-900'
                : 'text-slate-900 dark:text-white'
          }`}
        >
          MERI POBO
        </span>
        <span
          className={`text-xs font-semibold ${
            textTone === 'light'
              ? 'text-slate-100 drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)]'
              : textTone === 'dark'
                ? 'text-slate-700'
                : 'text-slate-600 dark:text-slate-300'
          }`}
        >
          AGROPECUÁRIA LTDA
        </span>
      </div>
    );
  }

  return (
    <svg
      viewBox="0 -20 1270 1290"
      role="img"
      aria-label="Meri Pobo Agropecuária Ltda"
      className={`mx-auto select-none overflow-visible ${className}`}
    >
      <defs>
        <clipPath id={clipId}>
          <circle cx="634.5" cy="623.5" r="442" />
        </clipPath>
        <path id={arcId} d="M 134.5 623.5 A 500 500 0 1 1 1134.5 623.5" />
        {isLightText && (
          <filter
            id={textShadowId}
            filterUnits="userSpaceOnUse"
            x="-120"
            y="-140"
            width="1510"
            height="1560"
          >
            <feDropShadow
              dx="0"
              dy="14"
              stdDeviation="16"
              floodColor="#020617"
              floodOpacity="0.92"
            />
            <feDropShadow
              dx="0"
              dy="0"
              stdDeviation="22"
              floodColor="#020617"
              floodOpacity="0.55"
            />
          </filter>
        )}
      </defs>

      {/* Emblema oficial central preservado sem as antigas letras borradas */}
      <image
        href="/assets/aistudio/ba50610f-c5bf-4583-8b63-57ec8c3b512e_6eaeae25.png"
        x="0"
        y="0"
        width="1270"
        height="1239"
        clipPath={`url(#${clipId})`}
        onError={() => setImgError(true)}
      />

      {/* Tipografia vetorial nítida adaptável ao tema */}
      <text
        fontSize="126"
        fontWeight="800"
        letterSpacing="14"
        className={titleFillClass}
        filter={isLightText ? `url(#${textShadowId})` : undefined}
        style={{
          fontFamily: 'var(--font-display)',
          ...(isLightText
            ? {
                stroke: 'rgba(2, 6, 23, 0.55)',
                strokeWidth: 10,
                strokeLinejoin: 'round',
                paintOrder: 'stroke fill',
              }
            : {}),
        }}
      >
        <textPath href={`#${arcId}`} startOffset="50%" textAnchor="middle">
          MERI POBO
        </textPath>
      </text>

      <text
        x="635"
        y="1186"
        textAnchor="middle"
        fontSize="82"
        fontWeight="800"
        letterSpacing="5"
        className={titleFillClass}
        filter={isLightText ? `url(#${textShadowId})` : undefined}
        style={{
          fontFamily: 'var(--font-display)',
          ...(isLightText
            ? {
                stroke: 'rgba(2, 6, 23, 0.55)',
                strokeWidth: 8,
                strokeLinejoin: 'round',
                paintOrder: 'stroke fill',
              }
            : {}),
        }}
      >
        AGROPECUÁRIA LTDA
      </text>
    </svg>
  );
}
