import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { SnowConfettiCanvas } from './FestiveAtmosphere.js';

export function FestiveShell({
  children,
  bgClassName,
  rightSlot,
  leftSlot,
}: {
  children: ReactNode;
  bgClassName?: string;
  rightSlot?: ReactNode;
  leftSlot?: ReactNode;
}) {
  return (
    <div
      className={`min-h-screen w-full overflow-x-hidden text-[#221d1a] ${
        bgClassName ?? 'bg-[#f7f4ed]'
      }`}
    >
      <SnowConfettiCanvas />
      <div className="ticking-trim" aria-hidden="true" />

      {/* Delicate Swinging Garland */}
      <div className="garland-sky" aria-hidden="true">
        <svg
          width="100%"
          height="100%"
          preserveAspectRatio="xMidYMin slice"
          viewBox="0 0 1440 86"
          fill="none"
        >
          <path
            d="M-10 6 Q 320 48 640 10 T 1450 6"
            stroke="#154e34"
            strokeWidth="5"
            strokeLinecap="round"
          />
          <circle cx="190" cy="28" r="5" fill="#d4a038" />
          <circle cx="480" cy="24" r="5" fill="#c42336" />
          <circle cx="960" cy="24" r="5" fill="#8bc3db" />
          <circle cx="1240" cy="26" r="5" fill="#d4a038" />
          <g className="sway" style={{ transformBox: 'fill-box' }}>
            <line
              x1="720"
              y1="14"
              x2="720"
              y2="48"
              stroke="#d4a038"
              strokeWidth="1.3"
            />
            <path
              d="M720 44L724 54L735 55L726 62L729 73L720 67L711 73L714 62L705 55L716 54Z"
              fill="#d4a038"
            />
          </g>
        </svg>
      </div>

      <header className="relative z-20 mx-auto -mt-5 flex max-w-[1340px] flex-wrap items-center justify-between gap-3 px-4 sm:-mt-6 sm:px-8">
        <div className="flex flex-wrap items-center gap-3">
          <Link
            to="/"
            className="bodoni inline-flex min-h-[44px] items-center text-2xl font-medium tracking-tight text-[#154e34] no-underline sm:text-[28px]"
          >
            Winter <em className="ml-1 text-[#c42336] italic">Jubilee</em>
          </Link>
          {leftSlot}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {rightSlot ?? (
            <span className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#511a39]">
              Dec 25 → Jan 1
            </span>
          )}
        </div>
      </header>

      <main className="relative z-10 pb-20">{children}</main>
    </div>
  );
}
