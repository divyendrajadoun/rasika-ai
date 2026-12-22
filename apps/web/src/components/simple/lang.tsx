"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { LANGUAGE_KEY } from "@/config/simple";

/** Simple mode's English/Hindi switch; the choice is shared with the landing page. */
const Lang = createContext<{ hi: boolean; set: (hi: boolean) => void }>({
  hi: false,
  set: () => {},
});

export function LangProvider({ children }: { children: React.ReactNode }) {
  const [hi, setHi] = useState(false);
  useEffect(() => {
    try {
      setHi(localStorage.getItem(LANGUAGE_KEY) === "hi");
    } catch {
      /* private mode: English */
    }
  }, []);
  useEffect(() => {
    document.querySelector("[data-simple]")?.setAttribute("lang", hi ? "hi" : "en");
  }, [hi]);
  const set = (next: boolean) => {
    setHi(next);
    try {
      localStorage.setItem(LANGUAGE_KEY, next ? "hi" : "en");
    } catch {
      /* ignore */
    }
  };
  return <Lang.Provider value={{ hi, set }}>{children}</Lang.Provider>;
}

/** `t("English", "हिंदी")` picks the line for the chosen language. */
export function useT() {
  const { hi } = useContext(Lang);
  return (english: string, hindi: string) => (hi ? hindi : english);
}

export function T({ en, hi }: { en: string; hi: string }) {
  return <>{useT()(en, hi)}</>;
}

export function LangToggle() {
  const { hi, set } = useContext(Lang);
  return (
    <div className="sm-lang" role="group" aria-label="Language">
      <button type="button" aria-pressed={!hi} onClick={() => set(false)}>
        EN
      </button>
      <span aria-hidden>|</span>
      <button type="button" aria-pressed={hi} onClick={() => set(true)} lang="hi">
        हिं
      </button>
    </div>
  );
}
