import { useEffect, useRef } from 'react';

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  col: string;
}

interface Flake {
  x: number;
  y: number;
  r: number;
  vy: number;
  vx: number;
}

const BURST_EVENT = 'festive:confetti-burst';
const PALETTE = ['#c42336', '#d4a038', '#154e34', '#8bc3db'];

export function triggerConfettiBurst(
  ev?: { clientX?: number; clientY?: number },
): void {
  if (typeof window === 'undefined') return;
  if (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    return;
  }
  window.dispatchEvent(
    new CustomEvent(BURST_EVENT, {
      detail: {
        x: ev?.clientX,
        y: ev?.clientY,
      },
    }),
  );
}

export function SnowConfettiCanvas() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) {
      return;
    }
    if (
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }

    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext('2d');
    } catch {
      return;
    }
    if (!ctx) return;

    let width = (canvas.width = window.innerWidth);
    let height = (canvas.height = window.innerHeight);

    const onResize = () => {
      width = canvas.width = window.innerWidth;
      height = canvas.height = window.innerHeight;
    };
    window.addEventListener('resize', onResize);

    const flakes: Flake[] = Array.from({ length: 38 }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      r: 1.5 + Math.random() * 2.2,
      vy: 0.32 + Math.random() * 0.62,
      vx: -0.2 + Math.random() * 0.4,
    }));
    const sparks: Spark[] = [];

    const onBurst = (e: Event) => {
      const detail = (e as CustomEvent<{ x?: number; y?: number }>).detail;
      const cx = detail?.x || width / 2;
      const cy = detail?.y || height / 2;
      for (let i = 0; i < 18; i += 1) {
        const angle = (Math.PI * 2 * i) / 18;
        sparks.push({
          x: cx,
          y: cy,
          vx: Math.cos(angle) * (2 + Math.random() * 3),
          vy: Math.sin(angle) * (2 + Math.random() * 3),
          life: 32,
          col: PALETTE[i % PALETTE.length]!,
        });
      }
    };
    window.addEventListener(BURST_EVENT, onBurst);

    let rafId = 0;
    const tick = () => {
      if (!ctx) return;
      ctx.clearRect(0, 0, width, height);

      for (const f of flakes) {
        f.y += f.vy;
        f.x += f.vx;
        if (f.y > height) {
          f.y = -4;
          f.x = Math.random() * width;
        }
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
        ctx.fill();
      }

      for (let i = sparks.length - 1; i >= 0; i -= 1) {
        const s = sparks[i]!;
        s.x += s.vx;
        s.y += s.vy;
        s.vy += 0.1;
        s.life -= 1;
        ctx.fillStyle = s.col;
        ctx.fillRect(s.x, s.y, 4.5, 4.5);
        if (s.life <= 0) sparks.splice(i, 1);
      }

      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      window.removeEventListener(BURST_EVENT, onBurst);
    };
  }, []);

  return (
    <canvas
      id="snow-fx"
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-40 h-full w-full"
    />
  );
}
