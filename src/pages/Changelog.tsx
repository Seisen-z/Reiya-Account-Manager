import { useState } from "react";
import { useLanguage } from "../context/LanguageContext";
import { useUpdate } from "../context/UpdateContext";
import { CHANGELOG, ChangeKind } from "../data/changelog";
import { openKofi } from "../components/KofiButton";

const GROUPS: [ChangeKind, string][] = [["new", "New"], ["improved", "Improved"], ["fixed", "Fixed"]];

function formatDate(iso: string | null): string {
  if (!iso) return "Not yet released";
  return new Date(iso + "T00:00:00").toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
}

const versionName = (v: string) => (v === "Unreleased" ? "Next" : `v${v}`);

/** Versions on the left, the notes for the chosen one on the right. */
export default function Changelog() {
  const { t } = useLanguage();
  const { currentVersion } = useUpdate();
  const [picked, setPicked] = useState<string | null>(null);
  const release = CHANGELOG.find(r => r.version === picked) ?? CHANGELOG.find(r => r.version === currentVersion) ?? CHANGELOG[0];

  return (
    <div className="settings">
      <nav className="settings-nav" aria-label={t("changelog")}>
        {CHANGELOG.map(r => (
          <button key={r.version} className={`settings-nav-item ${r === release ? "active" : ""}`} onClick={() => setPicked(r.version)} style={{ flexShrink: 0 }}>
            {versionName(r.version)}
            {r.version === currentVersion && <span style={{ marginLeft: "auto", fontSize: 10.5, opacity: 0.6 }}>Installed</span>}
          </button>
        ))}
      </nav>

      <article className="settings-body scroll" style={{ flex: 1, overflowY: "auto" }}>
        <header>
          <h1 style={{ fontSize: 22, fontWeight: 800, letterSpacing: "-0.4px" }}>{release.title}</h1>
          <div className="row-desc">{versionName(release.version)} · {formatDate(release.date)}</div>
        </header>

        {GROUPS.map(([kind, heading]) => {
          const changes = release.changes.filter(c => c.kind === kind);
          return changes.length > 0 && (
            <section key={kind}>
              <h2 style={{ fontSize: 13, fontWeight: 800, paddingBottom: 8, borderBottom: "1px solid var(--border)" }}>{heading}</h2>
              <ul style={{ margin: "10px 0 0", paddingLeft: 18, display: "flex", flexDirection: "column", gap: 8 }}>
                {changes.map(c => <li key={c.text} style={{ fontSize: 12.5, color: "var(--t2)", lineHeight: 1.65 }}>{c.text}</li>)}
              </ul>
            </section>
          );
        })}

        <p className="row-desc" style={{ marginTop: 6 }}>
          Reiya is kept up by donations. <button type="button" onClick={openKofi} style={{ border: "none", background: "none", padding: 0, font: "inherit", color: "var(--t1)", textDecoration: "underline", cursor: "pointer" }}>Support it on Ko-fi</button>.
        </p>
      </article>
    </div>
  );
}
