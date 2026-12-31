import { useId, useState } from 'react';

export function MeriPoboLogo({ className = 'w-32 h-32' }: { className?: string }) {
  const [imgError, setImgError] = useState(false);
  const uid = useId().replace(/:/g, '');
  const clipId = `meri-emblem-clip-${uid}`;
  const arcId = `meri-pobo-arc-${uid}`;

  if (imgError) {
    return (
      <div
        className={`mx-auto flex flex-col items-center justify-center text-center ${className}`}
      >
        <span className="text-lg font-extrabold tracking-tight text-white">
          MERI POBO
        </span>
        <span className="text-xs font-semibold text-slate-300">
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
      </defs>

      <image
        href="./assets/meri-pobo-emblem.png"
        x="0"
        y="0"
        width="1270"
        height="1239"
        clipPath={`url(#${clipId})`}
        onError={() => setImgError(true)}
      />

      <text
        fill="#FFFFFF"
        fontSize="126"
        fontWeight="800"
        letterSpacing="14"
        style={{ fontFamily: 'var(--font-display)' }}
      >
        <textPath href={`#${arcId}`} startOffset="50%" textAnchor="middle">
          MERI POBO
        </textPath>
      </text>

      <text
        x="635"
        y="1186"
        textAnchor="middle"
        fill="#FFFFFF"
        fontSize="82"
        fontWeight="800"
        letterSpacing="5"
        style={{ fontFamily: 'var(--font-display)' }}
      >
        AGROPECUÁRIA LTDA
      </text>
    </svg>
  );
}
