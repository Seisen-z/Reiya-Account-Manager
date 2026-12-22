import { forgetAccountLaunch, type LaunchFeedback } from "../lib/useAccountLauncher";
import { useLanguage } from "../context/LanguageContext";
import { explainLaunchError } from "../lib/launchErrors";
import { LaunchFixButton } from "./LaunchFixButton";

export function AccountLaunchStatus({ state, running, account, onRetry }: {
  state?: LaunchFeedback;
  running: boolean;
  account: { user_id: number; username: string };
  onRetry: () => void;
}) {
  const { t } = useLanguage();
  if (!state && !running) return null;
  const problem = state?.phase === "failed" ? explainLaunchError(state.error, t) : null;
  return (
    <div aria-live="polite" style={{ minWidth: 0, marginTop: 3, fontSize: 10, lineHeight: 1.35 }}>
      {state?.phase === "launching" ? <span style={{ color: "var(--amber)" }}>{t("launching_suffix")}</span>
        : running ? <span style={{ color: "var(--green)" }}>{t("acc_status_playing")}</span>
        : state?.phase === "requested" ? <span style={{ color: "var(--t2)" }}>{t("launch_requested")}</span>
        : null}
      {problem && (
        <div>
          <span style={{ display: "block", color: "var(--red)", overflowWrap: "anywhere" }}>{problem.text}</span>
          <LaunchFixButton fix={problem.fix} accounts={[account]} onRetry={onRetry} onDone={() => forgetAccountLaunch(account.user_id)}
            style={{ padding: "2px 6px", fontSize: 10, marginTop: 4 }} />
        </div>
      )}
    </div>
  );
}
