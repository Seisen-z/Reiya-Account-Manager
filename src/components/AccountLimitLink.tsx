import { useLanguage } from "../context/LanguageContext";
import { Link } from "react-router-dom";

/** The error means the user's plan has no room for more accounts (Free or Pro). */
export function isFreeAccountLimit(error: string | null | undefined) {
  return /(Free|Pro) plan account limit reached\./.test(error ?? "");
}

export function AccountLimitLink() {
  const { t } = useLanguage();
  return (
    <Link to="/premium" className="btn btn-ghost" style={{ display: "inline-flex", margin: "6px 0" }}>
      {t("ui_see_plans")}
    </Link>
  );
}
