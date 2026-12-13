// Preset values and room estimates adapted from RoALT (MIT, (c) 2026 inspectsoftware).
// See THIRD_PARTY_NOTICES.md.
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

export interface Perf {
  fpsCap: number;
  lowGraphics: boolean;
  lighterRendering: boolean;
  msaa: string;
  texture: string;
  renderMode: string;
  graySky: boolean;
  noGrass: boolean;
  lowestQuality: boolean;
  pauseLighting: boolean;
  minimizeOnLaunch: boolean;
  tinyOnLaunch: boolean;
  tinyWidth: number;
  tinyHeight: number;
  tuner: "off" | "watch" | "auto";
  aim: "strict" | "balanced" | "relaxed";
  mainUserId: number | null;
  adaptive: boolean;
  backgroundCpuCap: number;
  backgroundEco: boolean;
  fairCap: boolean;
  loadShield: boolean;
  spreadCores: boolean;
  trimEveryMin: number;
  throttleAboveMb: number;
  throttleCpuCap: number;
  restartAboveMb: number;
  closeNewestPercent: number;
  antiAfk: boolean;
  antiAfkMin: number;
}

export interface Client {
  pid: number;
  hwnd: number;
  userId: number | null;
  username: string | null;
  avatarUrl: string | null;
  gameName: string | null;
  startTime: string | null;
  cpu: number;
  memoryMb: number;
  commitMb: number;
  minimized: boolean;
  main: boolean;
  cpuCap: number | null;
  eco: boolean;
  limitError: string | null;
}

export interface Status {
  clients: Client[];
  cpu: number;
  memoryPercent: number;
  tunerNote: string;
}

export interface PcInfo {
  cores: number;
  ramMb: number;
  otherMemoryMb: number;
  otherCores: number;
  cpu: string;
  gpu: string;
}

export function usePerformance(onError: (message: string) => void) {
  const [perf, setPerf] = useState<Perf | null>(null);
  const latest = useRef<Perf | null>(null);
  useEffect(() => {
    invoke<Perf>("get_performance").then(p => { latest.current = p; setPerf(p); }).catch(e => onError(String(e)));
  }, []);

  const update = useCallback((patch: Partial<Perf>) => {
    if (!latest.current) return;
    const next = { ...latest.current, ...patch };
    latest.current = next;
    setPerf(next);
    invoke<Perf>("save_performance", { settings: next })
      .then(saved => { if (latest.current === next) { latest.current = saved; setPerf(saved); } })
      .catch(e => onError(String(e)));
  }, [onError]);

  return [perf, update] as const;
}

export function useStatus(intervalMs = 2000) {
  const [status, setStatus] = useState<Status | null>(null);
  useEffect(() => {
    let alive = true;
    const read = () => invoke<Status>("performance_status").then(s => { if (alive) setStatus(s); }).catch(() => {});
    read();
    const id = setInterval(read, intervalMs);
    return () => { alive = false; clearInterval(id); };
  }, [intervalMs]);
  return status;
}

export type PresetId = "maxAlts" | "balanced" | "defaults";

export const PRESETS: { id: PresetId; name: string; blurb: string; facts: string[]; values: Partial<Perf>; perClient: [mb: number, cores: number] }[] = [
  {
    id: "maxAlts",
    name: "Farm mode",
    blurb: "Fit as many accounts as your PC can hold.",
    facts: ["Frames limited to 10", "Graphics turned right down", "Small windows", "Alts start hidden", "Alts get 25% CPU", "Less CPU each as you add more", "Memory freed every 15 min"],
    perClient: [600, 0.1],
    values: {
      fpsCap: 10, lowGraphics: true, lighterRendering: true, msaa: "x1", texture: "lowest", renderMode: "default",
      graySky: true, noGrass: true, lowestQuality: true, pauseLighting: true, minimizeOnLaunch: true,
      tinyOnLaunch: true, tinyWidth: 240, tinyHeight: 180, trimEveryMin: 15, spreadCores: true, fairCap: true,
      adaptive: true, backgroundCpuCap: 25, backgroundEco: true,
    },
  },
  {
    id: "balanced",
    name: "Everyday",
    blurb: "Smooth enough to play, light on your PC.",
    facts: ["Frames limited to 30", "Graphics turned right down", "Windows stay open", "Alts get 50% CPU", "Memory freed every 30 min"],
    perClient: [900, 0.3],
    values: {
      fpsCap: 30, lowGraphics: true, lighterRendering: true, msaa: "x1", texture: "lowest", renderMode: "default",
      graySky: false, noGrass: true, lowestQuality: true, pauseLighting: false, minimizeOnLaunch: false,
      tinyOnLaunch: false, trimEveryMin: 30, spreadCores: true, fairCap: false,
      adaptive: true, backgroundCpuCap: 50, backgroundEco: true,
    },
  },
  {
    id: "defaults",
    name: "Untouched",
    blurb: "Roblox runs the way you set it up.",
    facts: ["Frame rate unchanged", "Your own graphics", "Windows stay open", "No CPU limits"],
    perClient: [1400, 0.9],
    values: {
      fpsCap: 0, lowGraphics: false, lighterRendering: false, minimizeOnLaunch: false, tinyOnLaunch: false,
      trimEveryMin: 0, spreadCores: false, fairCap: false, adaptive: false, throttleAboveMb: 0, restartAboveMb: 0,
    },
  },
];

export const matches = (perf: Perf, preset: (typeof PRESETS)[number]) =>
  (Object.keys(preset.values) as (keyof Perf)[]).every(k => perf[k] === preset.values[k]);

/** The same PC with only Windows and Reiya running, to judge the hardware rather than this moment. */
export const idle = (pc: PcInfo): PcInfo =>
  ({ ...pc, otherMemoryMb: Math.min(pc.otherMemoryMb, 4000), otherCores: Math.min(pc.otherCores, 0.8) });

/** How many clients fit, leaving 15% of RAM and CPU free. */
export function room(pc: PcInfo, [mb, cores]: [number, number]) {
  const fit = (all: number, other: number, per: number) => Math.max(0, Math.floor((0.85 * all - other) / per));
  return Math.min(fit(pc.ramMb, pc.otherMemoryMb, mb), fit(pc.cores, pc.otherCores, cores));
}
