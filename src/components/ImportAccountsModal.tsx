import { useLanguage } from "../context/LanguageContext";
import { FC } from "react";
import { AccountModal, ModalBtn, ModalActions, FieldLabel, ErrorMsg } from "../pages/Accounts";
import { AccountLimitLink } from "./AccountLimitLink";

export interface BackupImportPreview {
  token: string;
  accounts: { user_id: number; username: string }[];
  duplicates: number;
  saved_accounts: number;
  free_limit: number;
}

export const ImportAccountsModal: FC<{
  open: boolean;
  importPwd: string;
  setImportPwd: (value: string) => void;
  importLoading: boolean;
  importErr: string;
  importOk: string;
  preview: BackupImportPreview | null;
  selected: ReadonlySet<number>;
  premium: boolean | null;
  onToggleAccount: (id: number) => void;
  onResetPreview: () => void;
  onClose: () => void;
  onImport: () => void;
}> = ({
  open, importPwd, setImportPwd, importLoading, importErr, importOk, preview,
  selected, premium, onToggleAccount, onResetPreview, onClose, onImport,
}) => {
  const { t } = useLanguage();
  if (!open) return null;

  const freeSlots = preview ? Math.max(0, preview.free_limit - preview.saved_accounts) : 0;
  const exceedsFree = !!preview && selected.size > freeSlots;
  const canImport = !preview || (selected.size > 0 && (!exceedsFree || premium !== false));

  return (
    <AccountModal title={preview ? t("ui_review_backup_import") : t("accp_import")} onClose={() => { if (!importLoading) onClose(); }}>
      {preview ? (
        <>
          <p style={{ fontSize: 12, color: "var(--t2)", marginBottom: 12 }}>
            {t("ui_new_already_saved_selected").replace("{1}", String(preview.accounts.length)).replace("{2}", String(preview.duplicates)).replace("{3}", String(selected.size))}
          </p>
          {premium !== true && (
            <p style={{ fontSize: 11, color: "var(--t2)", marginBottom: 8 }}>
              {t("ui_free_plan_of_places_left").replace("{1}", String(freeSlots)).replace("{2}", String(preview.free_limit))}
            </p>
          )}
          {preview.accounts.length > 0 ? (
            <fieldset style={{ display: "grid", gap: 6, maxHeight: 220, overflowY: "auto", marginBottom: 12 }}>
              <legend style={{ fontSize: 11, color: "var(--t2)", marginBottom: 8 }}>{t("ui_choose_accounts_to_import")}</legend>
              {preview.accounts.map(account => (
                <label key={account.user_id} style={{ display: "flex", alignItems: "center", gap: 8, padding: 8, borderRadius: 8, background: "var(--g03)" }}>
                  <input type="checkbox" checked={selected.has(account.user_id)} disabled={importLoading} onChange={() => onToggleAccount(account.user_id)} />
                  <span style={{ overflowWrap: "anywhere" }}>{account.username || "Account " + account.user_id}</span>
                </label>
              ))}
            </fieldset>
          ) : <p style={{ color: "var(--t2)", fontSize: 11, marginBottom: 12 }}>{t("ui_this_backup_has_no_new_accounts")}</p>}
          {exceedsFree && premium !== true && (
            <div role="status" style={{ color: "var(--amber)", fontSize: 11, marginBottom: 8 }}>
              {premium === false ? t("ui_select_fewer_accounts_or_activate_premium") : t("ui_this_selection_requires_premium_verificati")}
              {premium === false && <div><AccountLimitLink /></div>}
            </div>
          )}
        </>
      ) : (
        <>
          <p style={{ fontSize: 11, color: "var(--t2)", marginBottom: 16, lineHeight: 1.7 }}>
            {t("ui_choose_a_reiya_backup_to_preview")}
          </p>
          <FieldLabel>{t("ui_backup_password")}</FieldLabel>
          <input
            type="password"
            autoFocus
            autoComplete="off"
            value={importPwd}
            onChange={event => setImportPwd(event.target.value)}
            onKeyDown={event => { if (event.key === "Enter" && !importLoading) onImport(); }}
            placeholder={t("ui_leave_blank_if_the_backup_has")}
            disabled={importLoading}
            style={{
              width: "100%", height: 38, padding: "0 13px", borderRadius: 10, outline: "none",
              background: "var(--g03)", border: "1px solid var(--g07)",
              color: "var(--t1)", fontSize: 12, marginBottom: 12,
            }}
          />
        </>
      )}
      {importErr && <ErrorMsg msg={importErr} />}
      {importOk && <p role="status" style={{ color: "var(--green)", fontSize: 11, marginBottom: 10 }}>{importOk}</p>}
      <ModalActions>
        <ModalBtn label={t("cancel")} onClick={onClose} disabled={importLoading} />
        {preview && <ModalBtn label={t("ui_choose_another_file")} onClick={onResetPreview} disabled={importLoading} />}
        <ModalBtn
          label={importLoading ? (preview ? t("importing_btn") : t("checking")) : preview ? t("ui_import_selected") : t("ui_choose_file_preview")}
          onClick={onImport} primary disabled={importLoading || !canImport}
        />
      </ModalActions>
    </AccountModal>
  );
};
