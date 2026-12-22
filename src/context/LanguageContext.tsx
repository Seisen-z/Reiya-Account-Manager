import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from "react";
import en from "../i18n/en";

type LanguageContextType = {
  language: string;
  t: (key: string) => string;
  setLanguage: (lang: string) => void;
};

const LanguageContext = createContext<LanguageContextType | undefined>(undefined);

type Strings = Record<string, string>;

/** The languages Reiya is translated into. Everything but English is loaded when it is chosen. */
export const LANGUAGES: { value: string; label: string; load?: () => Promise<{ default: Strings }> }[] = [
  { value: "en", label: "English" },
  { value: "es", label: "Español", load: () => import("../i18n/es") },
  { value: "pt", label: "Português", load: () => import("../i18n/pt") },
  { value: "fr", label: "Français", load: () => import("../i18n/fr") },
  { value: "de", label: "Deutsch", load: () => import("../i18n/de") },
  { value: "it", label: "Italiano", load: () => import("../i18n/it") },
  { value: "nl", label: "Nederlands", load: () => import("../i18n/nl") },
  { value: "pl", label: "Polski", load: () => import("../i18n/pl") },
  { value: "ru", label: "Русский", load: () => import("../i18n/ru") },
  { value: "tr", label: "Türkçe", load: () => import("../i18n/tr") },
  { value: "ar", label: "العربية", load: () => import("../i18n/ar") },
  { value: "ja", label: "日本語", load: () => import("../i18n/ja") },
  { value: "ko", label: "한국어", load: () => import("../i18n/ko") },
  { value: "zh-cn", label: "中文 (简体)", load: () => import("../i18n/zh-cn") },
  { value: "zh-tw", label: "中文 (繁體)", load: () => import("../i18n/zh-tw") },
  { value: "id", label: "Bahasa Indonesia", load: () => import("../i18n/id") },
  { value: "ms", label: "Bahasa Melayu", load: () => import("../i18n/ms") },
  { value: "th", label: "ภาษาไทย", load: () => import("../i18n/th") },
  { value: "vi", label: "Tiếng Việt", load: () => import("../i18n/vi") },
  { value: "tl", label: "Filipino", load: () => import("../i18n/tl") },
];

const loaded: Record<string, Strings> = { en };
const known = (lang: string | null) => (LANGUAGES.some(l => l.value === lang) ? lang! : "en");
const savedLanguage = () => known(localStorage.getItem("reiya_language"));

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [language, setLang] = useState(savedLanguage);
  // The language on screen: stays on the previous one until the new strings have arrived.
  const [shown, setShown] = useState<string | null>(() => (loaded[language] ? language : null));

  useEffect(() => {
    if (loaded[language]) { setShown(language); return; }
    let current = true;
    LANGUAGES.find(l => l.value === language)!.load!()
      .then(m => { loaded[language] = m.default; if (current) setShown(language); })
      .catch(() => { if (current) setShown("en"); });
    return () => { current = false; };
  }, [language]);

  // Tells the browser which fonts and line breaks to use, and which way the text runs.
  useEffect(() => {
    document.documentElement.lang = shown ?? "en";
    document.documentElement.dir = shown === "ar" ? "rtl" : "ltr";
  }, [shown]);

  const setLanguage = useCallback((lang: string) => {
    const next = known(lang);
    setLang(next);
    localStorage.setItem("reiya_language", next);
  }, []);

  // Changed in another Reiya window
  useEffect(() => {
    const onStorage = () => setLang(savedLanguage());
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const value = useMemo(() => {
    const strings = loaded[shown ?? "en"];
    return { language, setLanguage, t: (key: string) => strings[key] || en[key] || key };
  }, [language, shown, setLanguage]);

  if (shown === null) return null; // first start only, for the moment it takes to read one local file
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
};

export const useLanguage = () => {
  const context = useContext(LanguageContext);
  if (!context) {
    throw new Error("useLanguage must be used within a LanguageProvider");
  }
  return context;
};
