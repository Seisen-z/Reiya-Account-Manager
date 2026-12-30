/** What can be done about a failed launch with one click. */
export type LaunchFix = "login" | "bootstrapper" | "retry";

/** Error texts from the Rust side, the text to show for them, and the button that helps. */
const KNOWN: [RegExp, string, LaunchFix | null][] = [
  [/^login expired|cookie is not valid|cookie may be expired/i, "launch_err_login", "login"],
  [/cooldown/i, "launch_err_cooldown", "retry"],
  [/limiting logins/i, "launch_err_limited", "retry"],
  [/did not accept this login/i, "launch_err_refused", "retry"],
  [/download/i, "launch_err_download", "retry"],
  [/couldn't reach roblox|error sending request|timed out/i, "launch_err_offline", "retry"],
  [/not installed|not found\. is roblox|install not found|no roblox install|incomplete|no active reiya/i, "launch_err_missing", "bootstrapper"],
  [/cancelled/i, "launch_err_cancelled", "retry"],
  [/already launching/i, "launch_err_busy", null],
  [/invalid (preset )?place id|invalid job id/i, "launch_err_place", null],
];

export function explainLaunchError(error: string, t: (key: string) => string): { text: string; fix: LaunchFix | null } {
  const reason = error.replace(/^Error: /, "");
  if (/banned|moderated|terminated|not approved/i.test(reason)) {
    return { text: reason, fix: null };
  }
  const known = KNOWN.find(([pattern]) => pattern.test(reason));
  if (!known) return { text: reason, fix: "retry" };
  const seconds = /in (\d+) seconds/.exec(reason)?.[1] ?? "?";
  return { text: t(known[1]).replace("{s}", seconds), fix: known[2] };
}
