import { useEffect, useRef } from 'react';
import earthTextureUrl from '../../assets/earth_texture.png';

const SIZE = 320;
const ROTATION_SECONDS = 38;
const TILT = 0.36;

export function RotatingEarth({ className }: { className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    let raf = 0;
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = earthTextureUrl;

    img.onload = () => {
      if (cancelled) return;
      const tw = img.naturalWidth;
      const th = img.naturalHeight;
      const tc = document.createElement('canvas');
      tc.width = tw;
      tc.height = th;
      const tctx = tc.getContext('2d');
      if (!tctx) return;
      tctx.drawImage(img, 0, 0);
      const tex = tctx.getImageData(0, 0, tw, th).data;

      const n = SIZE * SIZE;
      const lonU = new Float32Array(n);
      const latRow = new Int32Array(n);
      const shade = new Float32Array(n);
      const rim = new Float32Array(n);
      const alpha = new Uint8ClampedArray(n);
      const r = SIZE / 2;
      const ct = Math.cos(TILT);
      const st = Math.sin(TILT);
      const L = [-0.45, -0.55, 0.7] as const;
      const ll = Math.hypot(L[0], L[1], L[2]);

      for (let py = 0; py < SIZE; py++) {
        for (let px = 0; px < SIZE; px++) {
          const i = py * SIZE + px;
          const x = (px + 0.5 - r) / r;
          const y = (py + 0.5 - r) / r;
          const d2 = x * x + y * y;
          if (d2 > 1) continue;
          const dist = Math.sqrt(d2);
          const edge = Math.min(1, (1 - dist) * r * 1.2);
          alpha[i] = Math.round(255 * edge);
          const z = Math.sqrt(Math.max(0, 1 - d2));
          const yy = y * ct - z * st;
          const zz = y * st + z * ct;
          const lat = Math.asin(Math.max(-1, Math.min(1, -yy)));
          const lon = Math.atan2(x, zz);
          lonU[i] = ((lon / (2 * Math.PI) + 0.5) * tw) % tw;
          latRow[i] = Math.min(th - 1, Math.max(0, Math.floor((0.5 - lat / Math.PI) * th)));
          const lambert = Math.max(0, (x * L[0] + y * L[1] + z * L[2]) / ll);
          shade[i] = 0.45 + 0.75 * lambert;
          rim[i] = Math.pow(1 - z, 2.4);
        }
      }

      const out = ctx.createImageData(SIZE, SIZE);
      const od = out.data;
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const start = performance.now();

      const draw = (now: number) => {
        const offset = (((now - start) / 1000 / ROTATION_SECONDS) * tw) % tw;
        for (let i = 0; i < n; i++) {
          const a = alpha[i];
          const o = i * 4;
          if (a === 0) {
            od[o + 3] = 0;
            continue;
          }
          let u = Math.floor(lonU[i] - offset);
          u = ((u % tw) + tw) % tw;
          const t = (latRow[i] * tw + u) * 4;
          const s = shade[i];
          const g = rim[i];
          od[o] = tex[t] * s + 40 * g;
          od[o + 1] = tex[t + 1] * s + 255 * g;
          od[o + 2] = tex[t + 2] * s + 170 * g;
          od[o + 3] = a;
        }
        ctx.putImageData(out, 0, 0);
        if (!reduce && !cancelled) {
          raf = requestAnimationFrame(draw);
        }
      };

      raf = requestAnimationFrame(draw);
    };

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      width={SIZE}
      height={SIZE}
      className={className}
      role="img"
      aria-label="Rotating holographic Earth"
    />
  );
}
