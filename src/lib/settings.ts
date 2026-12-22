import { invoke } from "@tauri-apps/api/core";

/**
 * Saves changed settings a moment after the last change. Only the changed keys are sent, so
 * recent games, pinned games and anything another page saved meanwhile are never overwritten.
 */
export function createSettingsSaver(delay: number, done: (error: string | null) => void) {
  let pending: Record<string, unknown> = {};
  let timer: number | undefined;
  const flush = async () => {
    window.clearTimeout(timer);
    const settings = pending;
    if (Object.keys(settings).length === 0) return;
    pending = {};
    try {
      await invoke("save_settings", { settings });
      done(null);
    } catch (e) {
      pending = { ...settings, ...pending }; // try again with the next change
      done(String(e));
    }
  };
  return {
    set(key: string, value: unknown) {
      pending[key] = value;
      window.clearTimeout(timer);
      timer = window.setTimeout(flush, delay);
    },
    flush,
  };
}
