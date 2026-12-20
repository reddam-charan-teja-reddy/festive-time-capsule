import { Clock, Globe } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

export function formatTimeParts(remainingMs: number) {
  const clamped = Math.max(0, Math.floor(remainingMs / 1000));
  const days = Math.floor(clamped / 86400);
  const hours = Math.floor((clamped % 86400) / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const seconds = clamped % 60;
  return {
    days,
    hours: String(hours).padStart(2, '0'),
    minutes: String(minutes).padStart(2, '0'),
    seconds: String(seconds).padStart(2, '0'),
  };
}

export function formatInTimezone(epochMs: number, timeZone?: string): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
      ...(timeZone ? { timeZone } : {}),
    }).format(new Date(epochMs));
  } catch {
    return new Date(epochMs).toLocaleString();
  }
}

export function CountdownTimer({
  targetEpochMs,
  serverOffsetMs,
  occasionTimezone,
  label,
  onReachZero,
}: {
  targetEpochMs: number;
  serverOffsetMs: number;
  occasionTimezone: string;
  label: string;
  onReachZero?: () => void;
}) {
  const [nowMs, setNowMs] = useState(() => Date.now() + serverOffsetMs);
  const firedRef = useRef(false);
  const retriedRef = useRef(false);
  const onReachZeroRef = useRef(onReachZero);
  onReachZeroRef.current = onReachZero;

  useEffect(() => {
    firedRef.current = false;
    retriedRef.current = false;
  }, [targetEpochMs]);

  useEffect(() => {
    let retryTimer: number | undefined;
    const tick = () => {
      const serverNow = Date.now() + serverOffsetMs;
      setNowMs(serverNow);
      if (serverNow >= targetEpochMs && !firedRef.current) {
        firedRef.current = true;
        onReachZeroRef.current?.();
        retryTimer = window.setTimeout(() => {
          if (!retriedRef.current) {
            retriedRef.current = true;
            onReachZeroRef.current?.();
          }
        }, 2500);
      }
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => {
      clearInterval(id);
      if (retryTimer !== undefined) clearTimeout(retryTimer);
    };
  }, [targetEpochMs, serverOffsetMs]);

  const remaining = Math.max(0, targetEpochMs - nowMs);
  const parts = formatTimeParts(remaining);
  const localTz = Intl.DateTimeFormat().resolvedOptions().timeZone;

  return (
    <div
      aria-live="polite"
      className="w-full min-w-0 rounded-2xl border border-[#221d1a]/12 bg-[#edf5f8]/90 p-3.5 text-[#221d1a] shadow-sm sm:min-w-[275px] sm:w-auto sm:p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] uppercase tracking-wider text-[#c42336]">
        <span className="inline-flex items-center gap-1.5 font-bold">
          <Clock className="h-3.5 w-3.5" />
          {label}
        </span>
        <span className="inline-flex items-center gap-1 font-medium text-[#594f47]">
          <Globe className="h-3.5 w-3.5 text-[#154e34]" />
          <span className="truncate max-w-[140px]">{occasionTimezone}</span>
        </span>
      </div>
      <div className="mt-2.5 grid grid-cols-4 gap-1.5 text-center font-mono sm:gap-2">
        {[
          { val: String(parts.days), unit: 'Days' },
          { val: parts.hours, unit: 'Hrs' },
          { val: parts.minutes, unit: 'Min' },
          { val: parts.seconds, unit: 'Sec' },
        ].map((cell) => (
          <div
            key={cell.unit}
            className="rounded-xl border border-[#221d1a]/10 bg-[#fffdf8] py-2 shadow-[0_2px_6px_rgba(34,29,26,0.05)]"
          >
            <div className="text-2xl font-bold leading-none text-[#154e34] sm:text-3xl">
              {cell.val}
            </div>
            <div className="mt-1 text-[10px] font-semibold uppercase tracking-wider text-[#594f47]">
              {cell.unit}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-1 text-[11px] text-[#594f47]">
        <span>Your time: {formatInTimezone(targetEpochMs)}</span>
        {localTz !== occasionTimezone && (
          <span>
            Occasion ({occasionTimezone}):{' '}
            {formatInTimezone(targetEpochMs, occasionTimezone)}
          </span>
        )}
      </div>
    </div>
  );
}
