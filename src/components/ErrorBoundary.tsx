import { Component, type ReactNode } from "react";
import { useLanguage } from "../context/LanguageContext";

/** Keeps a page that failed from taking the rest of Reiya with it. Clears when `resetKey` changes. */
export class ErrorBoundary extends Component<{ resetKey: string; children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidUpdate(previous: { resetKey: string }) {
    if (this.state.error && previous.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return <Problem error={this.state.error} onRetry={() => this.setState({ error: null })} />;
  }
}

function Problem({ error, onRetry }: { error: Error; onRetry: () => void }) {
  const { t } = useLanguage();
  return (
    <div role="alert" style={{ padding: 28, display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 10 }}>
      <strong style={{ color: "var(--t1)" }}>{t("ui_this_page_could_not_be_shown")}</strong>
      <span style={{ color: "var(--t2)", fontSize: 12 }}>{t("ui_your_accounts_and_running_games_are")} {error.message}</span>
      <button className="btn btn-ghost" onClick={onRetry}>{t("upd_try_again")}</button>
    </div>
  );
}
