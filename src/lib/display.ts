import { getCurrentWebview } from "@tauri-apps/api/webview";

export const TEXT_SIZES = ["90", "100", "110", "125"];

/** Applies the text size and compact mode from the settings to this window. */
export function applyDisplay(settings: { TextSize?: unknown; CompactMode?: unknown }) {
  const size = TEXT_SIZES.includes(String(settings.TextSize)) ? Number(settings.TextSize) : 100;
  document.documentElement.toggleAttribute("data-compact", settings.CompactMode === true);
  getCurrentWebview().setZoom(size / 100).catch(() => {});
}
