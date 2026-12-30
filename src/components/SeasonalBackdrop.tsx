import { useEffect, useRef } from "react";
import { useTheme } from "../context/ThemeContext";

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  phase: number;
  speed: number;
  color: string;
  rot: number;
  vrot: number;
  depth: number; // 0 = far, 1 = mid, 2 = near
  kind: number;
}

interface FireworkRocket {
  x: number;
  y: number;
  vx: number;
  vy: number;
  targetY: number;
  color: string;
  secondary: string;
  style: "peony" | "ring" | "willow";
  trail: { x: number; y: number }[];
}

interface FireworkSpark {
  x: number;
  y: number;
  px: number;
  py: number;
  vx: number;
  vy: number;
  alpha: number;
  decay: number;
  size: number;
  color: string;
  twinkle: boolean;
  gravity: number;
  drag: number;
}

interface Flash {
  x: number;
  y: number;
  r: number;
  alpha: number;
  color: string;
}

interface ShootingStar {
  x: number;
  y: number;
  vx: number;
  vy: number;
  len: number;
  alpha: number;
}

interface Bat {
  x: number;
  y: number;
  vx: number;
  vy: number;
  scale: number;
  phase: number;
}

interface Butterfly {
  x: number;
  y: number;
  vx: number;
  vy: number;
  scale: number;
  phase: number;
  color: string;
}

interface SkylineBuilding {
  xFrac: number;
  wFrac: number;
  h: number;
  windows: { rx: number; ry: number; lit: boolean; phase: number }[];
}

interface PineTree {
  xFrac: number;
  h: number;
  w: number;
  layer: number;
}

function drawCrystalSnowflake(ctx: CanvasRenderingContext2D, r: number) {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    ctx.moveTo(0, 0);
    ctx.lineTo(ca * r, sa * r);
    for (const frac of [0.48, 0.76]) {
      const bx = ca * r * frac;
      const by = sa * r * frac;
      const bLen = r * (frac === 0.48 ? 0.3 : 0.2);
      ctx.moveTo(bx, by);
      ctx.lineTo(bx + Math.cos(a + 0.62) * bLen, by + Math.sin(a + 0.62) * bLen);
      ctx.moveTo(bx, by);
      ctx.lineTo(bx + Math.cos(a - 0.62) * bLen, by + Math.sin(a - 0.62) * bLen);
    }
  }
  ctx.stroke();
}

function drawHeart(ctx: CanvasRenderingContext2D, s: number) {
  ctx.beginPath();
  ctx.moveTo(0, s * 0.3);
  ctx.bezierCurveTo(s * 0.55, -s * 0.35, s * 1.15, s * 0.28, 0, s);
  ctx.bezierCurveTo(-s * 1.15, s * 0.28, -s * 0.55, -s * 0.35, 0, s * 0.3);
  ctx.closePath();
}

function drawSkyLantern(ctx: CanvasRenderingContext2D, s: number, color: string, flicker: number) {
  const w = s * 0.82;
  const h = s * 1.18;

  // Soft outer warm halo
  const halo = ctx.createRadialGradient(0, h * 0.1, 0, 0, h * 0.1, s * 3.1);
  halo.addColorStop(0, `rgba(255, 196, 92, ${0.38 * flicker})`);
  halo.addColorStop(0.45, `rgba(245, 120, 50, ${0.14 * flicker})`);
  halo.addColorStop(1, "rgba(245, 120, 50, 0)");
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(0, h * 0.1, s * 3.1, 0, Math.PI * 2);
  ctx.fill();

  // Paper body with inner warmth gradient
  const body = ctx.createRadialGradient(0, h * 0.25, w * 0.1, 0, 0, h * 1.25);
  body.addColorStop(0, "#fff4c2");
  body.addColorStop(0.42, "#f59e0b");
  body.addColorStop(1, color);
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.moveTo(-w * 0.58, -h);
  ctx.bezierCurveTo(-w * 1.1, -h * 0.35, -w * 0.95, h * 0.55, -w * 0.45, h);
  ctx.lineTo(w * 0.45, h);
  ctx.bezierCurveTo(w * 0.95, h * 0.55, w * 1.1, -h * 0.35, w * 0.58, -h);
  ctx.closePath();
  ctx.fill();

  // Subtle vertical ribs
  ctx.strokeStyle = "rgba(120, 20, 12, 0.22)";
  ctx.lineWidth = 0.7;
  ctx.beginPath();
  ctx.moveTo(-w * 0.28, -h * 0.95);
  ctx.quadraticCurveTo(-w * 0.42, 0, -w * 0.22, h * 0.95);
  ctx.moveTo(w * 0.28, -h * 0.95);
  ctx.quadraticCurveTo(w * 0.42, 0, w * 0.22, h * 0.95);
  ctx.stroke();

  // Gold top/bottom rims & tiny tassel
  ctx.fillStyle = "rgba(250, 214, 120, 0.9)";
  ctx.fillRect(-w * 0.5, -h - 1.5, w, 2);
  ctx.fillRect(-w * 0.42, h - 0.5, w * 0.84, 1.8);
  ctx.strokeStyle = "rgba(250, 204, 100, 0.65)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, h + 1);
  ctx.lineTo(0, h + s * 0.45);
  ctx.stroke();
}

function drawClover(ctx: CanvasRenderingContext2D, r: number) {
  for (let i = 0; i < 4; i++) {
    const a = (Math.PI / 2) * i + Math.PI / 4;
    ctx.save();
    ctx.rotate(a);
    ctx.beginPath();
    ctx.ellipse(r * 0.46, 0, r * 0.48, r * 0.34, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  // Tiny stem
  ctx.strokeStyle = ctx.fillStyle;
  ctx.lineWidth = Math.max(1, r * 0.14);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(r * 0.25, r * 0.7, r * 0.5, r * 1.15);
  ctx.stroke();
}

function drawBlossomPetal(ctx: CanvasRenderingContext2D, r: number) {
  ctx.beginPath();
  ctx.moveTo(0, -r);
  ctx.bezierCurveTo(r * 0.85, -r * 0.55, r * 0.75, r * 0.6, 0, r);
  ctx.bezierCurveTo(-r * 0.75, r * 0.6, -r * 0.85, -r * 0.55, 0, -r);
  ctx.closePath();
  ctx.fill();
}

function drawLeaf(ctx: CanvasRenderingContext2D, r: number) {
  ctx.beginPath();
  ctx.moveTo(0, -r);
  ctx.quadraticCurveTo(r * 0.8, 0, 0, r);
  ctx.quadraticCurveTo(-r * 0.8, 0, 0, -r);
  ctx.closePath();
  ctx.fill();
}

function drawSparkleStar(ctx: CanvasRenderingContext2D, r: number) {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const rad = i % 2 === 0 ? r : r * 0.24;
    const a = (Math.PI / 4) * i;
    const x = Math.cos(a) * rad;
    const y = Math.sin(a) * rad;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
}

function drawEasterEgg(ctx: CanvasRenderingContext2D, r: number, color: string, stripeColor: string) {
  const rx = r * 0.72;
  const ry = r;
  ctx.beginPath();
  ctx.moveTo(0, -ry);
  ctx.bezierCurveTo(rx * 0.95, -ry * 0.85, rx * 1.15, ry * 0.1, rx * 0.92, ry * 0.65);
  ctx.bezierCurveTo(rx * 0.72, ry * 1.05, -rx * 0.72, ry * 1.05, -rx * 0.92, ry * 0.65);
  ctx.bezierCurveTo(-rx * 1.15, ry * 0.1, -rx * 0.95, -ry * 0.85, 0, -ry);
  ctx.closePath();

  const g = ctx.createRadialGradient(-rx * 0.25, -ry * 0.3, 1, 0, 0, ry * 1.2);
  g.addColorStop(0, "#ffffff");
  g.addColorStop(0.35, color);
  g.addColorStop(1, stripeColor);
  ctx.fillStyle = g;
  ctx.fill();

  // Clip decorative pastel zigzag / band inside egg
  ctx.save();
  ctx.clip();
  ctx.strokeStyle = "rgba(255,255,255,0.55)";
  ctx.lineWidth = Math.max(1, r * 0.14);
  ctx.beginPath();
  ctx.moveTo(-rx * 1.2, 0);
  ctx.lineTo(-rx * 0.4, -ry * 0.22);
  ctx.lineTo(0, ry * 0.08);
  ctx.lineTo(rx * 0.4, -ry * 0.22);
  ctx.lineTo(rx * 1.2, 0);
  ctx.stroke();
  ctx.restore();
}

function drawButterfly(ctx: CanvasRenderingContext2D, s: number, flap: number, color: string) {
  const spread = 0.35 + 0.65 * Math.abs(Math.sin(flap));
  ctx.fillStyle = color;
  // Upper wings
  ctx.beginPath();
  ctx.ellipse(-s * 0.55 * spread, -s * 0.25, s * 0.65 * spread, s * 0.45, -0.35, 0, Math.PI * 2);
  ctx.ellipse(s * 0.55 * spread, -s * 0.25, s * 0.65 * spread, s * 0.45, 0.35, 0, Math.PI * 2);
  ctx.fill();
  // Lower wings
  ctx.beginPath();
  ctx.ellipse(-s * 0.38 * spread, s * 0.32, s * 0.42 * spread, s * 0.34, 0.3, 0, Math.PI * 2);
  ctx.ellipse(s * 0.38 * spread, s * 0.32, s * 0.42 * spread, s * 0.34, -0.3, 0, Math.PI * 2);
  ctx.fill();
}

function drawBat(ctx: CanvasRenderingContext2D, s: number, wingFlap: number) {
  const yWing = Math.sin(wingFlap) * s * 0.45;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(-s * 0.55, -s * 0.5 + yWing, -s * 1.2, yWing * 0.8);
  ctx.quadraticCurveTo(-s * 0.65, s * 0.25, -s * 0.22, s * 0.22);
  ctx.lineTo(0, s * 0.35);
  ctx.lineTo(s * 0.22, s * 0.22);
  ctx.quadraticCurveTo(s * 0.65, s * 0.25, s * 1.2, yWing * 0.8);
  ctx.quadraticCurveTo(s * 0.55, -s * 0.5 + yWing, 0, 0);
  ctx.closePath();
  ctx.fill();
}

/** Rich, layered live seasonal background canvas rendered behind the entire app.
 *  Capped at ~30 FPS, pauses automatically when hidden in tray, and respects prefers-reduced-motion. */
export default function SeasonalBackdrop() {
  const { activeTheme } = useTheme();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const themeId = activeTheme.seasonal ? activeTheme.id : null;

  useEffect(() => {
    if (!themeId) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    let w = 0;
    let h = 0;
    let dpr = 1;

    const rand = (min: number, max: number) => min + Math.random() * (max - min);
    const pick = <T,>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)];

    // Deterministic-feel scenic silhouettes built once per resize
    let skyline: SkylineBuilding[] = [];
    let pines: PineTree[] = [];

    const buildScenery = () => {
      skyline = [];
      let cursor = 0;
      while (cursor < 1.04) {
        const wFrac = rand(0.032, 0.072);
        const bh = rand(36, 128);
        const cols = Math.max(2, Math.floor((wFrac * Math.max(w, 900)) / 14));
        const rows = Math.max(2, Math.floor(bh / 18));
        const windows: SkylineBuilding["windows"] = [];
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            if (Math.random() < 0.28) {
              windows.push({
                rx: (c + 0.5) / cols,
                ry: (r + 0.5) / rows,
                lit: true,
                phase: rand(0, Math.PI * 2),
              });
            }
          }
        }
        skyline.push({ xFrac: cursor, wFrac, h: bh, windows });
        cursor += wFrac + rand(-0.004, 0.012);
      }

      pines = [];
      for (let i = 0; i < 28; i++) {
        const layer = i < 16 ? 0 : 1;
        pines.push({
          xFrac: (i / 27) + rand(-0.025, 0.025),
          h: layer === 0 ? rand(58, 118) : rand(38, 78),
          w: layer === 0 ? rand(32, 54) : rand(24, 42),
          layer,
        });
      }
    };

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = window.innerWidth;
      h = window.innerHeight;
      canvas.width = Math.max(1, Math.floor(w * dpr));
      canvas.height = Math.max(1, Math.floor(h * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      buildScenery();
    };
    resize();

    const particles: Particle[] = [];
    const rockets: FireworkRocket[] = [];
    const sparks: FireworkSpark[] = [];
    const flashes: Flash[] = [];
    const shootingStars: ShootingStar[] = [];
    const bats: Bat[] = [];
    const butterflies: Butterfly[] = [];

    const seedParticles = () => {
      particles.length = 0;
      const count =
        themeId === "christmas" ? 78
          : themeId === "new-year" ? 68
          : themeId === "lunar-new-year" ? 42
          : themeId === "halloween" ? 52
          : themeId === "valentine" ? 46
          : themeId === "easter" ? 50
          : themeId === "earth-day" ? 48
          : 52;

      const palettes: Record<string, string[]> = {
        "new-year": ["#e5c165", "#fde68a", "#93c5fd", "#e0e7ff", "#ffffff"],
        christmas: ["#ffffff", "#e0f2fe", "#dbeafe", "#fde68a"],
        halloween: ["#fb923c", "#f97316", "#fde047", "#c084fc", "#fdba74"],
        valentine: ["#f472b6", "#fb7185", "#fbcfe8", "#fda4af", "#fde68a"],
        "lunar-new-year": ["#dc2626", "#ef4444", "#f59e0b", "#fcd34d", "#fde68a"],
        "st-patrick": ["#4ade80", "#22c55e", "#86efac", "#facc15", "#fef08a"],
        easter: ["#f9a8d4", "#fde68a", "#a7f3d0", "#bae6fd", "#ddd6fe"],
        "earth-day": ["#5eead4", "#34d399", "#60a5fa", "#a7f3d0", "#93c5fd"],
      };
      const colors = palettes[themeId] || ["#ffffff"];

      for (let i = 0; i < count; i++) {
        const depth = i % 3; // 0 far, 1 mid, 2 near
        const depthMul = depth === 0 ? 0.65 : depth === 1 ? 1 : 1.45;
        const goesDown = themeId === "christmas" || themeId === "easter";
        const isStarField = themeId === "new-year";

        let size = rand(2, 5) * depthMul;
        if (themeId === "christmas") size = depth === 2 ? rand(5.5, 9.5) : depth === 1 ? rand(2.5, 5) : rand(1.2, 2.4);
        else if (themeId === "new-year") size = depth === 2 ? rand(1.8, 3.0) : rand(0.8, 1.8);
        else if (themeId === "lunar-new-year") size = i < 14 ? rand(7.5, 13.5) * (depth === 0 ? 0.72 : 1) : rand(1.5, 3.2);
        else if (themeId === "valentine") size = i < 18 ? rand(5.5, 11) * depthMul * 0.85 : rand(1.8, 4.5);
        else if (themeId === "halloween") size = rand(1.8, 4.8) * depthMul;
        else if (themeId === "st-patrick") size = i < 16 ? rand(5, 9) * depthMul * 0.85 : rand(1.5, 3.2);
        else if (themeId === "easter") size = i < 12 ? rand(8, 13) * (depth === 0 ? 0.78 : 1) : rand(4.5, 8);
        else if (themeId === "earth-day") size = i < 18 ? rand(4.5, 8.5) * depthMul * 0.85 : rand(2, 5.5);

        particles.push({
          x: rand(0, w),
          y: rand(0, h),
          vx: isStarField ? 0 : rand(-12, 12) * depthMul,
          vy: isStarField ? 0 : (goesDown ? rand(16, 42) : -rand(11, 30)) * depthMul,
          size,
          alpha:
            themeId === "new-year" ? rand(0.25, 0.75)
              : themeId === "christmas" ? (depth === 2 ? rand(0.45, 0.78) : rand(0.2, 0.5))
              : themeId === "lunar-new-year" ? (i < 14 ? rand(0.55, 0.88) : rand(0.25, 0.65))
              : themeId === "easter" ? (i < 12 ? rand(0.32, 0.56) : rand(0.28, 0.58))
              : rand(0.22, 0.58),
          phase: rand(0, Math.PI * 2),
          speed: rand(0.6, 2.0),
          color: pick(colors),
          rot: rand(0, Math.PI * 2),
          vrot: rand(-0.75, 0.75),
          depth,
          kind: themeId === "easter" ? (i < 12 ? 0 : 1) : (i < 18 ? 0 : 1),
        });
      }
    };
    seedParticles();

    // Seed initial gentle fireworks & bats
    let nextRocketAt = 0.35;
    let nextShootingStarAt = 3.2;
    let nextBatAt = 1.5;
    let nextButterflyAt = 0.8;

    const spawnRocket = () => {
      const pairs: [string, string][] = [
        ["#f6d365", "#ffffff"],
        ["#e5c165", "#93c5fd"],
        ["#7da8ff", "#e0e7ff"],
        ["#f9a8d4", "#fde68a"],
        ["#c4b5fd", "#93c5fd"],
      ];
      const [color, secondary] = pick(pairs);
      const styles: FireworkRocket["style"][] = ["peony", "ring", "willow"];
      rockets.push({
        x: rand(w * 0.14, w * 0.86),
        y: h - 20,
        vx: rand(-22, 22),
        vy: -rand(260, 380),
        targetY: rand(h * 0.10, h * 0.44),
        color,
        secondary,
        style: pick(styles),
        trail: [],
      });
    };

    const burstFirework = (r: FireworkRocket) => {
      flashes.push({ x: r.x, y: r.y, r: rand(55, 95), alpha: 0.42, color: r.color });
      const count = r.style === "willow" ? 38 : r.style === "ring" ? 30 : 42;
      for (let i = 0; i < count; i++) {
        const angle = (Math.PI * 2 * i) / count + rand(-0.08, 0.08);
        const speed =
          r.style === "ring" ? rand(95, 110)
            : r.style === "willow" ? rand(45, 130)
            : (i % 2 === 0 ? rand(85, 155) : rand(38, 82));
        sparks.push({
          x: r.x,
          y: r.y,
          px: r.x,
          py: r.y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          alpha: rand(0.75, 1),
          decay: r.style === "willow" ? rand(0.32, 0.52) : rand(0.45, 0.72),
          size: r.style === "willow" ? rand(1.4, 2.4) : rand(1.3, 2.6),
          color: i % 3 === 0 ? r.secondary : r.color,
          twinkle: Math.random() < 0.45,
          gravity: r.style === "willow" ? 56 : 36,
          drag: r.style === "willow" ? 0.962 : 0.968,
        });
      }
    };

    const drawAuroraBand = (
      t: number,
      yBase: number,
      amp: number,
      c1: string,
      c2: string,
      c3: string,
    ) => {
      ctx.save();
      const grad = ctx.createLinearGradient(0, yBase - 90, w, yBase + 130);
      grad.addColorStop(0, c1);
      grad.addColorStop(0.5, c2);
      grad.addColorStop(1, c3);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(w, 0);
      for (let x = w; x >= 0; x -= Math.max(40, w / 24)) {
        const nx = x / w;
        const y =
          yBase +
          Math.sin(nx * 5.2 + t * 0.45) * amp +
          Math.cos(nx * 9.5 - t * 0.3) * (amp * 0.45);
        ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };

    const drawScenicLayer = (t: number) => {
      if (themeId === "new-year") {
        // Subtle distant midnight skyline along bottom
        ctx.save();
        const horizon = ctx.createLinearGradient(0, h - 160, 0, h);
        horizon.addColorStop(0, "rgba(229, 193, 101, 0)");
        horizon.addColorStop(1, "rgba(125, 168, 255, 0.08)");
        ctx.fillStyle = horizon;
        ctx.fillRect(0, h - 160, w, 160);

        for (const b of skyline) {
          const bx = b.xFrac * w;
          const bw = b.wFrac * w;
          const by = h - b.h;
          ctx.fillStyle = "rgba(6, 10, 22, 0.65)";
          ctx.fillRect(bx, by, bw, b.h);
          for (const win of b.windows) {
            const pulse = 0.35 + 0.25 * Math.sin(t * 0.7 + win.phase);
            ctx.fillStyle = `rgba(245, 212, 131, ${pulse * 0.55})`;
            ctx.fillRect(bx + win.rx * bw - 1.5, by + win.ry * b.h - 1.5, 3, 4);
          }
        }
        ctx.restore();
      } else if (themeId === "christmas") {
        // Flowing northern lights
        drawAuroraBand(t, h * 0.24, 34, "rgba(52, 211, 153, 0.09)", "rgba(94, 234, 212, 0.07)", "rgba(233, 196, 106, 0.05)");
        drawAuroraBand(t * 1.3 + 2, h * 0.17, 24, "rgba(248, 113, 113, 0.03)", "rgba(52, 211, 153, 0.08)", "rgba(96, 165, 250, 0.05)");

        // Distant snowy pine silhouette ridge
        ctx.save();
        for (const p of pines) {
          const px = p.xFrac * w;
          const base = h;
          ctx.fillStyle = p.layer === 0 ? "rgba(6, 15, 11, 0.52)" : "rgba(4, 10, 8, 0.72)";
          ctx.beginPath();
          ctx.moveTo(px, base - p.h);
          ctx.lineTo(px - p.w * 0.55, base - p.h * 0.52);
          ctx.lineTo(px - p.w * 0.26, base - p.h * 0.52);
          ctx.lineTo(px - p.w * 0.78, base - p.h * 0.2);
          ctx.lineTo(px - p.w * 0.38, base - p.h * 0.2);
          ctx.lineTo(px - p.w, base);
          ctx.lineTo(px + p.w, base);
          ctx.lineTo(px + p.w * 0.38, base - p.h * 0.2);
          ctx.lineTo(px + p.w * 0.78, base - p.h * 0.2);
          ctx.lineTo(px + p.w * 0.26, base - p.h * 0.52);
          ctx.lineTo(px + p.w * 0.55, base - p.h * 0.52);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
      } else if (themeId === "halloween") {
        // Luminous glowing harvest moon + drifting mist
        ctx.save();
        const mx = w - 135;
        const my = 128;
        const halo = ctx.createRadialGradient(mx, my, 18, mx, my, 210);
        halo.addColorStop(0, "rgba(253, 186, 116, 0.30)");
        halo.addColorStop(0.35, "rgba(251, 146, 60, 0.11)");
        halo.addColorStop(1, "rgba(251, 146, 60, 0)");
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(mx, my, 210, 0, Math.PI * 2);
        ctx.fill();

        // Moon disc with soft crater shading
        const disc = ctx.createRadialGradient(mx - 10, my - 10, 4, mx, my, 42);
        disc.addColorStop(0, "rgba(255, 245, 224, 0.65)");
        disc.addColorStop(0.75, "rgba(251, 191, 120, 0.42)");
        disc.addColorStop(1, "rgba(251, 146, 60, 0.12)");
        ctx.fillStyle = disc;
        ctx.beginPath();
        ctx.arc(mx, my, 42, 0, Math.PI * 2);
        ctx.fill();

        // Soft drifting mist band along bottom
        const mist = ctx.createLinearGradient(0, h - 180, 0, h);
        mist.addColorStop(0, "rgba(168, 85, 247, 0)");
        mist.addColorStop(0.55, "rgba(168, 85, 247, 0.06)");
        mist.addColorStop(1, "rgba(251, 146, 60, 0.09)");
        ctx.fillStyle = mist;
        ctx.fillRect(0, h - 180, w, 180);
        ctx.restore();
      } else if (themeId === "lunar-new-year") {
        // Warm imperial crimson-gold horizon glow
        ctx.save();
        const glow = ctx.createRadialGradient(w * 0.5, h * 1.05, 40, w * 0.5, h * 1.05, w * 0.72);
        glow.addColorStop(0, "rgba(245, 158, 11, 0.16)");
        glow.addColorStop(0.5, "rgba(220, 38, 38, 0.09)");
        glow.addColorStop(1, "rgba(220, 38, 38, 0)");
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      } else if (themeId === "valentine") {
        // Soft dreamy rose bokeh glow
        ctx.save();
        const g1 = ctx.createRadialGradient(w * 0.82, h * 0.18, 20, w * 0.82, h * 0.18, 340);
        g1.addColorStop(0, "rgba(244, 114, 182, 0.13)");
        g1.addColorStop(1, "rgba(244, 114, 182, 0)");
        ctx.fillStyle = g1;
        ctx.fillRect(0, 0, w, h);
        const g2 = ctx.createRadialGradient(w * 0.18, h * 0.85, 20, w * 0.18, h * 0.85, 320);
        g2.addColorStop(0, "rgba(251, 113, 133, 0.11)");
        g2.addColorStop(1, "rgba(251, 113, 133, 0)");
        ctx.fillStyle = g2;
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      } else if (themeId === "st-patrick") {
        // Subtle shimmering rainbow arc in upper-right + emerald aurora
        ctx.save();
        const cx = w * 0.84;
        const cy = h * 0.58;
        const rainbowColors = [
          "rgba(248, 113, 113, 0.065)",
          "rgba(251, 146, 60, 0.065)",
          "rgba(250, 204, 21, 0.075)",
          "rgba(74, 222, 128, 0.095)",
          "rgba(96, 165, 250, 0.065)",
          "rgba(192, 132, 252, 0.055)",
        ];
        rainbowColors.forEach((col, idx) => {
          ctx.strokeStyle = col;
          ctx.lineWidth = 10;
          ctx.beginPath();
          ctx.arc(cx, cy, Math.min(w, h) * 0.42 - idx * 10, Math.PI * 1.05, Math.PI * 1.92);
          ctx.stroke();
        });
        ctx.restore();
        drawAuroraBand(t, h * 0.22, 26, "rgba(74, 222, 128, 0.08)", "rgba(250, 204, 21, 0.045)", "rgba(34, 197, 94, 0.06)");
      } else if (themeId === "easter") {
        // Soft sunlit spring rays from top-right + rolling pastel meadow hills along bottom
        ctx.save();
        for (let i = 0; i < 4; i++) {
          const rayGrad = ctx.createLinearGradient(w * (0.72 + i * 0.08), 0, w * (0.35 + i * 0.12), h * 0.78);
          rayGrad.addColorStop(0, "rgba(253, 230, 138, 0.08)");
          rayGrad.addColorStop(0.55, "rgba(249, 168, 212, 0.035)");
          rayGrad.addColorStop(1, "rgba(253, 230, 138, 0)");
          ctx.fillStyle = rayGrad;
          ctx.beginPath();
          const sx = w * (0.68 + i * 0.09) + Math.sin(t * 0.3 + i) * 14;
          ctx.moveTo(sx, 0);
          ctx.lineTo(sx + 56, 0);
          ctx.lineTo(sx - 180, h * 0.85);
          ctx.lineTo(sx - 250, h * 0.85);
          ctx.closePath();
          ctx.fill();
        }
        // Soft rolling spring hills silhouette along bottom
        ctx.fillStyle = "rgba(18, 44, 42, 0.42)";
        ctx.beginPath();
        ctx.moveTo(0, h);
        ctx.lineTo(0, h - 56);
        ctx.quadraticCurveTo(w * 0.25, h - 108, w * 0.55, h - 58);
        ctx.quadraticCurveTo(w * 0.82, h - 18, w, h - 72);
        ctx.lineTo(w, h);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = "rgba(11, 28, 28, 0.58)";
        ctx.beginPath();
        ctx.moveTo(0, h);
        ctx.lineTo(0, h - 32);
        ctx.quadraticCurveTo(w * 0.32, h - 68, w * 0.68, h - 34);
        ctx.quadraticCurveTo(w * 0.88, h - 12, w, h - 46);
        ctx.lineTo(w, h);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      } else if (themeId === "earth-day") {
        // Orbital glowing Earth horizon rising along bottom-right + atmospheric halo + subtle orbital ring
        ctx.save();
        const radius = Math.max(w, h) * 0.52;
        const cx = w * 0.72;
        const cy = h + radius * 0.74;

        // Blue-cyan atmospheric halo
        const atmo = ctx.createRadialGradient(cx, cy, radius * 0.94, cx, cy, radius * 1.16);
        atmo.addColorStop(0, "rgba(96, 165, 250, 0.26)");
        atmo.addColorStop(0.35, "rgba(94, 234, 212, 0.14)");
        atmo.addColorStop(1, "rgba(94, 234, 212, 0)");
        ctx.fillStyle = atmo;
        ctx.beginPath();
        ctx.arc(cx, cy, radius * 1.16, Math.PI, Math.PI * 2);
        ctx.fill();

        // Dark ocean planet body with subtle emerald continent glow
        const planet = ctx.createRadialGradient(cx - radius * 0.25, cy - radius * 0.75, radius * 0.08, cx, cy, radius);
        planet.addColorStop(0, "rgba(22, 78, 99, 0.48)");
        planet.addColorStop(0.45, "rgba(15, 52, 68, 0.56)");
        planet.addColorStop(1, "rgba(5, 16, 24, 0.78)");
        ctx.fillStyle = planet;
        ctx.beginPath();
        ctx.arc(cx, cy, radius, Math.PI, Math.PI * 2);
        ctx.fill();

        // Crisp illuminated cyan limb highlight
        ctx.strokeStyle = "rgba(125, 240, 222, 0.36)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx, cy, radius, Math.PI * 1.12, Math.PI * 1.88);
        ctx.stroke();

        // Subtle orbital arc + moving glowing satellite dot
        const orbitR = radius * 1.07;
        ctx.strokeStyle = "rgba(147, 197, 253, 0.12)";
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 8]);
        ctx.beginPath();
        ctx.arc(cx, cy, orbitR, Math.PI * 1.15, Math.PI * 1.85);
        ctx.stroke();
        ctx.setLineDash([]);

        const orbAngle = Math.PI * 1.2 + ((t * 0.045) % 0.62) * Math.PI;
        const sx = cx + Math.cos(orbAngle) * orbitR;
        const sy = cy + Math.sin(orbAngle) * orbitR;
        ctx.fillStyle = "rgba(186, 230, 253, 0.75)";
        ctx.beginPath();
        ctx.arc(sx, sy, 2.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    };

    const renderFrame = (dt: number, elapsed: number) => {
      ctx.clearRect(0, 0, w, h);
      drawScenicLayer(elapsed);

      // Ambient particles
      for (const p of particles) {
        if (!reducedMotion && themeId !== "new-year") {
          const sway = Math.sin(elapsed * p.speed + p.phase) * (p.depth === 2 ? 20 : 12);
          p.x += (p.vx + sway) * dt;
          p.y += p.vy * dt;
          p.rot += p.vrot * dt;
          if (p.vy > 0 && p.y > h + 28) { p.y = -28; p.x = rand(0, w); }
          if (p.vy < 0 && p.y < -36) { p.y = h + 36; p.x = rand(0, w); }
          if (p.x < -40) p.x = w + 40;
          if (p.x > w + 40) p.x = -40;
        }

        const twinkle = 0.62 + 0.38 * Math.sin(elapsed * p.speed * 1.8 + p.phase);
        ctx.save();
        ctx.globalAlpha = p.alpha * twinkle;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);

        if (themeId === "new-year") {
          ctx.fillStyle = p.color;
          if (p.depth === 2) {
            drawSparkleStar(ctx, p.size * 2.2);
          } else {
            ctx.beginPath();
            ctx.arc(0, 0, p.size, 0, Math.PI * 2);
            ctx.fill();
          }
        } else if (themeId === "christmas") {
          if (p.depth === 2) {
            ctx.strokeStyle = p.color;
            ctx.lineWidth = 1.15;
            ctx.shadowColor = "rgba(219, 234, 254, 0.55)";
            ctx.shadowBlur = 5;
            drawCrystalSnowflake(ctx, p.size);
          } else {
            const g = ctx.createRadialGradient(0, 0, 0, 0, 0, p.size);
            g.addColorStop(0, p.color);
            g.addColorStop(1, "rgba(255,255,255,0)");
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(0, 0, p.size, 0, Math.PI * 2);
            ctx.fill();
          }
        } else if (themeId === "valentine") {
          if (p.kind === 0) {
            ctx.fillStyle = p.color;
            ctx.shadowColor = p.color;
            ctx.shadowBlur = 8;
            drawHeart(ctx, p.size);
            ctx.fill();
          } else {
            const g = ctx.createRadialGradient(0, 0, 0, 0, 0, p.size * 2.2);
            g.addColorStop(0, p.color);
            g.addColorStop(1, "rgba(244,114,182,0)");
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(0, 0, p.size * 2.2, 0, Math.PI * 2);
            ctx.fill();
          }
        } else if (themeId === "lunar-new-year") {
          if (p.kind === 0) {
            ctx.rotate(-p.rot); // lanterns stay gently upright
            ctx.rotate(Math.sin(elapsed * 0.9 + p.phase) * 0.08);
            drawSkyLantern(ctx, p.size, p.color, 0.85 + 0.15 * Math.sin(elapsed * 4.5 + p.phase));
          } else {
            ctx.fillStyle = p.color;
            drawSparkleStar(ctx, p.size * 1.9);
          }
        } else if (themeId === "st-patrick") {
          ctx.fillStyle = p.color;
          if (p.kind === 0) {
            ctx.shadowColor = "rgba(74, 222, 128, 0.45)";
            ctx.shadowBlur = 6;
            drawClover(ctx, p.size);
          } else {
            drawSparkleStar(ctx, p.size * 1.6);
          }
        } else if (themeId === "easter") {
          if (p.kind === 0) {
            // Gently swaying pastel decorated Easter eggs
            ctx.rotate(-p.rot);
            ctx.rotate(Math.sin(elapsed * 1.2 + p.phase) * 0.16);
            drawEasterEgg(ctx, p.size, p.color, "#a7f3d0");
          } else {
            ctx.fillStyle = p.color;
            drawBlossomPetal(ctx, p.size);
          }
        } else if (themeId === "earth-day") {
          if (p.kind === 0) {
            ctx.fillStyle = p.color;
            ctx.shadowColor = "rgba(94, 234, 212, 0.4)";
            ctx.shadowBlur = 6;
            drawLeaf(ctx, p.size);
          } else {
            const g = ctx.createRadialGradient(0, 0, 0, 0, 0, p.size * 2.1);
            g.addColorStop(0, p.color);
            g.addColorStop(1, "rgba(94,234,212,0)");
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(0, 0, p.size * 2.1, 0, Math.PI * 2);
            ctx.fill();
          }
        } else {
          // Halloween glowing embers & fireflies
          const g = ctx.createRadialGradient(0, 0, 0, 0, 0, p.size * 2.6);
          g.addColorStop(0, "#fff7ed");
          g.addColorStop(0.35, p.color);
          g.addColorStop(1, "rgba(251, 146, 60, 0)");
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(0, 0, p.size * 2.6, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      // Easter fluttering pastel butterflies
      if (themeId === "easter" && !reducedMotion) {
        if (elapsed >= nextButterflyAt && butterflies.length < 4) {
          const fromLeft = Math.random() > 0.5;
          butterflies.push({
            x: fromLeft ? -24 : w + 24,
            y: rand(90, h * 0.68),
            vx: (fromLeft ? 1 : -1) * rand(32, 62),
            vy: rand(-12, 12),
            scale: rand(7.5, 12.5),
            phase: rand(0, Math.PI * 2),
            color: pick(["#f9a8d4", "#fde68a", "#a7f3d0", "#ddd6fe", "#bae6fd"]),
          });
          nextButterflyAt = elapsed + rand(2.2, 4.5);
        }
        for (let i = butterflies.length - 1; i >= 0; i--) {
          const bf = butterflies[i];
          bf.x += bf.vx * dt;
          bf.y += (bf.vy + Math.sin(elapsed * 2.8 + bf.phase) * 18) * dt;
          bf.phase += dt * 13;
          if (bf.x < -50 || bf.x > w + 50) {
            butterflies.splice(i, 1);
            continue;
          }
          ctx.save();
          ctx.globalAlpha = 0.55;
          ctx.translate(bf.x, bf.y);
          ctx.rotate(bf.vx > 0 ? 0.18 : -0.18);
          ctx.shadowColor = bf.color;
          ctx.shadowBlur = 8;
          drawButterfly(ctx, bf.scale, bf.phase, bf.color);
          ctx.restore();
        }
      }

      // Halloween occasional distant gliding bats
      if (themeId === "halloween" && !reducedMotion) {
        if (elapsed >= nextBatAt && bats.length < 3) {
          const fromLeft = Math.random() > 0.5;
          bats.push({
            x: fromLeft ? -30 : w + 30,
            y: rand(70, h * 0.42),
            vx: (fromLeft ? 1 : -1) * rand(55, 95),
            vy: rand(-10, 10),
            scale: rand(7, 13),
            phase: rand(0, Math.PI * 2),
          });
          nextBatAt = elapsed + rand(3.5, 7.5);
        }
        for (let i = bats.length - 1; i >= 0; i--) {
          const b = bats[i];
          b.x += b.vx * dt;
          b.y += (b.vy + Math.sin(elapsed * 2.6 + b.phase) * 14) * dt;
          b.phase += dt * 11;
          if (b.x < -60 || b.x > w + 60) {
            bats.splice(i, 1);
            continue;
          }
          ctx.save();
          ctx.globalAlpha = 0.36;
          ctx.fillStyle = "#1c1210";
          ctx.translate(b.x, b.y);
          drawBat(ctx, b.scale, b.phase);
          ctx.restore();
        }
      }

      // New Year fireworks + shooting stars
      if (themeId === "new-year" && !reducedMotion) {
        if (elapsed >= nextShootingStarAt && shootingStars.length < 1) {
          shootingStars.push({
            x: rand(w * 0.15, w * 0.85),
            y: rand(20, h * 0.22),
            vx: rand(240, 360) * (Math.random() > 0.5 ? 1 : -1),
            vy: rand(75, 135),
            len: rand(55, 95),
            alpha: 0.75,
          });
          nextShootingStarAt = elapsed + rand(5.5, 10.5);
        }
        for (let i = shootingStars.length - 1; i >= 0; i--) {
          const st = shootingStars[i];
          st.x += st.vx * dt;
          st.y += st.vy * dt;
          st.alpha -= dt * 0.9;
          if (st.alpha <= 0.02) {
            shootingStars.splice(i, 1);
            continue;
          }
          const mag = Math.hypot(st.vx, st.vy) || 1;
          const tx = st.x - (st.vx / mag) * st.len;
          const ty = st.y - (st.vy / mag) * st.len;
          ctx.save();
          const grad = ctx.createLinearGradient(st.x, st.y, tx, ty);
          grad.addColorStop(0, `rgba(255, 250, 230, ${st.alpha})`);
          grad.addColorStop(1, "rgba(147, 197, 253, 0)");
          ctx.strokeStyle = grad;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(st.x, st.y);
          ctx.lineTo(tx, ty);
          ctx.stroke();
          ctx.restore();
        }

        if (elapsed >= nextRocketAt && rockets.length < 3) {
          spawnRocket();
          nextRocketAt = elapsed + rand(1.3, 2.8);
        }

        // Additive glow for fireworks
        ctx.save();
        ctx.globalCompositeOperation = "lighter";

        for (let i = flashes.length - 1; i >= 0; i--) {
          const f = flashes[i];
          f.alpha -= dt * 1.1;
          f.r += dt * 35;
          if (f.alpha <= 0.01) {
            flashes.splice(i, 1);
            continue;
          }
          const g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.r);
          g.addColorStop(0, `rgba(255, 248, 220, ${f.alpha * 0.7})`);
          g.addColorStop(0.5, f.color + Math.round(f.alpha * 90).toString(16).padStart(2, "0"));
          g.addColorStop(1, "rgba(0,0,0,0)");
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
          ctx.fill();
        }

        for (let i = rockets.length - 1; i >= 0; i--) {
          const r = rockets[i];
          r.trail.push({ x: r.x, y: r.y });
          if (r.trail.length > 10) r.trail.shift();
          r.x += r.vx * dt;
          r.y += r.vy * dt;
          r.vy *= 0.988;

          for (let j = 1; j < r.trail.length; j++) {
            const a = r.trail[j - 1];
            const b = r.trail[j];
            ctx.strokeStyle = r.color;
            ctx.globalAlpha = (j / r.trail.length) * 0.55;
            ctx.lineWidth = (j / r.trail.length) * 2.2;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
          }

          if (r.y <= r.targetY || r.vy > -45) {
            burstFirework(r);
            rockets.splice(i, 1);
          }
        }

        for (let i = sparks.length - 1; i >= 0; i--) {
          const s = sparks[i];
          s.px = s.x;
          s.py = s.y;
          s.x += s.vx * dt;
          s.y += s.vy * dt;
          s.vx *= s.drag;
          s.vy = s.vy * s.drag + s.gravity * dt;
          s.alpha -= s.decay * dt;
          if (s.alpha <= 0.015) {
            sparks.splice(i, 1);
            continue;
          }
          const flicker = s.twinkle ? (0.45 + 0.55 * Math.abs(Math.sin(elapsed * 22 + i))) : 1;
          ctx.globalAlpha = s.alpha * 0.72 * flicker;
          ctx.strokeStyle = s.color;
          ctx.lineWidth = s.size;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(s.px, s.py);
          ctx.lineTo(s.x, s.y);
          ctx.stroke();
        }
        ctx.restore();
      }
    };

    let rafId = 0;
    let lastTs = performance.now();
    let elapsed = 0;

    if (reducedMotion) {
      renderFrame(0, 1.2);
    } else {
      const tick = (ts: number) => {
        rafId = requestAnimationFrame(tick);
        if (document.hidden) {
          lastTs = ts;
          return;
        }
        const rawDt = (ts - lastTs) / 1000;
        if (rawDt < 0.028) return; // ~33 FPS smooth cap
        lastTs = ts;
        const dt = Math.min(rawDt, 0.08);
        elapsed += dt;
        renderFrame(dt, elapsed);
      };
      rafId = requestAnimationFrame(tick);
    }

    const onResize = () => {
      resize();
      seedParticles();
      if (reducedMotion) renderFrame(0, elapsed);
    };
    window.addEventListener("resize", onResize);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", onResize);
    };
  }, [themeId]);

  if (!themeId) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      style={{
        position: "fixed",
        inset: 0,
        width: "100%",
        height: "100%",
        pointerEvents: "none",
        zIndex: 0,
      }}
    />
  );
}
