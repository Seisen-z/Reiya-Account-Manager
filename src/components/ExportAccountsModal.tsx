import { useLanguage } from "../context/LanguageContext";
import { FC } from "react";
import { AccountModal, ModalBtn, ModalActions, FieldLabel, ErrorMsg } from "../pages/Accounts";

export const ExportAccountsModal: FC<{
  open: boolean;
  exportPwd: string;
  setExportPwd: (v: string) => void;
  exportLoading: boolean;
  exportErr: string;
  exportOk: string;
  onClose: () => void;
  onExport: () => void;
}> = ({ open, exportPwd, setExportPwd, exportLoading, exportErr, exportOk, onClose, onExport }) => {
  const { t } = useLanguage();
  if (!open) return null;
  return (
    <AccountModal title={t("accp_export")} onClose={onClose}>
      <p style={{ fontSize: 11, color: "var(--t2)", marginBottom: 16, lineHeight: 1.7 }}>
        {t("ui_all_accounts_are_saved_to_a")}
              </p>
      <FieldLabel>{t("ui_backup_password")}</FieldLabel>
      <input
        type="password"
        autoFocus
        autoComplete="off"
        value={exportPwd}
        onChange={e => setExportPwd(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter") onExport(); }}
        placeholder={t("ui_backup_password")}
        disabled={exportLoading}
        style={{
          width: "100%", height: 38, padding: "0 13px", borderRadius: 10, outline: "none",
          background: "var(--g03)", border: "1px solid var(--g07)",
          color: "var(--t1)", fontSize: 12, marginBottom: 12, opacity: exportLoading ? 0.5 : 1,
        }}
      />
      {exportErr && <ErrorMsg msg={exportErr} />}
      {exportOk && (
        <div style={{ fontSize: 11, color: "var(--green)", marginBottom: 10, padding: "8px 12px", background: "rgba(52,211,153,0.08)", borderRadius: 9, border: "1px solid rgba(52,211,153,0.2)" }}>
          {exportOk}
        </div>
      )}
      <ModalActions>
        <ModalBtn label={t("cancel")} onClick={onClose} disabled={exportLoading} />
        <ModalBtn label={exportLoading ? t("saving") : t("accp_export")} onClick={onExport} primary disabled={exportLoading || exportPwd.trim().length < 8} />
      </ModalActions>
    </AccountModal>
  );
};
