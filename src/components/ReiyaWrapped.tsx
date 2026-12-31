import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  LuArrowRight, LuChevronLeft, LuChevronRight, LuCopy, LuDownload,
  LuGamepad2, LuPause, LuPlay, LuVolume2, LuVolumeX, LuX,
} from "react-icons/lu";
import { useLanguage } from "../context/LanguageContext";
import { useToast } from "./Toast";
import type { Account, SessionRecord } from "../pages/Home";
import {
  computeRecap, formatDurationCompact, recapYear,
  type ArchetypeId, type RecapData, type TimeVibe,
} from "../lib/recap";
import { WrappedSoundtrack } from "../lib/wrappedAudio";
import { GameIcon } from "./GameIcon";

const SLIDE_DURATION_MS = 7800;
const SLIDE_COUNT = 8;
const CONFETTI_COLORS = ["#D4FF4F", "#1B3BFF", "#FF2A7A", "#FAFF00", "#39F3FF", "#FF5C26"];

interface PosterTheme {
  bg: string;
  ink: string;
  inkMuted: string;
  accent: string;
  accentInk: string;
  cardBg: string;
  cardBorder: string;
  pattern: string;
}

/** Bold, high-contrast editorial Spotify Wrapped palettes — zero generic dark glassmorphism. */
const POSTER_THEMES: PosterTheme[] = [
  // 0 Cover: Acid Lime + Jet Black
  { bg: "#D4FF4F", ink: "#0B0B0D", inkMuted: "rgba(11,11,13,0.68)", accent: "#0B0B0D", accentInk: "#D4FF4F", cardBg: "#0B0B0D", cardBorder: "#0B0B0D", pattern: "rgba(11,11,13,0.08)" },
  // 1 Playtime: Electric Cobalt + Volt Yellow
  { bg: "#1B3BFF", ink: "#FFFFFF", inkMuted: "rgba(255,255,255,0.78)", accent: "#FAFF00", accentInk: "#0B0B0D", cardBg: "#0D1F9E", cardBorder: "#FAFF00", pattern: "rgba(250,255,0,0.12)" },
  // 2 Accounts Army: Hot Magenta + Cream
  { bg: "#FF2A7A", ink: "#FFF8EC", inkMuted: "rgba(255,248,236,0.82)", accent: "#FFF8EC", accentInk: "#12060D", cardBg: "#12060D", cardBorder: "#FFF8EC", pattern: "rgba(255,248,236,0.11)" },
  // 3 #1 Game: Warm Cream + Vermilion Orange + Ink
  { bg: "#FFF4DF", ink: "#121110", inkMuted: "rgba(18,17,16,0.66)", accent: "#FF4D1C", accentInk: "#FFFFFF", cardBg: "#FFFFFF", cardBorder: "#121110", pattern: "rgba(255,77,28,0.12)" },
  // 4 Top 5 Games: Deep Emerald + Acid Mint
  { bg: "#052E1C", ink: "#ECFFF5", inkMuted: "rgba(236,255,245,0.72)", accent: "#43FF9E", accentInk: "#052E1C", cardBg: "#0A4229", cardBorder: "#43FF9E", pattern: "rgba(67,255,158,0.09)" },
  // 5 Play Rhythm: Solar Tangerine + Ink
  { bg: "#FF5C26", ink: "#120D0A", inkMuted: "rgba(18,13,10,0.72)", accent: "#FFF6D6", accentInk: "#120D0A", cardBg: "#120D0A", cardBorder: "#120D0A", pattern: "rgba(18,13,10,0.09)" },
  // 6 Archetype: Deep Violet + Electric Cyan
  { bg: "#2B106B", ink: "#FFFFFF", inkMuted: "rgba(255,255,255,0.76)", accent: "#39F3FF", accentInk: "#12082E", cardBg: "#190845", cardBorder: "#39F3FF", pattern: "rgba(57,243,255,0.11)" },
  // 7 Final Share Poster: Obsidian + Acid Lime + Magenta
  { bg: "#0E0E11", ink: "#FFFFFF", inkMuted: "rgba(255,255,255,0.68)", accent: "#D4FF4F", accentInk: "#0B0B0D", cardBg: "#D4FF4F", cardBorder: "#0B0B0D", pattern: "rgba(212,255,79,0.08)" },
];

const MONTHS_SHORT = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const VIBE_KEYS: Record<TimeVibe, { title: string; desc: string; tag: string }> = {
  early_bird: { title: "wrap_vibe_early", desc: "wrap_vibe_early_desc", tag: "AM" },
  day_grinder: { title: "wrap_vibe_day", desc: "wrap_vibe_day_desc", tag: "DAY" },
  evening_strategist: { title: "wrap_vibe_evening", desc: "wrap_vibe_evening_desc", tag: "PRIME" },
  night_owl: { title: "wrap_vibe_night", desc: "wrap_vibe_night_desc", tag: "LATE" },
};

const ARCHETYPE_KEYS: Record<ArchetypeId, { title: string; desc: string; code: string }> = {
  fleet_commander: { title: "wrap_arch_fleet", desc: "wrap_arch_fleet_desc", code: "01 // MULTI" },
  afk_architect: { title: "wrap_arch_afk", desc: "wrap_arch_afk_desc", code: "02 // UPTIME" },
  loyal_main: { title: "wrap_arch_loyal", desc: "wrap_arch_loyal_desc", code: "03 // FOCUS" },
  realm_hopper: { title: "wrap_arch_hopper", desc: "wrap_arch_hopper_desc", code: "04 // EXPLORE" },
  marathon_legend: { title: "wrap_arch_legend", desc: "wrap_arch_legend_desc", code: "05 // GRIND" },
};

function formatHour12(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  return `${h % 12 || 12}:00 ${h >= 12 ? "PM" : "AM"}`;
}

/** Smooth eased numeric count-up triggered on slide mount. */
function useCountUp(target: number, key: number, durationMs = 900): number {
  const [val, setVal] = useState(0);
  useEffect(() => {
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / durationMs);
      const eased = 1 - Math.pow(1 - p, 3);
      setVal(Math.round(target * eased));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    setVal(0);
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, key, durationMs]);
  return val;
}

/** Kinetic celebratory confetti canvas burst for opening & finale slides. */
function ConfettiBurst({ active, colors }: { active: boolean; colors: string[] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!active) return;
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const resize = () => {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    };
    resize();
    window.addEventListener("resize", resize);

    const pieces = Array.from({ length: 68 }, (_, i) => {
      const angle = (Math.PI * 2 * i) / 68 + (Math.random() - 0.5) * 0.4;
      const speed = 4 + Math.random() * 11;
      return {
        x: canvas.width / 2,
        y: canvas.height * 0.42,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 4,
        w: 7 + Math.random() * 9,
        h: 4 + Math.random() * 6,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 0.25,
        color: colors[i % colors.length],
        life: 1,
      };
    });

    let raf = 0;
    const frame = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      let alive = false;
      for (const p of pieces) {
        if (p.life <= 0.02) continue;
        alive = true;
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.22;
        p.vx *= 0.985;
        p.rot += p.vrot;
        p.life *= 0.982;
        ctx.save();
        ctx.globalAlpha = Math.min(1, p.life * 1.4);
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      }
      if (alive) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
    };
  }, [active, colors]);

  if (!active) return null;
  return <canvas ref={ref} style={{ position: "fixed", inset: 0, pointerEvents: "none", zIndex: 4 }} />;
}

/** Renders a bold, high-contrast 1080×1350 Spotify Wrapped Swiss-poster PNG and returns its base64 data URL. */
function renderEditorialPosterDataUrl(data: RecapData, archetypeTitle: string, vibeTitle: string): string | null {
  const W = 1080;
  const H = 1350;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  // Acid Lime editorial poster base
  ctx.fillStyle = "#D4FF4F";
  ctx.fillRect(0, 0, W, H);

  // Diagonal brutalist cobalt slash block at top-right
  ctx.fillStyle = "#1B3BFF";
  ctx.beginPath();
  ctx.moveTo(W * 0.56, 0);
  ctx.lineTo(W, 0);
  ctx.lineTo(W, 380);
  ctx.lineTo(W * 0.72, 380);
  ctx.closePath();
  ctx.fill();

  // Hot magenta corner block bottom-left
  ctx.fillStyle = "#FF2A7A";
  ctx.fillRect(0, H - 150, 340, 150);

  // Crisp outer ink border
  ctx.strokeStyle = "#0B0B0D";
  ctx.lineWidth = 10;
  ctx.strokeRect(26, 26, W - 52, H - 52);

  // Header
  ctx.fillStyle = "#0B0B0D";
  ctx.font = "900 28px system-ui, -apple-system, Segoe UI, sans-serif";
  ctx.fillText(`REIYA WRAPPED // ${data.year}`, 66, 98);

  ctx.font = "900 78px system-ui, -apple-system, Segoe UI, sans-serif";
  ctx.fillText(archetypeTitle.toUpperCase(), 64, 194);

  ctx.font = "800 26px system-ui, -apple-system, Segoe UI, sans-serif";
  ctx.fillText(`${vibeTitle.toUpperCase()}  ·  PEAK ${formatHour12(data.peakHour)}`, 66, 242);

  // 4 Brutalist stat blocks with hard offset shadow
  const stats = [
    { label: "TOTAL PLAYTIME", value: formatDurationCompact(data.totalMinutes), bg: "#0B0B0D", fg: "#D4FF4F" },
    { label: "ACCOUNTS USED", value: `${data.accountsUsedCount} / ${data.totalAccountsManaged}`, bg: "#FF2A7A", fg: "#FFF8EC" },
    { label: "PEAK MULTI-WINDOW", value: `${data.peakConcurrent}x`, bg: "#1B3BFF", fg: "#FAFF00" },
    { label: "SESSIONS PLAYED", value: `${data.totalSessions}`, bg: "#FFF4DF", fg: "#0B0B0D" },
  ];
  const bw = 456;
  const bh = 152;
  stats.forEach((s, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const x = 66 + col * (bw + 36);
    const y = 290 + row * (bh + 28);
    // Hard offset shadow
    ctx.fillStyle = "#0B0B0D";
    ctx.fillRect(x + 10, y + 10, bw, bh);
    // Box
    ctx.fillStyle = s.bg;
    ctx.fillRect(x, y, bw, bh);
    ctx.strokeStyle = "#0B0B0D";
    ctx.lineWidth = 5;
    ctx.strokeRect(x, y, bw, bh);

    ctx.fillStyle = s.fg;
    ctx.globalAlpha = 0.78;
    ctx.font = "900 20px system-ui, -apple-system, Segoe UI, sans-serif";
    ctx.fillText(s.label, x + 28, y + 46);
    ctx.globalAlpha = 1;
    ctx.font = "900 58px system-ui, -apple-system, Segoe UI, sans-serif";
    ctx.fillText(s.value, x + 28, y + 118);
  });

  // Two high-contrast ranking panels
  const py = 674;
  const drawPanel = (title: string, items: { name: string; sub: string }[], x: number, headerBg: string, headerFg: string) => {
    ctx.fillStyle = "#0B0B0D";
    ctx.fillRect(x + 10, py + 10, bw, 498);
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(x, py, bw, 498);
    ctx.strokeStyle = "#0B0B0D";
    ctx.lineWidth = 5;
    ctx.strokeRect(x, py, bw, 498);

    ctx.fillStyle = headerBg;
    ctx.fillRect(x, py, bw, 64);
    ctx.strokeRect(x, py, bw, 64);
    ctx.fillStyle = headerFg;
    ctx.font = "900 24px system-ui, -apple-system, Segoe UI, sans-serif";
    ctx.fillText(title, x + 24, py + 42);

    items.slice(0, 5).forEach((item, i) => {
      const ry = py + 124 + i * 76;
      ctx.fillStyle = "#0B0B0D";
      ctx.font = "900 32px system-ui, -apple-system, Segoe UI, sans-serif";
      ctx.fillText(`${i + 1}`, x + 24, ry);

      ctx.font = "800 25px system-ui, -apple-system, Segoe UI, sans-serif";
      const clipped = item.name.length > 20 ? `${item.name.slice(0, 19)}…` : item.name;
      ctx.fillText(clipped, x + 74, ry - 4);

      ctx.fillStyle = "rgba(11,11,13,0.62)";
      ctx.font = "700 20px system-ui, -apple-system, Segoe UI, sans-serif";
      ctx.fillText(item.sub, x + 74, ry + 24);
    });
  };

  drawPanel(
    "TOP GAMES",
    data.topGames.map(g => ({ name: g.name, sub: `${formatDurationCompact(g.minutes)} · ${g.sessions}x` })),
    66,
    "#0B0B0D",
    "#D4FF4F",
  );
  drawPanel(
    "TOP ACCOUNTS",
    data.topAccounts.map(a => ({ name: `@${a.username}`, sub: `${formatDurationCompact(a.minutes)} · ${a.sessions}x` })),
    558,
    "#1B3BFF",
    "#FFFFFF",
  );

  // Footer
  ctx.fillStyle = "#FFF8EC";
  ctx.font = "900 26px system-ui, -apple-system, Segoe UI, sans-serif";
  ctx.fillText("REIYA ACCOUNT MANAGER", 66, H - 64);

  ctx.textAlign = "right";
  ctx.fillStyle = "#0B0B0D";
  ctx.font = "900 28px system-ui, -apple-system, Segoe UI, sans-serif";
  ctx.fillText(`#${data.year}REIYAWRAPPED`, W - 66, H - 64);

  return canvas.toDataURL("image/png");
}

export default function ReiyaWrapped({ onClose }: { onClose: () => void }) {
  const { t } = useLanguage();
  const toast = useToast();
  const [slide, setSlide] = useState(0);
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const soundRef = useRef<WrappedSoundtrack | null>(null);
  const year = recapYear();

  // Start procedural Web Audio soundtrack on mount and unlock on any user gesture.
  useEffect(() => {
    const audio = new WrappedSoundtrack();
    soundRef.current = audio;
    audio.start();
    const unlock = () => audio.unlock();
    window.addEventListener("pointerdown", unlock, { passive: true });
    window.addEventListener("keydown", unlock, { passive: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
      audio.stop();
      soundRef.current = null;
    };
  }, []);

  const toggleMute = () => {
    setMuted(prev => {
      const next = !prev;
      soundRef.current?.setMuted(next);
      return next;
    });
  };

  useEffect(() => {
    let alive = true;
    Promise.all([
      invoke<SessionRecord[]>("get_session_history").catch(() => [] as SessionRecord[]),
      invoke<Account[]>("get_accounts").catch(() => [] as Account[]),
    ]).then(([hist, accs]) => {
      if (!alive) return;
      setSessions(hist);
      setAccounts(accs);
      setLoading(false);
    });
    return () => { alive = false; };
  }, []);

  const data = useMemo(() => computeRecap(sessions, accounts, year), [sessions, accounts, year]);

  useEffect(() => {
    const placeIds = data.topGames.map(g => g.placeId).filter(Boolean);
    if (!placeIds.length) return;
    invoke<Record<string, string>>("fetch_place_thumbnails", { placeIds })
      .then(map => setThumbs(prev => ({ ...prev, ...map })))
      .catch(() => {});
  }, [data.topGames]);

  // Sync slide intensity with the procedural soundtrack on every slide change
  useEffect(() => {
    soundRef.current?.setSlide(slide);
  }, [slide]);

  const go = useCallback((nextIdx: number) => {
    const clamped = Math.max(0, Math.min(SLIDE_COUNT - 1, nextIdx));
    setSlide(prev => {
      if (prev !== clamped) {
        soundRef.current?.playSlideWhoosh(clamped === SLIDE_COUNT - 1);
      }
      return clamped;
    });
  }, []);

  const handleBarEnd = useCallback(() => {
    setSlide(s => {
      if (s >= SLIDE_COUNT - 1) return s;
      const nxt = s + 1;
      soundRef.current?.playSlideWhoosh(nxt === SLIDE_COUNT - 1);
      return nxt;
    });
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); onClose(); }
      else if (e.key === "ArrowRight") { e.preventDefault(); go(slide + 1); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); go(slide - 1); }
      else if (e.key === " ") { e.preventDefault(); setPaused(p => !p); }
      else if (e.key.toLowerCase() === "m") { e.preventDefault(); toggleMute(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose, go, slide]);

  const theme = POSTER_THEMES[slide] ?? POSTER_THEMES[0];
  const vibe = VIBE_KEYS[data.timeVibe];
  const arch = ARCHETYPE_KEYS[data.archetype];

  // Animated count-ups triggered fresh on each slide reveal
  const animMinutes = useCountUp(data.totalMinutes, slide === 1 ? 101 : 0, 950);
  const animSessions = useCountUp(data.totalSessions, slide === 1 ? 102 : 0, 800);
  const animDays = useCountUp(data.activeDays, slide === 1 ? 103 : 0, 850);
  const animStreak = useCountUp(data.longestStreak, slide === 1 ? 104 : 0, 900);
  const animAccUsed = useCountUp(data.accountsUsedCount, slide === 2 ? 201 : 0, 850);
  const animPeak = useCountUp(data.peakConcurrent, slide === 2 ? 202 : 0, 800);

  const handleCopyText = async () => {
    const lines = [
      `REIYA WRAPPED ${data.year} — ${t(arch.title)}`,
      `Playtime: ${formatDurationCompact(data.totalMinutes)} (${data.totalSessions} sessions)`,
      `Accounts used: ${data.accountsUsedCount} / ${data.totalAccountsManaged} (Peak simultaneous: ${data.peakConcurrent}x)`,
      data.topGames[0] ? `#1 Game: ${data.topGames[0].name} (${formatDurationCompact(data.topGames[0].minutes)})` : "",
      data.topAccounts[0] ? `MVP Account: @${data.topAccounts[0].username} (${formatDurationCompact(data.topAccounts[0].minutes)})` : "",
      `Best Streak: ${data.longestStreak}d · ${t(vibe.title)}`,
    ].filter(Boolean).join("\n");
    try {
      await navigator.clipboard.writeText(lines);
      toast.success(t("wrap_copied"));
    } catch {
      toast.error(t("wrap_copy_failed"));
    }
  };

  const handleSavePng = async () => {
    const dataUrl = renderEditorialPosterDataUrl(data, t(arch.title), t(vibe.title));
    if (!dataUrl) {
      toast.error(t("wrap_copy_failed"));
      return;
    }
    try {
      const savedPath = await invoke<string>("save_wrapped_poster", {
        base64Png: dataUrl,
        year: data.year,
      });
      toast.success(t("ui_saved_to").replace("{1}", savedPath));
    } catch (e) {
      if (String(e) !== "cancelled") {
        toast.error(String(e));
      }
    }
  };

  const topGame = data.topGames[0];
  const mvpAcc = data.topAccounts[0];
  const maxMonth = Math.max(1, ...data.monthlyMinutes);
  const fullDays = (data.totalMinutes / 1440).toFixed(1);

  return (
    <div
      className="wrap-full"
      role="dialog"
      aria-modal="true"
      aria-label={`Reiya Wrapped ${data.year}`}
      style={{
        background: theme.bg,
        color: theme.ink,
        ["--w-ink" as string]: theme.ink,
        ["--w-muted" as string]: theme.inkMuted,
        ["--w-accent" as string]: theme.accent,
        ["--w-accent-ink" as string]: theme.accentInk,
        ["--w-card" as string]: theme.cardBg,
        ["--w-border" as string]: theme.cardBorder,
        ["--w-pat" as string]: theme.pattern,
      }}
    >
      {/* Kinetic geometric backdrop layer unique to each slide */}
      <div className="wrap-bg-art" aria-hidden>
        {slide === 0 && (
          <>
            <div className="wrap-marquee wrap-marquee--top">
              <span>{`REIYA WRAPPED ${data.year}  ✦  `.repeat(10)}</span>
            </div>
            <div className="wrap-starburst" />
            <div className="wrap-marquee wrap-marquee--bot">
              <span>{`UNWRAP YOUR ROBLOX YEAR  ✦  `.repeat(10)}</span>
            </div>
          </>
        )}
        {slide === 1 && (
          <div className="wrap-rings">
            <span /><span /><span /><span />
          </div>
        )}
        {slide === 2 && <div className="wrap-stripes" />}
        {slide === 3 && <div className="wrap-sunrays" />}
        {slide === 4 && <div className="wrap-grid-bg" />}
        {slide === 5 && <div className="wrap-waves" />}
        {slide === 6 && <div className="wrap-diamond-spin" />}
        {slide === 7 && <div className="wrap-grid-bg" />}
      </div>

      {/* Confetti celebration on Cover & Final Poster */}
      <ConfettiBurst
        active={!loading && (slide === 0 || slide === 7)}
        colors={CONFETTI_COLORS}
      />

      {/* Top story bar */}
      <header className="wrap-header">
        <div className="wrap-bars">
          {Array.from({ length: SLIDE_COUNT }).map((_, i) => {
            const isPast = i < slide;
            const isActive = i === slide;
            const isFinal = isActive && slide === SLIDE_COUNT - 1;
            return (
              <button key={i} className="wrap-bar" aria-label={`Slide ${i + 1}`} onClick={() => go(i)}>
                {isPast || isFinal ? (
                  <span className="wrap-bar-fill wrap-bar-fill--done" />
                ) : isActive && !loading ? (
                  <span
                    key={`bar-${slide}`}
                    className="wrap-bar-fill wrap-bar-fill--active"
                    style={{
                      animationDuration: `${SLIDE_DURATION_MS}ms`,
                      animationPlayState: paused ? "paused" : "running",
                    }}
                    onAnimationEnd={handleBarEnd}
                  />
                ) : (
                  <span className="wrap-bar-fill" />
                )}
              </button>
            );
          })}
        </div>

        <div className="wrap-top-row">
          <div className="wrap-wordmark">
            <span className="wrap-dot" /> REIYA WRAPPED {data.year}
          </div>
          <div className="wrap-controls">
            <button className="wrap-ctrl-btn" onClick={toggleMute} aria-label={muted ? "Unmute" : "Mute"} title={muted ? "Unmute (M)" : "Mute (M)"}>
              {muted ? <LuVolumeX size={15} /> : (
                <span className="wrap-eq" aria-hidden>
                  <i /><i /><i />
                </span>
              )}
              {!muted && <LuVolume2 size={14} />}
            </button>
            <button className="wrap-ctrl-btn" onClick={() => setPaused(p => !p)} aria-label={paused ? t("wrap_resume") : t("wrap_pause")}>
              {paused ? <LuPlay size={14} /> : <LuPause size={14} />}
            </button>
            <button className="wrap-ctrl-btn" onClick={onClose} aria-label={t("close_btn")}>
              <LuX size={16} />
            </button>
          </div>
        </div>
      </header>

      {/* Main full-bleed editorial canvas */}
      <main className="wrap-canvas" key={slide}>
        {loading ? (
          <div className="wrap-loading">{t("ui_loading")}</div>
        ) : slide === 0 ? (
          /* ── SLIDE 1: BOLD COVER POSTER ── */
          <section className="wrap-slide wrap-slide--center">
            <div className="wrap-stamp wrap-anim-slam">
              {data.isAllTimeFallback ? t("wrap_all_time_badge") : t("wrap_year_badge").replace("{year}", String(data.year))}
            </div>
            <h1 className="wrap-mega wrap-anim-rise" style={{ animationDelay: "90ms" }}>
              {t("wrap_cover_title").replace("{year}", String(data.year))}
            </h1>
            <p className="wrap-lead wrap-anim-rise" style={{ animationDelay: "180ms" }}>
              {t("wrap_cover_sub")}
            </p>
            <div className="wrap-tag-row wrap-anim-rise" style={{ animationDelay: "270ms" }}>
              <span className="wrap-brutal-tag">{t("wrap_chip_accounts").replace("{n}", String(data.accountsUsedCount))}</span>
              <span className="wrap-brutal-tag">{t("wrap_chip_games").replace("{n}", String(data.uniqueGamesCount))}</span>
              <span className="wrap-brutal-tag">{t("wrap_chip_sessions").replace("{n}", String(data.totalSessions))}</span>
            </div>
            <button className="wrap-big-btn wrap-anim-pop" style={{ animationDelay: "360ms" }} onClick={() => go(1)}>
              {t("wrap_start_btn")} <LuArrowRight size={18} />
            </button>
          </section>
        ) : slide === 1 ? (
          /* ── SLIDE 2: TOTAL PLAYTIME & STREAKS ── */
          <section className="wrap-slide wrap-slide--center">
            <div className="wrap-kicker wrap-anim-rise">{t("wrap_time_kicker")}</div>
            <div className="wrap-monument wrap-anim-slam" style={{ animationDelay: "80ms" }}>
              {formatDurationCompact(animMinutes)}
            </div>
            <p className="wrap-lead wrap-anim-rise" style={{ animationDelay: "200ms" }}>
              {data.totalMinutes >= 1440
                ? t("wrap_time_days").replace("{days}", fullDays)
                : t("wrap_time_sessions").replace("{n}", String(data.totalSessions))}
            </p>
            <div className="wrap-trio wrap-anim-rise" style={{ animationDelay: "300ms" }}>
              <div className="wrap-metric-card">
                <small>{t("wrap_stat_sessions")}</small>
                <b>{animSessions}</b>
              </div>
              <div className="wrap-metric-card">
                <small>{t("wrap_stat_active_days")}</small>
                <b>{animDays}</b>
              </div>
              <div className="wrap-metric-card">
                <small>{t("wrap_stat_streak")}</small>
                <b>{animStreak}d</b>
              </div>
            </div>
          </section>
        ) : slide === 2 ? (
          /* ── SLIDE 3: ACCOUNT ARMY (HOW MANY ACCOUNTS USED + PEAK MULTI) ── */
          <section className="wrap-slide">
            <div className="wrap-split-head">
              <div>
                <div className="wrap-kicker wrap-anim-rise">{t("wrap_accounts_kicker")}</div>
                <div style={{ display: "flex", alignItems: "baseline", gap: 14, flexWrap: "wrap" }}>
                  <span className="wrap-monument wrap-anim-slam" style={{ fontSize: "clamp(64px, 10vw, 112px)" }}>
                    {animAccUsed}
                  </span>
                  <span className="wrap-sub-big wrap-anim-rise" style={{ animationDelay: "120ms" }}>
                    {t("wrap_accounts_of_total").replace("{total}", String(data.totalAccountsManaged))}
                  </span>
                </div>
              </div>
              <div className="wrap-peak-badge wrap-anim-pop" style={{ animationDelay: "220ms" }}>
                <small>PEAK MULTI</small>
                <b>{animPeak}x</b>
                <span>{t("wrap_peak_simultaneous").replace("{n}", String(data.peakConcurrent))}</span>
              </div>
            </div>

            <div className="wrap-list" style={{ marginTop: 22 }}>
              {data.topAccounts.length === 0 ? (
                <div className="wrap-empty-box">{t("wrap_no_sessions_yet")}</div>
              ) : data.topAccounts.map((acc, i) => (
                <div key={`${acc.userId}-${acc.username}`} className="wrap-list-row wrap-anim-slide" style={{ animationDelay: `${160 + i * 95}ms` }}>
                  <span className="wrap-rank-idx">0{i + 1}</span>
                  {acc.avatarUrl ? (
                    <img src={acc.avatarUrl} alt="" className="wrap-face" />
                  ) : (
                    <div className="wrap-face wrap-face--txt">{acc.username.slice(0, 2).toUpperCase()}</div>
                  )}
                  <div className="wrap-list-main">
                    <div className="wrap-list-title">
                      @{acc.username}
                      {i === 0 && <span className="wrap-mvp-pill">{t("wrap_mvp_label")}</span>}
                    </div>
                    <div className="wrap-track">
                      <span className="wrap-fill" style={{ ["--w-pct" as string]: `${Math.max(8, acc.sharePct)}%`, animationDelay: `${280 + i * 95}ms` }} />
                    </div>
                  </div>
                  <div className="wrap-list-val">
                    <b>{formatDurationCompact(acc.minutes)}</b>
                    <small>{acc.sessions}x</small>
                  </div>
                </div>
              ))}
            </div>
          </section>
        ) : slide === 3 ? (
          /* ── SLIDE 4: #1 MOST-PLAYED GAME SPOTLIGHT ── */
          <section className="wrap-slide wrap-slide--center">
            <div className="wrap-kicker wrap-anim-rise">{t("wrap_top_game_kicker")}</div>
            {topGame ? (
              <>
                <div className="wrap-cover-stage wrap-anim-pop" style={{ animationDelay: "100ms" }}>
                  <span className="wrap-cover-sticker">#1</span>
                  <div className="wrap-cover-frame">
                    {topGame.placeId ? (
                      <GameIcon placeId={topGame.placeId} urls={[thumbs[topGame.placeId]]} />
                    ) : (
                      <LuGamepad2 size={54} />
                    )}
                  </div>
                </div>
                <h2 className="wrap-mega wrap-anim-rise" style={{ fontSize: "clamp(30px, 5vw, 52px)", animationDelay: "200ms" }}>
                  {topGame.name}
                </h2>
                <p className="wrap-lead wrap-anim-rise" style={{ animationDelay: "290ms" }}>
                  {t("wrap_top_game_stats")
                    .replace("{time}", formatDurationCompact(topGame.minutes))
                    .replace("{pct}", String(topGame.sharePct))
                    .replace("{n}", String(topGame.sessions))}
                </p>
                {data.longestSession && data.longestSession.minutes > 0 && (
                  <div className="wrap-marathon-strip wrap-anim-rise" style={{ animationDelay: "380ms" }}>
                    {t("wrap_longest_session")
                      .replace("{time}", formatDurationCompact(data.longestSession.minutes))
                      .replace("{game}", data.longestSession.gameName)
                      .replace("{user}", data.longestSession.username)}
                  </div>
                )}
              </>
            ) : (
              <div className="wrap-empty-box">{t("wrap_no_sessions_yet")}</div>
            )}
          </section>
        ) : slide === 4 ? (
          /* ── SLIDE 5: TOP 5 GAMES ── */
          <section className="wrap-slide">
            <div className="wrap-kicker wrap-anim-rise">{t("wrap_top5_kicker")}</div>
            <h2 className="wrap-mega wrap-anim-rise" style={{ fontSize: "clamp(30px, 4.6vw, 48px)", textAlign: "left", marginBottom: 18, animationDelay: "80ms" }}>
              {t("wrap_top5_title")}
            </h2>
            <div className="wrap-list">
              {data.topGames.length === 0 ? (
                <div className="wrap-empty-box">{t("wrap_no_sessions_yet")}</div>
              ) : data.topGames.map((g, i) => (
                <div key={`${g.placeId}-${g.name}`} className="wrap-list-row wrap-anim-slide" style={{ animationDelay: `${140 + i * 100}ms` }}>
                  <span className="wrap-rank-idx">0{i + 1}</span>
                  <div className="wrap-game-sq">
                    {g.placeId ? <GameIcon placeId={g.placeId} urls={[thumbs[g.placeId]]} /> : <LuGamepad2 size={18} />}
                  </div>
                  <div className="wrap-list-main">
                    <div className="wrap-list-title">{g.name}</div>
                    <div className="wrap-track">
                      <span className="wrap-fill" style={{ ["--w-pct" as string]: `${Math.max(8, g.sharePct)}%`, animationDelay: `${260 + i * 100}ms` }} />
                    </div>
                  </div>
                  <div className="wrap-list-val">
                    <b>{formatDurationCompact(g.minutes)}</b>
                    <small>{g.sessions}x</small>
                  </div>
                </div>
              ))}
            </div>
          </section>
        ) : slide === 5 ? (
          /* ── SLIDE 6: PLAY RHYTHM & 12-MONTH CHART ── */
          <section className="wrap-slide">
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
              <div>
                <div className="wrap-kicker wrap-anim-rise">{t("wrap_rhythm_kicker")}</div>
                <h2 className="wrap-mega wrap-anim-rise" style={{ fontSize: "clamp(30px, 5vw, 52px)", textAlign: "left", animationDelay: "80ms" }}>
                  {t(vibe.title)}
                </h2>
              </div>
              <div className="wrap-stamp wrap-anim-slam" style={{ animationDelay: "160ms" }}>
                {vibe.tag} · {formatHour12(data.peakHour)}
              </div>
            </div>
            <p className="wrap-lead wrap-anim-rise" style={{ textAlign: "left", marginBottom: 20, animationDelay: "160ms" }}>
              {t(vibe.desc).replace("{hour}", formatHour12(data.peakHour))}
            </p>

            {/* Swiss vertical month chart */}
            <div className="wrap-chart">
              {data.monthlyMinutes.map((mins, idx) => {
                const pct = Math.round((mins / maxMonth) * 100);
                const isPeak = idx === data.peakMonthIdx && mins > 0;
                return (
                  <div key={MONTHS_SHORT[idx]} className="wrap-chart-col">
                    <div className="wrap-chart-track">
                      <div
                        className={`wrap-chart-bar${isPeak ? " is-peak" : ""}`}
                        style={{
                          ["--bar-h" as string]: `${Math.max(mins > 0 ? 16 : 6, pct)}%`,
                          animationDelay: `${160 + idx * 45}ms`,
                        }}
                      />
                    </div>
                    <span className={isPeak ? "is-peak" : undefined}>{MONTHS_SHORT[idx]}</span>
                  </div>
                );
              })}
            </div>

            <div className="wrap-trio wrap-anim-rise" style={{ marginTop: 18, animationDelay: "360ms" }}>
              <div className="wrap-metric-card">
                <small>{t("wrap_peak_month")}</small>
                <b>{MONTHS_SHORT[data.peakMonthIdx]}</b>
              </div>
              <div className="wrap-metric-card">
                <small>{t("wrap_peak_day")}</small>
                <b>{WEEKDAYS[data.peakWeekdayIdx].slice(0, 3).toUpperCase()}</b>
              </div>
              <div className="wrap-metric-card">
                <small>{t("wrap_avg_session")}</small>
                <b>{formatDurationCompact(data.avgSessionMin)}</b>
              </div>
            </div>

            {(data.ramFreedMb > 0 || data.afkSaves > 0 || data.topLaunchGroup || data.favoriteTheme) && (
              <div className="wrap-tag-row wrap-anim-rise" style={{ justifyContent: "flex-start", marginTop: 14, animationDelay: "460ms" }}>
                {data.ramFreedMb > 0 && <span className="wrap-brutal-tag">{t("wrap_ram_freed").replace("{mb}", String(data.ramFreedMb))}</span>}
                {data.afkSaves > 0 && <span className="wrap-brutal-tag">{t("wrap_afk_saves").replace("{n}", String(data.afkSaves))}</span>}
                {data.topLaunchGroup && <span className="wrap-brutal-tag">{t("wrap_top_group").replace("{name}", data.topLaunchGroup)}</span>}
                {data.favoriteTheme && <span className="wrap-brutal-tag">{t("wrap_fav_theme").replace("{name}", data.favoriteTheme)}</span>}
              </div>
            )}
          </section>
        ) : slide === 6 ? (
          /* ── SLIDE 7: ARCHETYPE REVEAL ── */
          <section className="wrap-slide wrap-slide--center">
            <div className="wrap-kicker wrap-anim-rise">{t("wrap_persona_kicker")}</div>
            <div className="wrap-arch-badge wrap-anim-slam" style={{ animationDelay: "100ms" }}>
              <span>{arch.code}</span>
            </div>
            <h2 className="wrap-mega wrap-anim-rise" style={{ animationDelay: "200ms" }}>
              {t(arch.title)}
            </h2>
            <p className="wrap-lead wrap-anim-rise" style={{ maxWidth: 500, animationDelay: "300ms" }}>
              {t(arch.desc)}
            </p>
            <div className="wrap-tag-row wrap-anim-rise" style={{ animationDelay: "400ms" }}>
              <span className="wrap-brutal-tag">{t("wrap_chip_accounts").replace("{n}", String(data.accountsUsedCount))}</span>
              <span className="wrap-brutal-tag">{t("wrap_peak_simultaneous").replace("{n}", String(data.peakConcurrent))}</span>
              {mvpAcc && <span className="wrap-brutal-tag">{t("wrap_mvp_label")}: @{mvpAcc.username}</span>}
            </div>
          </section>
        ) : (
          /* ── SLIDE 8: EDITORIAL SHARE POSTER ── */
          <section className="wrap-slide">
            <div className="wrap-final-poster wrap-anim-pop">
              <div className="wrap-final-head">
                <div>
                  <div className="wrap-final-tag">REIYA WRAPPED // {data.year}</div>
                  <div className="wrap-final-title">{t(arch.title).toUpperCase()}</div>
                </div>
                <span className="wrap-final-vibe">{vibe.tag} · {t(vibe.title)}</span>
              </div>

              <div className="wrap-final-grid">
                <div className="wrap-final-tile" style={{ background: "#0B0B0D", color: "#D4FF4F" }}>
                  <small>{t("wrap_poster_time")}</small>
                  <b>{formatDurationCompact(data.totalMinutes)}</b>
                </div>
                <div className="wrap-final-tile" style={{ background: "#FF2A7A", color: "#FFF8EC" }}>
                  <small>{t("wrap_poster_accounts")}</small>
                  <b>{data.accountsUsedCount} / {data.totalAccountsManaged}</b>
                </div>
                <div className="wrap-final-tile" style={{ background: "#1B3BFF", color: "#FAFF00" }}>
                  <small>{t("wrap_poster_peak")}</small>
                  <b>{data.peakConcurrent}x</b>
                </div>
                <div className="wrap-final-tile" style={{ background: "#FFF4DF", color: "#0B0B0D" }}>
                  <small>{t("wrap_stat_sessions")}</small>
                  <b>{data.totalSessions}</b>
                </div>
              </div>

              <div className="wrap-final-lists">
                <div className="wrap-final-box">
                  <div className="wrap-final-box-head" style={{ background: "#0B0B0D", color: "#D4FF4F" }}>{t("wrap_poster_top_games")}</div>
                  {data.topGames.slice(0, 3).map((g, i) => (
                    <div key={g.name + i} className="wrap-final-row">
                      <span>0{i + 1}</span>
                      <b>{g.name}</b>
                      <small>{formatDurationCompact(g.minutes)}</small>
                    </div>
                  ))}
                </div>
                <div className="wrap-final-box">
                  <div className="wrap-final-box-head" style={{ background: "#1B3BFF", color: "#FFFFFF" }}>{t("wrap_poster_top_accounts")}</div>
                  {data.topAccounts.slice(0, 3).map((a, i) => (
                    <div key={a.username + i} className="wrap-final-row">
                      <span>0{i + 1}</span>
                      <b>@{a.username}</b>
                      <small>{formatDurationCompact(a.minutes)}</small>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="wrap-final-actions wrap-anim-rise" style={{ animationDelay: "220ms" }}>
              <button className="wrap-big-btn" onClick={() => void handleSavePng()}>
                <LuDownload size={16} /> {t("wrap_save_png")}
              </button>
              <button className="wrap-big-btn wrap-big-btn--outline" onClick={() => void handleCopyText()}>
                <LuCopy size={16} /> {t("wrap_copy_stats")}
              </button>
            </div>
          </section>
        )}
      </main>

      {/* Bottom editorial navigation strip */}
      <footer className="wrap-footer">
        <button className="wrap-nav-pill" disabled={slide === 0} onClick={() => go(slide - 1)}>
          <LuChevronLeft size={16} /> {t("ob_back")}
        </button>
        <span className="wrap-step-num">0{slide + 1} / 0{SLIDE_COUNT}</span>
        {slide < SLIDE_COUNT - 1 ? (
          <button className="wrap-nav-pill" onClick={() => go(slide + 1)}>
            {t("tour_next")} <LuChevronRight size={16} />
          </button>
        ) : (
          <button className="wrap-nav-pill" onClick={onClose}>
            {t("tour_finish")}
          </button>
        )}
      </footer>
    </div>
  );
}
