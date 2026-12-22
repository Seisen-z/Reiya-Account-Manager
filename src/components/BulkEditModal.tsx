import { useLanguage } from "../context/LanguageContext";
import { FC, useEffect, useState } from "react";
import { AccountModal, FieldLabel, ModalActions, ModalBtn } from "../pages/Accounts";

export interface BulkEditValue {
  placeId: string;
  gameName: string;
  privateServer: string;
  launcher: string;
  delay: string;
  favGames: string;
  favMode: "add" | "replace";
  notes: string;
  notesMode: "replace" | "append";
  addTags: string;
  removeTags: string;
}

const EMPTY: BulkEditValue = {
  placeId: "", gameName: "", privateServer: "", launcher: "", delay: "",
  favGames: "", favMode: "add", notes: "", notesMode: "replace", addTags: "", removeTags: "",
};

type Tab = "games" | "notes";

export const BulkEditModal: FC<{
  open: boolean;
  selectedCount: number;
  saving: boolean;
  error: string;
  onClose: () => void;
  onApply: (value: BulkEditValue) => void;
}> = ({ open, selectedCount, saving, error, onClose, onApply }) => {
  const { t } = useLanguage();
  const [value, setValue] = useState<BulkEditValue>(EMPTY);
  const [tab, setTab] = useState<Tab>("games");
  useEffect(() => { if (open) { setValue(EMPTY); setTab("games"); } }, [open]);
  if (!open) return null;

  const set = <K extends keyof BulkEditValue>(key: K, next: BulkEditValue[K]) => setValue(prev => ({ ...prev, [key]: next }));
  const input = { width: "100%", height: 34, padding: "0 11px", borderRadius: 8, outline: "none", background: "var(--g03)", border: "1px solid var(--g07)", color: "var(--t1)", fontSize: 11.5 } as const;
  const seg = (active: boolean) => ({
    flex: 1, height: 28, borderRadius: 7, fontSize: 11, fontWeight: 700, cursor: "pointer",
    border: "none", background: active ? "var(--g08)" : "transparent", color: active ? "var(--t1)" : "var(--t3)",
  }) as const;
  const hasChanges = Object.entries(value).some(([k, v]) => !["favMode", "notesMode"].includes(k) && String(v).trim() !== "");

  return (
    <AccountModal title={t("ui_edit_accounts").replace("{1}", String(selectedCount))} onClose={onClose} wide>
      <div style={{ fontSize: 11, color: "var(--t3)", lineHeight: 1.5, marginBottom: 12 }}>
        {t("ui_only_the_fields_you_fill_in")}
      </div>

      <div style={{ display: "flex", gap: 4, padding: 3, borderRadius: 10, background: "var(--g02)", border: "1px solid var(--g05)", marginBottom: 14 }}>
        <button style={seg(tab === "games")} onClick={() => setTab("games")}>{t("ui_games_launch")}</button>
        <button style={seg(tab === "notes")} onClick={() => setTab("notes")}>{t("ui_notes_tags")}</button>
      </div>

      {error && <div style={{ padding: "7px 10px", marginBottom: 10, borderRadius: 7, background: "rgba(248,113,113,0.08)", color: "var(--red)", fontSize: 11 }}>{error}</div>}

      {tab === "games" ? (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          <div><FieldLabel>{t("default_place_id_label")}</FieldLabel><input value={value.placeId} onChange={e => set("placeId", e.target.value.replace(/\D/g, ""))} placeholder={t("ui_unchanged")} style={input} /></div>
          <div><FieldLabel>{t("ui_default_game_name")}</FieldLabel><input value={value.gameName} onChange={e => set("gameName", e.target.value)} placeholder={t("ui_unchanged")} style={input} /></div>
          <div style={{ gridColumn: "1 / -1" }}><FieldLabel>{t("ui_private_server_url_code")}</FieldLabel><input value={value.privateServer} onChange={e => set("privateServer", e.target.value)} placeholder={t("ui_unchanged")} style={input} /></div>
          <div>
            <FieldLabel>{t("launcher")}</FieldLabel>
            <select value={value.launcher} onChange={e => set("launcher", e.target.value)} style={input}>
              <option value="">{t("ui_unchanged")}</option>
              <option value="global">{t("ui_use_global_setting")}</option>
              <option value="official">{t("official_roblox_name")}</option>
              <option value="reiya">Reiya Built-in</option>
              <option value="bloxstrap">Bloxstrap</option>
              <option value="fishstrap">Fishstrap</option>
              <option value="protocol">{t("system_protocol_name")}</option>
            </select>
          </div>
          <div><FieldLabel>{t("ui_startup_delay_seconds")}</FieldLabel><input type="number" min={0} max={300} value={value.delay} onChange={e => set("delay", e.target.value)} placeholder={t("ui_unchanged")} style={input} /></div>
          <div style={{ gridColumn: "1 / -1" }}>
            <FieldLabel>{t("ui_favorite_games_place_ids")}</FieldLabel>
            <input value={value.favGames} onChange={e => set("favGames", e.target.value.replace(/[^\d,\s]/g, ""))} placeholder={t("ui_unchanged")} style={input} />
            <div style={{ display: "flex", gap: 4, marginTop: 6, padding: 3, borderRadius: 9, background: "var(--g02)", border: "1px solid var(--g05)", width: 240 }}>
              <button style={seg(value.favMode === "add")} onClick={() => set("favMode", "add")}>{t("ui_add_to_existing")}</button>
              <button style={seg(value.favMode === "replace")} onClick={() => set("favMode", "replace")}>{t("ui_replace")}</button>
            </div>
          </div>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div>
            <FieldLabel>{t("ui_add_tags")}</FieldLabel>
            <input value={value.addTags} onChange={e => set("addTags", e.target.value)} placeholder={t("ui_farming_alt_comma_separated")} style={input} />
          </div>
          <div>
            <FieldLabel>{t("ui_remove_tags")}</FieldLabel>
            <input value={value.removeTags} onChange={e => set("removeTags", e.target.value)} placeholder={t("ui_farming_alt_comma_separated")} style={input} />
          </div>
          <div>
            <FieldLabel>{t("notes")}</FieldLabel>
            <textarea
              value={value.notes}
              onChange={e => set("notes", e.target.value)}
              placeholder={t("ui_unchanged")}
              rows={3}
              style={{ ...input, height: "auto", padding: "8px 11px", resize: "vertical", fontFamily: "inherit" }}
            />
            <div style={{ display: "flex", gap: 4, marginTop: 6, padding: 3, borderRadius: 9, background: "var(--g02)", border: "1px solid var(--g05)", width: 240 }}>
              <button style={seg(value.notesMode === "replace")} onClick={() => set("notesMode", "replace")}>{t("ui_replace")}</button>
              <button style={seg(value.notesMode === "append")} onClick={() => set("notesMode", "append")}>{t("ui_add_to_end")}</button>
            </div>
          </div>
        </div>
      )}

      <ModalActions>
        <ModalBtn label={t("cancel")} onClick={onClose} />
        <ModalBtn label={saving ? t("saving") : t("ui_apply_to").replace("{1}", String(selectedCount))} onClick={() => onApply(value)} primary disabled={saving || !hasChanges} />
      </ModalActions>
    </AccountModal>
  );
};
