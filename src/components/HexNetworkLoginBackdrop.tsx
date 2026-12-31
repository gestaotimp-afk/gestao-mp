import { useId, useMemo } from 'react';

interface Point {
  x: number;
  y: number;
}

interface HexCell {
  cx: number;
  cy: number;
  r: number;
}

interface EdgeSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  key: string;
}

interface RoamingLight {
  id: string;
  left: string;
  top: string;
  size: number;
  coreSize: number;
  color: string;
  glowColor: string;
  animClass: string;
  duration: string;
  delay: string;
}

function getHexVertices(cx: number, cy: number, r: number): Point[] {
  const pts: Point[] = [];
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 3) * i;
    pts.push({
      x: Number((cx + r * Math.cos(angle)).toFixed(2)),
      y: Number((cy + r * Math.sin(angle)).toFixed(2)),
    });
  }
  return pts;
}

function polygonPoints(pts: Point[]): string {
  return pts.map((p) => `${p.x},${p.y}`).join(' ');
}

function buildPolylinePath(pts: Point[]): string {
  return pts
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x} ${p.y}`)
    .join(' ');
}

function makeEdgeKey(a: Point, b: Point): string {
  const p1 = `${Math.round(a.x / 2)},${Math.round(a.y / 2)}`;
  const p2 = `${Math.round(b.x / 2)},${Math.round(b.y / 2)}`;
  return p1 < p2 ? `${p1}|${p2}` : `${p2}|${p1}`;
}

export function HexNetworkLoginBackdrop({ boosted = false }: { boosted?: boolean }) {
  const uid = useId().replace(/:/g, '');
  const glowId = `hex-glow-${uid}`;
  const softGlowId = `hex-soft-glow-${uid}`;
  const sheenGradId = `hex-sheen-grad-${uid}`;

  const geometry = useMemo(() => {
    const R = 112;
    const H = Math.sqrt(3) * R;
    const stepX = 1.5 * R;
    const originX = 875;
    const originY = 175;

    const gridCenter = (col: number, row: number, radius = R): HexCell => ({
      cx: originX + col * stepX,
      cy: originY + row * H + (col % 2 !== 0 ? H / 2 : 0),
      r: radius,
    });

    // Expanded interconnected hexagon network reaching close to the left login menu
    const primaryCells: HexCell[] = [
      gridCenter(-1, 0),
      gridCenter(-1, 1),
      gridCenter(0, 0),
      gridCenter(0, 1),
      gridCenter(0, 2),
      gridCenter(1, 0),
      gridCenter(1, 1),
      gridCenter(1, 2),
      gridCenter(2, 0),
      gridCenter(2, 1),
      gridCenter(2, 2),
      gridCenter(3, 0),
      gridCenter(3, 1),
      gridCenter(4, 1),
    ];

    // Secondary thinner layered offset wireframe hexagons spanning closer to the menu
    const secondaryOffset = { dx: 42, dy: 58 };
    const secondaryCells: HexCell[] = [
      gridCenter(-1, 0),
      gridCenter(-1, 1),
      gridCenter(0, 0),
      gridCenter(0, 1),
      gridCenter(0, 2),
      gridCenter(1, 0),
      gridCenter(1, 1),
      gridCenter(2, 1),
      gridCenter(2, 2),
      gridCenter(3, 0),
      gridCenter(3, 1),
    ].map((c) => ({
      cx: c.cx + secondaryOffset.dx,
      cy: c.cy + secondaryOffset.dy,
      r: R * 0.98,
    }));

    // Additional open offset ghost outlines reaching subtly beside the login card
    const accentOutlineCells: HexCell[] = [
      { cx: 565, cy: 255, r: 108 },
      { cx: 615, cy: 645, r: 112 },
      { cx: 1465, cy: 135, r: 108 },
      { cx: 1555, cy: 525, r: 120 },
      { cx: 815, cy: 485, r: 112 },
    ];

    // Deduplicate primary edges & collect unique vertex nodes
    const edgeMap = new Map<string, EdgeSegment>();
    const nodeMap = new Map<string, Point>();

    for (const cell of primaryCells) {
      const verts = getHexVertices(cell.cx, cell.cy, cell.r);
      for (let i = 0; i < 6; i++) {
        const a = verts[i];
        const b = verts[(i + 1) % 6];
        const eKey = makeEdgeKey(a, b);
        if (!edgeMap.has(eKey)) {
          edgeMap.set(eKey, { x1: a.x, y1: a.y, x2: b.x, y2: b.y, key: eKey });
        }
        const nKey = `${Math.round(a.x / 2)},${Math.round(a.y / 2)}`;
        if (!nodeMap.has(nKey)) {
          nodeMap.set(nKey, a);
        }
      }
    }

    // Build exact glowing circuit trails along the expanded honeycomb edges
    const v = (col: number, row: number) =>
      getHexVertices(gridCenter(col, row).cx, gridCenter(col, row).cy, R);

    const energyPaths: Array<{
      id: string;
      d: string;
      color: string;
      duration: string;
      delay: string;
      dash: string;
      width: number;
    }> = [
      {
        id: 'e1',
        d: buildPolylinePath([v(-1, 0)[3], v(-1, 0)[2], v(-1, 0)[1], v(0, 0)[3], v(0, 0)[4], v(1, 0)[3], v(2, 0)[3]]),
        color: '#38bdf8',
        duration: '5.8s',
        delay: '0s',
        dash: '135 660',
        width: 5.5,
      },
      {
        id: 'e2',
        d: buildPolylinePath([v(-1, 1)[3], v(-1, 1)[2], v(0, 2)[3], v(0, 2)[2], v(1, 2)[3], v(2, 2)[3]]),
        color: '#22d3ee',
        duration: '6.8s',
        delay: '-1.9s',
        dash: '145 680',
        width: 5,
      },
      {
        id: 'e3',
        d: buildPolylinePath([v(2, 0)[5], v(2, 0)[0], v(2, 0)[1], v(2, 1)[0], v(3, 1)[4], v(4, 1)[3], v(4, 1)[2]]),
        color: '#34d399',
        duration: '6.4s',
        delay: '-3.1s',
        dash: '125 650',
        width: 5,
      },
      {
        id: 'e4',
        d: buildPolylinePath([v(0, 1)[2], v(1, 2)[3], v(1, 2)[4], v(2, 2)[3], v(2, 2)[2], v(2, 2)[1]]),
        color: '#38bdf8',
        duration: '7.4s',
        delay: '-0.8s',
        dash: '150 720',
        width: 5.5,
      },
      {
        id: 'e5',
        d: buildPolylinePath([v(2, 2)[0], v(2, 1)[1], v(2, 1)[2], v(1, 1)[0], v(1, 1)[5], v(0, 0)[0], v(-1, 0)[1]]),
        color: '#22d3ee',
        duration: '6.1s',
        delay: '-4.2s',
        dash: '125 660',
        width: 4.5,
      },
      {
        id: 'e6',
        d: buildPolylinePath([v(0, 0)[4], v(0, 0)[5], v(1, 0)[4], v(2, 0)[3], v(1, 1)[4], v(0, 1)[0]]),
        color: '#34d399',
        duration: '8.1s',
        delay: '-2.5s',
        dash: '130 700',
        width: 4.5,
      },
      {
        id: 'e7',
        d: buildPolylinePath([v(-1, 0)[4], v(-1, 0)[3], v(-1, 1)[4], v(-1, 1)[3], v(0, 1)[3], v(0, 2)[4]]),
        color: '#38bdf8',
        duration: '5.4s',
        delay: '-1.3s',
        dash: '115 580',
        width: 5,
      },
    ];

    // Soft glowing inner hexagon cavities breathing between the shapes across the expanded area
    const glowingCells = [
      { ...gridCenter(-1, 1), color: 'rgba(14, 165, 233, 0.16)', delay: '-2.2s', duration: '6.1s' },
      { ...gridCenter(0, 0), color: 'rgba(16, 185, 129, 0.15)', delay: '-0.5s', duration: '6.6s' },
      { ...gridCenter(1, 1), color: 'rgba(14, 165, 233, 0.22)', delay: '0s', duration: '5.2s' },
      { ...gridCenter(2, 1), color: 'rgba(16, 185, 129, 0.19)', delay: '-1.8s', duration: '6.4s' },
      { ...gridCenter(0, 1), color: 'rgba(56, 189, 248, 0.18)', delay: '-3.1s', duration: '5.8s' },
      { ...gridCenter(2, 0), color: 'rgba(6, 182, 212, 0.16)', delay: '-0.9s', duration: '6.9s' },
      { ...gridCenter(1, 2), color: 'rgba(52, 211, 153, 0.16)', delay: '-2.6s', duration: '7.1s' },
    ];

    // Floating geometric extension stubs reaching gently toward the left menu edge
    const stubLines: Array<{ x1: number; y1: number; x2: number; y2: number; w: number; op: number }> = [
      { x1: 520, y1: 272, x2: 595, y2: 272, w: 2.2, op: 0.34 },
      { x1: 515, y1: 465, x2: 598, y2: 465, w: 2.6, op: 0.42 },
      { x1: 545, y1: 710, x2: 645, y2: 710, w: 2.2, op: 0.36 },
      { x1: 710, y1: 120, x2: 795, y2: 120, w: 3, op: 0.52 },
      { x1: 695, y1: 375, x2: 770, y2: 375, w: 2.2, op: 0.38 },
      { x1: 765, y1: 685, x2: 660, y2: 840, w: 3, op: 0.5 },
      { x1: 780, y1: 695, x2: 675, y2: 850, w: 3, op: 0.5 },
      { x1: 1470, y1: 72, x2: 1565, y2: 185, w: 2, op: 0.35 },
      { x1: 1480, y1: 585, x2: 1595, y2: 585, w: 3.2, op: 0.48 },
      { x1: 1220, y1: 765, x2: 1320, y2: 895, w: 2, op: 0.35 },
      { x1: 1295, y1: 14, x2: 1400, y2: 14, w: 1.8, op: 0.25 },
      { x1: 1090, y1: 855, x2: 1185, y2: 855, w: 2, op: 0.3 },
    ];

    // Key junction nodes to softly pulse with light across the expanded grid
    const pulseNodes = [
      v(-1, 0)[3],
      v(-1, 1)[2],
      v(-1, 1)[0],
      v(0, 0)[0],
      v(0, 0)[1],
      v(0, 1)[0],
      v(0, 2)[3],
      v(1, 1)[3],
      v(1, 1)[0],
      v(2, 0)[3],
      v(2, 1)[2],
      v(2, 1)[0],
      v(2, 2)[3],
      v(3, 1)[4],
    ];

    // Moving glowing lights roaming smoothly across the ENTIRE screen (including around & behind the login menu)
    const roamingLights: RoamingLight[] = [
      { id: 'r1', left: '6%', top: '12%', size: 42, coreSize: 7, color: '#e0f2fe', glowColor: 'rgba(56, 189, 248, 0.75)', animClass: 'animate-roam-light-a', duration: '15s', delay: '0s' },
      { id: 'r2', left: '22%', top: '26%', size: 32, coreSize: 5.5, color: '#d1fae5', glowColor: 'rgba(52, 211, 153, 0.72)', animClass: 'animate-roam-light-b', duration: '18s', delay: '-4s' },
      { id: 'r3', left: '14%', top: '78%', size: 48, coreSize: 8, color: '#e0f2fe', glowColor: 'rgba(14, 165, 233, 0.78)', animClass: 'animate-roam-light-c', duration: '17s', delay: '-7s' },
      { id: 'r4', left: '30%', top: '86%', size: 36, coreSize: 6, color: '#cffafe', glowColor: 'rgba(34, 211, 238, 0.72)', animClass: 'animate-roam-light-d', duration: '14s', delay: '-2.5s' },
      { id: 'r5', left: '38%', top: '18%', size: 30, coreSize: 5, color: '#f0f9ff', glowColor: 'rgba(56, 189, 248, 0.68)', animClass: 'animate-roam-light-b', duration: '16s', delay: '-9s' },
      { id: 'r6', left: '44%', top: '52%', size: 54, coreSize: 8.5, color: '#e0f2fe', glowColor: 'rgba(14, 165, 233, 0.85)', animClass: 'animate-roam-light-a', duration: '19s', delay: '-5.5s' },
      { id: 'r7', left: '49%', top: '34%', size: 34, coreSize: 6, color: '#d1fae5', glowColor: 'rgba(16, 185, 129, 0.72)', animClass: 'animate-roam-light-d', duration: '13.5s', delay: '-6s' },
      { id: 'r8', left: '41%', top: '72%', size: 38, coreSize: 6.5, color: '#cffafe', glowColor: 'rgba(34, 211, 238, 0.75)', animClass: 'animate-roam-light-c', duration: '16.5s', delay: '-11s' },
      { id: 'r9', left: '53%', top: '15%', size: 50, coreSize: 8, color: '#e0f2fe', glowColor: 'rgba(56, 189, 248, 0.82)', animClass: 'animate-roam-light-c', duration: '20s', delay: '-3s' },
      { id: 'r10', left: '48%', top: '88%', size: 40, coreSize: 7, color: '#d1fae5', glowColor: 'rgba(52, 211, 153, 0.78)', animClass: 'animate-roam-light-a', duration: '15.5s', delay: '-8.2s' },
      { id: 'r11', left: '33%', top: '44%', size: 28, coreSize: 5, color: '#f0f9ff', glowColor: 'rgba(125, 211, 252, 0.7)', animClass: 'animate-roam-light-d', duration: '14.5s', delay: '-1.5s' },
      { id: 'r12', left: '61%', top: '48%', size: 32, coreSize: 5.5, color: '#cffafe', glowColor: 'rgba(34, 211, 238, 0.75)', animClass: 'animate-roam-light-b', duration: '17.5s', delay: '-10s' },
      { id: 'r13', left: '72%', top: '22%', size: 44, coreSize: 7, color: '#d1fae5', glowColor: 'rgba(16, 185, 129, 0.78)', animClass: 'animate-roam-light-a', duration: '18.5s', delay: '-6.5s' },
      { id: 'r14', left: '84%', top: '76%', size: 42, coreSize: 7, color: '#e0f2fe', glowColor: 'rgba(56, 189, 248, 0.8)', animClass: 'animate-roam-light-c', duration: '16s', delay: '-4.8s' },
      { id: 'r15', left: '91%', top: '28%', size: 52, coreSize: 8.5, color: '#cffafe', glowColor: 'rgba(14, 165, 233, 0.85)', animClass: 'animate-roam-light-b', duration: '19.5s', delay: '-12s' },
      { id: 'r16', left: '8%', top: '48%', size: 34, coreSize: 5.5, color: '#e0f2fe', glowColor: 'rgba(56, 189, 248, 0.7)', animClass: 'animate-roam-light-d', duration: '16.5s', delay: '-9.4s' },
      { id: 'r17', left: '19%', top: '62%', size: 26, coreSize: 4.5, color: '#d1fae5', glowColor: 'rgba(52, 211, 153, 0.68)', animClass: 'animate-roam-light-a', duration: '13s', delay: '-3.7s' },
      { id: 'r18', left: '66%', top: '82%', size: 36, coreSize: 6, color: '#f0f9ff', glowColor: 'rgba(56, 189, 248, 0.75)', animClass: 'animate-roam-light-d', duration: '17s', delay: '-8.8s' },
    ];

    return {
      primaryCells,
      secondaryCells,
      accentOutlineCells,
      edges: Array.from(edgeMap.values()),
      nodes: Array.from(nodeMap.values()),
      energyPaths,
      glowingCells,
      stubLines,
      pulseNodes,
      roamingLights,
    };
  }, []);

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 overflow-hidden z-0 select-none bg-black"
    >
      {/* Pure deep black canvas with subtle obsidian radial depth */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(circle at 64% 48%, #07111f 0%, #03070e 48%, #000000 100%)',
        }}
      />

      {/* Ambient luminous aura behind the expanded hexagonal network */}
      <div
        className={`hidden sm:block absolute right-0 top-1/2 -translate-y-1/2 w-[68vw] max-w-[1060px] h-[68vw] max-h-[1060px] rounded-full transition-opacity duration-500 ${
          boosted ? 'opacity-100' : 'opacity-85'
        } animate-hex-network-aura`}
        style={{
          background:
            'radial-gradient(circle, rgba(14,165,233,0.20) 0%, rgba(16,185,129,0.10) 42%, rgba(0,0,0,0) 72%)',
        }}
      />

      {/* Crisp full-bleed vector hexagon network with animated glowing energy pulses */}
      <svg
        viewBox="0 0 1600 900"
        preserveAspectRatio="xMidYMid slice"
        className={`absolute inset-0 w-full h-full transition-all duration-500 ${
          boosted ? 'brightness-125 saturate-125' : ''
        }`}
      >
        <defs>
          <linearGradient id={sheenGradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#0ea5e9" stopOpacity="0" />
            <stop offset="50%" stopColor="#38bdf8" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#10b981" stopOpacity="0" />
          </linearGradient>

          {/* filterUnits="userSpaceOnUse" prevents any rectangular clipping box around glows */}
          <filter
            id={glowId}
            filterUnits="userSpaceOnUse"
            x="-100"
            y="-100"
            width="1800"
            height="1100"
          >
            <feGaussianBlur stdDeviation="5.5" result="blur1" />
            <feGaussianBlur stdDeviation="12" result="blur2" />
            <feMerge>
              <feMergeNode in="blur2" />
              <feMergeNode in="blur1" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>

          <filter
            id={softGlowId}
            filterUnits="userSpaceOnUse"
            x="-100"
            y="-100"
            width="1800"
            height="1100"
          >
            <feGaussianBlur stdDeviation="24" />
          </filter>
        </defs>

        {/* Soft luminous mist inside selected hexagon cavities */}
        <g>
          {geometry.glowingCells.map((cell, i) => (
            <polygon
              key={`glow-cell-${i}`}
              points={polygonPoints(getHexVertices(cell.cx, cell.cy, cell.r * 0.92))}
              fill={cell.color}
              filter={`url(#${softGlowId})`}
              className="animate-hex-cell-glow"
              style={{
                animationDuration: boosted ? '2s' : cell.duration,
                animationDelay: cell.delay,
              }}
            />
          ))}
        </g>

        {/* Secondary thinner offset wireframe hexagons */}
        <g fill="none" stroke="#334155" strokeWidth="1.8" opacity="0.48">
          {geometry.secondaryCells.map((cell, i) => (
            <polygon
              key={`sec-${i}`}
              points={polygonPoints(getHexVertices(cell.cx, cell.cy, cell.r))}
            />
          ))}
        </g>

        {/* Open architectural depth outlines */}
        <g fill="none" stroke="#475569" strokeWidth="1.5" opacity="0.3">
          {geometry.accentOutlineCells.map((cell, i) => (
            <polygon
              key={`acc-${i}`}
              points={polygonPoints(getHexVertices(cell.cx, cell.cy, cell.r))}
            />
          ))}
        </g>

        {/* Extending parallel lines & stubs */}
        <g stroke="#475569" strokeLinecap="round">
          {geometry.stubLines.map((line, i) => (
            <line
              key={`stub-${i}`}
              x1={line.x1}
              y1={line.y1}
              x2={line.x2}
              y2={line.y2}
              strokeWidth={line.w}
              opacity={line.op}
            />
          ))}
        </g>

        {/* Primary metallic slate hexagon edges */}
        <g stroke="#475569" strokeWidth="3.8" strokeLinecap="round" opacity="0.72">
          {geometry.edges.map((e) => (
            <line key={e.key} x1={e.x1} y1={e.y1} x2={e.x2} y2={e.y2} />
          ))}
        </g>

        {/* Subtle glowing edge shimmer layer */}
        <g
          fill="none"
          stroke={`url(#${sheenGradId})`}
          strokeWidth="5.5"
          strokeLinecap="round"
          opacity={boosted ? 0.85 : 0.4}
        >
          {geometry.edges.map((e) => (
            <line key={`sh-${e.key}`} x1={e.x1} y1={e.y1} x2={e.x2} y2={e.y2} />
          ))}
        </g>

        {/* Animated luminous energy pulses gliding along exact hexagon edges */}
        <g fill="none" strokeLinecap="round" strokeLinejoin="round" filter={`url(#${glowId})`}>
          {geometry.energyPaths.map((ep) => (
            <path
              key={ep.id}
              d={ep.d}
              stroke={ep.color}
              strokeWidth={boosted ? ep.width + 2 : ep.width}
              strokeDasharray={ep.dash}
              className="animate-hex-energy-flow"
              style={{
                animationDuration: boosted ? '1.8s' : ep.duration,
                animationDelay: ep.delay,
              }}
            />
          ))}
          {geometry.energyPaths.map((ep) => (
            <path
              key={`${ep.id}-core`}
              d={ep.d}
              stroke="#ffffff"
              strokeWidth={boosted ? 2.6 : 1.9}
              strokeDasharray={ep.dash}
              className="animate-hex-energy-flow"
              style={{
                animationDuration: boosted ? '1.8s' : ep.duration,
                animationDelay: ep.delay,
              }}
            />
          ))}
        </g>

        {/* Glowing node ripple halos at key junctions */}
        <g>
          {geometry.pulseNodes.map((pt, i) => (
            <g key={`pnode-${i}`} transform={`translate(${pt.x}, ${pt.y})`}>
              <circle
                r="14"
                fill="none"
                stroke={i % 2 === 0 ? '#38bdf8' : '#34d399'}
                strokeWidth="2.4"
                className="animate-hex-node-ring"
                style={{
                  animationDuration: boosted ? '1.4s' : `${3.4 + (i % 4) * 0.65}s`,
                  animationDelay: `-${i * 0.55}s`,
                }}
              />
              <circle
                r="6.5"
                fill="#e0f2fe"
                opacity="0.95"
                filter={`url(#${glowId})`}
                className="animate-hex-node-core"
                style={{
                  animationDuration: boosted ? '1.2s' : `${2.8 + (i % 3) * 0.6}s`,
                  animationDelay: `-${i * 0.45}s`,
                }}
              />
            </g>
          ))}
        </g>

        {/* Primary vertex nodes styled cleanly for pure black canvas */}
        <g fill="#0f172a" stroke="#64748b" strokeWidth="2.2">
          {geometry.nodes.map((pt, i) => (
            <circle key={`node-${i}`} cx={pt.x} cy={pt.y} r="7.5" />
          ))}
        </g>
      </svg>

      {/* Moving glowing lights drifting smoothly across the entire screen (zero square clipping) */}
      <div className="absolute inset-0 overflow-hidden">
        {geometry.roamingLights.map((light) => (
          <div
            key={light.id}
            className={`absolute rounded-full flex items-center justify-center ${light.animClass}`}
            style={{
              left: light.left,
              top: light.top,
              width: `${light.size}px`,
              height: `${light.size}px`,
              marginLeft: `${-light.size / 2}px`,
              marginTop: `${-light.size / 2}px`,
              background: `radial-gradient(circle, ${light.glowColor} 0%, rgba(14,165,233,0.18) 38%, rgba(0,0,0,0) 72%)`,
              animationDuration: boosted ? '5s' : light.duration,
              animationDelay: light.delay,
            }}
          >
            <span
              className="rounded-full"
              style={{
                width: `${light.coreSize}px`,
                height: `${light.coreSize}px`,
                backgroundColor: light.color,
                boxShadow: `0 0 ${light.coreSize * 2.2}px ${light.glowColor}`,
              }}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
