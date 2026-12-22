import { FC, useState } from "react";
import { useLanguage } from "../context/LanguageContext";
import type { LaunchGroup } from "../lib/launchGroups";
import { FieldLabel, HomeModal, type Account } from "../pages/Home";
import { GameIcon } from "./GameIcon";
import { GamepadIcon, PlayIcon, SettingsIcon } from "./Icons";
import { SectionHeader } from "./SectionHeader";

/** Saved sets of accounts and a game, each started with one click. */
export const LaunchGroups: FC<{
  groups: LaunchGroup[];
  accounts: Account[];
  thumbs: Record<string, string>;
  busy: boolean;
  onLaunch: (group: LaunchGroup) => void;
  onEdit: (group: LaunchGroup) => void;
}> = ({ groups, accounts, thumbs, busy, onLaunch, onEdit }) => {
  const { t } = useLanguage();
  if (groups.length === 0) return null;
  return (
    <div style={{ marginBottom: 22, flexShrink: 0 }}>
      <SectionHeader dotColor="var(--t1)" title={t("groups_title")} style={{ marginBottom: 10 }} />
      <div className="launch-groups">
        {groups.map(group => {
          const members = accounts.filter(a => group.userIds.includes(a.user_id));
          const count = t("groups_accounts").replace("{n}", String(members.length));
          return (
            <div key={group.id} style={{ position: "relative" }}>
              <button
                className="launch-chip" style={{ paddingInlineEnd: 62 }}
                disabled={busy || members.length === 0}
                onClick={() => onLaunch(group)}
                title={`${members.map(a => `@${a.username}`).join(", ")}\n${group.gameName || t("home_bar_roblox_home")}`}
              >
                <span className="launch-chip-faces">
                  <span style={{ overflow: "hidden", borderRadius: 9 }}>
                    {group.placeId
                      ? <GameIcon placeId={group.placeId} urls={[thumbs[group.placeId]]} />
                      : <GamepadIcon size={14} color="var(--t3)" />}
                  </span>
                </span>
                <span className="launch-chip-text">
                  <b>{group.name}</b>
                  <small>{count} · {group.gameName || t("home_bar_roblox_home")}</small>
                </span>
                <span className="launch-chip-play" style={{ position: "absolute", insetInlineEnd: 36 }}><PlayIcon size={9} color="currentColor" /></span>
              </button>
              <button className="topbar-icon" aria-label={t("groups_edit")} title={t("groups_edit")} onClick={() => onEdit(group)}
                style={{ position: "absolute", insetInlineEnd: 6, top: "50%", transform: "translateY(-50%)", width: 26, height: 26 }}>
                <SettingsIcon size={12} />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
};

/** Names a new launch group, or changes a saved one. */
export function LaunchGroupDialog({ group, isNew, accounts, onSave, onDelete, onClose }: {
  group: LaunchGroup;
  isNew: boolean;
  accounts: Account[];
  onSave: (group: LaunchGroup) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const { t } = useLanguage();
  const [name, setName] = useState(group.name);
  const [userIds, setUserIds] = useState(() => new Set(group.userIds));
  const canSave = name.trim() !== "" && userIds.size > 0;
  const save = () => { if (canSave) onSave({ ...group, name: name.trim(), userIds: [...userIds] }); };
  return (
    <HomeModal title={t(isNew ? "groups_new" : "groups_edit")} onClose={onClose}>
      <div>
        <FieldLabel>{t("groups_name")}</FieldLabel>
        <input autoFocus className="field" style={{ width: "100%" }} value={name} maxLength={40} aria-label={t("groups_name")}
          onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === "Enter") save(); }} />
      </div>
      <div>
        <FieldLabel>{t("home_bar_game")}</FieldLabel>
        <div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 12.5, fontWeight: 700, color: "var(--t1)" }}>
          <span style={{ width: 32, height: 32, borderRadius: 8, overflow: "hidden", display: "flex", alignItems: "center", justifyContent: "center", background: "var(--g05)", flexShrink: 0 }}>
            {group.placeId ? <GameIcon placeId={group.placeId} /> : <GamepadIcon size={14} color="var(--t3)" />}
          </span>
          {group.gameName || t("home_bar_roblox_home")}{group.accessCode && ` · ${t("private_server")}`}
        </div>
      </div>
      <div>
        <FieldLabel>{t("accounts")} · {userIds.size}</FieldLabel>
        <div style={{ maxHeight: 220, overflowY: "auto", display: "flex", flexDirection: "column", gap: 2 }}>
          {accounts.map(a => (
            <label key={a.user_id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "6px 4px", fontSize: 12, color: "var(--t1)", cursor: "pointer" }}>
              <input type="checkbox" checked={userIds.has(a.user_id)} onChange={() => setUserIds(prev => {
                const next = new Set(prev);
                if (!next.delete(a.user_id)) next.add(a.user_id);
                return next;
              })} />
              {a.display_name || a.username} <span style={{ color: "var(--t3)" }}>@{a.username}</span>
            </label>
          ))}
        </div>
      </div>
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        {!isNew && <button className="btn btn-danger" style={{ marginInlineEnd: "auto" }} onClick={onDelete}>{t("groups_delete")}</button>}
        <button className="btn btn-ghost" onClick={onClose}>{t("cancel")}</button>
        <button className="btn btn-primary" disabled={!canSave} onClick={save}>{t("save")}</button>
      </div>
    </HomeModal>
  );
}
