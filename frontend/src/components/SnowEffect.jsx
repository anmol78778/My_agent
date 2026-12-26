import { useEffect, useRef } from "react";

const createFlake = (width, height, randomY = false) => {
  const depth = Math.random(); // 0 = far/small, 1 = near/larger
  const isCrystal = Math.random() < 0.14;
  return {
    x: Math.random() * width,
    y: randomY ? Math.random() * height : -10 - Math.random() * 40,
    radius: isCrystal ? 2.1 + depth * 1.9 : 0.7 + depth * 1.85,
    speedY: 0.28 + depth * 0.85,
    speedX: (Math.random() - 0.5) * 0.22,
    swayAmp: 0.18 + Math.random() * 0.45,
    swaySpeed: 0.008 + Math.random() * 0.014,
    phase: Math.random() * Math.PI * 2,
    opacity: 0.22 + depth * 0.62,
    isCrystal,
    rotation: Math.random() * Math.PI,
    rotSpeed: (Math.random() - 0.5) * 0.012,
    vx: 0,
  };
};

const drawCrystal = (ctx, x, y, r, rotation, alpha) => {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  ctx.strokeStyle = `rgba(226, 240, 255, ${alpha})`;
  ctx.lineWidth = 0.8;
  ctx.lineCap = "round";

  for (let i = 0; i < 3; i += 1) {
    ctx.beginPath();
    ctx.moveTo(-r, 0);
    ctx.lineTo(r, 0);
    ctx.stroke();
    ctx.rotate(Math.PI / 3);
  }
  ctx.restore();
};

/**
 * Full-viewport ambient snowfall & ice crystal overlay.
 * Strictly pointer-events-none so it never blocks typing, clicks, or scrolling.
 */
export function SnowfallOverlay({ active = true }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    if (!active) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    let flakes = [];
    let rafId = null;
    let paused = document.hidden;
    let pointerX = -9999;
    let pointerY = -9999;

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const targetCount = Math.min(90, Math.max(36, Math.floor(width / 16)));
      if (flakes.length === 0) {
        flakes = Array.from({ length: targetCount }, () =>
          createFlake(width, height, true)
        );
      } else if (flakes.length < targetCount) {
        for (let i = flakes.length; i < targetCount; i += 1) {
          flakes.push(createFlake(width, height, true));
        }
      } else if (flakes.length > targetCount) {
        flakes.length = targetCount;
      }
    };

    const drawStatic = () => {
      ctx.clearRect(0, 0, width, height);
      for (const f of flakes) {
        if (f.isCrystal) {
          drawCrystal(ctx, f.x, f.y, f.radius, f.rotation, f.opacity * 0.8);
        } else {
          ctx.beginPath();
          ctx.arc(f.x, f.y, f.radius, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(235, 244, 255, ${f.opacity * 0.7})`;
          ctx.fill();
        }
      }
    };

    const tick = () => {
      if (paused) {
        rafId = null;
        return;
      }

      ctx.clearRect(0, 0, width, height);

      for (const f of flakes) {
        f.phase += f.swaySpeed;
        const sway = Math.sin(f.phase) * f.swayAmp;

        // Gentle cursor breeze (passive, never blocks events)
        const dx = f.x - pointerX;
        const dy = f.y - pointerY;
        const distSq = dx * dx + dy * dy;
        if (distSq < 110 * 110 && distSq > 1) {
          const dist = Math.sqrt(distSq);
          const force = (1 - dist / 110) * 0.25;
          f.vx += (dx / dist) * force;
        }
        f.vx *= 0.94;

        f.x += f.speedX + sway + f.vx;
        f.y += f.speedY;
        f.rotation += f.rotSpeed;

        if (f.y > height + 12) {
          Object.assign(f, createFlake(width, height, false));
        }
        if (f.x > width + 12) f.x = -10;
        if (f.x < -12) f.x = width + 10;

        if (f.isCrystal) {
          drawCrystal(ctx, f.x, f.y, f.radius, f.rotation, f.opacity);
        } else {
          ctx.beginPath();
          ctx.arc(f.x, f.y, f.radius, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(238, 246, 255, ${f.opacity})`;
          ctx.fill();
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    const onVisibilityChange = () => {
      paused = document.hidden;
      if (!paused && !prefersReducedMotion && rafId === null) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const onMouseMove = (e) => {
      pointerX = e.clientX;
      pointerY = e.clientY;
    };

    const onMouseLeave = () => {
      pointerX = -9999;
      pointerY = -9999;
    };

    resize();
    if (prefersReducedMotion) {
      drawStatic();
    } else {
      rafId = window.requestAnimationFrame(tick);
    }

    window.addEventListener("resize", resize, { passive: true });
    document.addEventListener("visibilitychange", onVisibilityChange);
    if (!prefersReducedMotion) {
      window.addEventListener("mousemove", onMouseMove, { passive: true });
      window.addEventListener("mouseleave", onMouseLeave, { passive: true });
    }

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseleave", onMouseLeave);
      ctx.clearRect(0, 0, width, height);
    };
  }, [active]);

  if (!active) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-[5]"
    />
  );
}

/**
 * Organic snow drift + perched rolling snowball resting along the top edge
 * of the chat composer card (inspired by the viral winter chat UI).
 */
export function ComposerSnowCap({ active = true }) {
  if (!active) return null;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute -top-[12px] left-[2px] right-[2px] z-20 select-none overflow-visible"
    >
      {/* Rolling snowball perched delicately on the snow bank */}
      <div className="snowball-track absolute -top-[11px] left-[6%] right-[6%] h-6 overflow-visible">
        <div className="snowball-mover absolute bottom-0 left-0 size-[19px]">
          <div className="snowball-body relative size-full rounded-full bg-[radial-gradient(circle_at_35%_30%,#ffffff_0%,#edf3fa_58%,#cfdbe9_100%)] shadow-[0_2px_6px_rgba(0,0,0,0.45),0_0_8px_rgba(186,230,253,0.35)]">
            <span className="absolute left-[4px] top-[3px] size-[5px] rounded-full bg-white/90 blur-[0.5px]" />
          </div>
        </div>
      </div>

      {/* Layered SVG snow drift hugging the rounded composer top */}
      <svg
        viewBox="0 0 672 22"
        preserveAspectRatio="none"
        className="block h-[17px] w-full drop-shadow-[0_-1px_4px_rgba(186,230,253,0.18)]"
      >
        <defs>
          <linearGradient id="snowCapFill" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.98" />
            <stop offset="55%" stopColor="#eef5fc" stopOpacity="0.95" />
            <stop offset="100%" stopColor="#d7e4f2" stopOpacity="0.92" />
          </linearGradient>
          <linearGradient id="snowCapShade" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#cfe0f2" stopOpacity="0.5" />
            <stop offset="100%" stopColor="#94a3b8" stopOpacity="0.15" />
          </linearGradient>
        </defs>

        {/* Soft icy edge shadow along composer border */}
        <path
          d="M2,16 C8,11 26,6 54,7 C86,8 112,5 152,7 C194,9 224,4 274,6 C318,8 352,4 398,6 C448,8 486,4 536,6 C582,8 624,5 654,9 C665,10.5 669,13 670,16 L670,18 L2,18 Z"
          fill="url(#snowCapShade)"
        />

        {/* Primary organic snow drift */}
        <path
          d="M0,15 C4,8.5 18,4.2 42,4.5 C68,4.8 92,7.2 126,5.8 C162,4.2 192,2.6 232,4.8 C268,6.6 300,3.2 338,3.6 C378,4.0 412,6.4 452,4.4 C490,2.5 526,3.8 566,5.5 C602,7.0 634,3.8 656,6.8 C666,8.2 670,11.2 672,15 L672,16.5 C664,15.5 648,14.8 626,15.2 C584,16 530,15 470,15.5 C410,16 340,14.8 270,15.4 C200,16 125,14.8 64,15.2 C30,15.4 10,15.8 0,16.5 Z"
          fill="url(#snowCapFill)"
        />

        {/* Subtle glistening top specular highlight */}
        <path
          d="M42,5.8 C85,6.4 140,4.5 195,4.2 M290,4.6 C332,4.2 372,5.2 420,5.2 M505,4.1 C552,4.5 604,5.4 646,6.5"
          fill="none"
          stroke="rgba(255,255,255,0.85)"
          strokeWidth="1.2"
          strokeLinecap="round"
        />

        {/* Tasteful delicate micro-icicles near corners */}
        <path
          d="M22,15 L24,21.2 L26,15 Z M36,15 L37.3,18.8 L38.6,15 Z M634,15 L635.5,19.4 L637,15 Z M646,15 L648.2,21.5 L650.2,15 Z"
          fill="rgba(220,238,255,0.68)"
        />
      </svg>

      {/* Subtle frost glow along the top rim of the composer */}
      <div className="snow-frost-shimmer absolute bottom-[1px] left-4 right-4 h-[1px] rounded-full bg-gradient-to-r from-transparent via-sky-200/70 to-transparent" />
    </div>
  );
}
