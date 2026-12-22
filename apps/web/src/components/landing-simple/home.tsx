"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight, ArrowUpRight, Menu, Play, X } from "lucide-react";
import { Accents, useDepth } from "./depth";
import { Logo } from "./logo";
import { CoverLab, Fan } from "./covers";
import { Hindi, useCopy } from "./language";
import { How, Compare, Features, Reference, Examples } from "./tour";
import { Plans, Questions, Footer } from "./pricing";

type Preview = { cover: number } | { video: string; style?: string };
const languageKey = "rasika-landing-language";

export function Home({ showHow }: { showHow: boolean }) {
  const root = useDepth();
  const [hi, setHi] = useState(false);
  const [preview, open] = useState<Preview | null>(null);
  useEffect(() => {
    try {
      setHi(localStorage.getItem(languageKey) === "hi");
    } catch {
      /* Storage may be disabled. */
    }
  }, []);
  function switchLanguage(next: boolean) {
    setHi(next);
    try {
      localStorage.setItem(languageKey, next ? "hi" : "en");
    } catch {
      /* Retain this session's choice. */
    }
  }
  return (
    <Hindi.Provider value={hi}>
      <div className="rs" lang={hi ? "hi" : "en"} id="top">
        <Nav hi={hi} change={switchLanguage} showHow={showHow} />
        <main id="main" ref={root}>
          <Hero open={open} />
          {showHow && <How />}
          <Compare />
          <Features />
          <Reference />
          <Examples onOpen={open} />
          <Plans />
          <Questions />
        </main>
        <Footer />
        {preview && <PreviewDialog preview={preview} close={() => open(null)} />}
      </div>
    </Hindi.Provider>
  );
}

function Nav({
  hi,
  change,
  showHow,
}: {
  hi: boolean;
  change: (hi: boolean) => void;
  showHow: boolean;
}) {
  const [menu, setMenu] = useState(false);
  const t = useCopy();
  return (
    <header
      className="rs-nav rs-width"
      onKeyDown={(e) => {
        if (e.key === "Escape") setMenu(false);
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setMenu(false);
      }}
    >
      <Logo />
      <div className="rs-actions">
        <div className="rs-lang">
          <button lang="en" aria-label="English" aria-pressed={!hi} onClick={() => change(false)}>
            EN
          </button>
          <span aria-hidden />
          <button lang="hi" aria-label="हिन्दी" aria-pressed={hi} onClick={() => change(true)}>
            हिं
          </button>
        </div>
        <a href="/dashboard" className="rs-btn rs-black">
          {t("Log in", "लॉग इन")}
          <ArrowUpRight />
        </a>
        <button
          className="rs-menu"
          aria-controls="rs-links"
          aria-label={t("Menu", "मेन्यू")}
          aria-expanded={menu}
          onClick={() => setMenu(!menu)}
        >
          {menu ? <X /> : <Menu />}
        </button>
      </div>
      <nav
        id="rs-links"
        data-open={menu}
        onClick={() => setMenu(false)}
        aria-label={t("Main", "मुख्य")}
      >
        {showHow && <a href="#how">{t("How it works", "कैसे काम करता है")}</a>}
        <a href="#styles">{t("Examples", "उदाहरण")}</a>
        <a href="#pricing">{t("Pricing", "कीमत")}</a>
        <a href="#faq">{t("FAQ", "सवाल")}</a>
      </nav>
    </header>
  );
}

function Hero({ open }: { open: (p: Preview) => void }) {
  const t = useCopy();
  return (
    <section className="rs-hero">
      <h1>
        {t("You talk.", "आप बोलें।")}{" "}
        <span>
          {t("Rasika edits.", "एडिट रसीका करे।")}
          <svg
            className="rs-underline"
            aria-hidden
            viewBox="0 0 310 29"
            fill="none"
            preserveAspectRatio="none"
          >
            <path
              d="M4 21Q108 -2 305 11Q169 4 61 25"
              stroke="var(--sun)"
              strokeWidth="7"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <svg
            className="rs-rays"
            aria-hidden
            viewBox="0 0 64 71"
            fill="none"
            stroke="var(--sun)"
            strokeWidth="8"
            strokeLinecap="round"
          >
            <path d="M6 29L16 5M24 42L52 20M34 61L59 58" />
          </svg>
        </span>
      </h1>
      <p>
        {t(
          "Upload a phone video. Get a polished reel with clean cuts, captions and music.",
          "फ़ोन के वीडियो से तैयार रील पाएँ। रसीका कट, कैप्शन और संगीत जोड़ती है।",
        )}
      </p>
      <div className="rs-buttons">
        <a className="rs-btn" href="/dashboard/new">
          {t("Make my free reel", "मुफ़्त रील बनाएँ")}
          <ArrowRight />
        </a>
        <button className="rs-btn rs-line" onClick={() => open({ video: "/demo/after.mp4" })}>
          <Play fill="currentColor" />
          {t("Watch demo", "डेमो देखें")}
        </button>
      </div>
      <Accents />
      <Fan onOpen={(cover) => open({ cover })} />
    </section>
  );
}

function PreviewDialog({ preview, close }: { preview: Preview; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const t = useCopy();
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="rs-dialog"
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      aria-label={t("Reel preview", "रील का नमूना")}
    >
      <div className="rs-dialog-body">
        <button className="rs-close" onClick={close} aria-label={t("Close", "बंद करें")}>
          <X />
        </button>
        {"cover" in preview ? (
          <CoverLab start={preview.cover} />
        ) : (
          <>
            <video
              src={preview.video}
              controls
              playsInline
              autoPlay
              muted
              loop
              aria-label={t("Edited reel", "एडिट की गई रील")}
            />
            <a
              className="rs-btn"
              href={preview.style ? "/dashboard/new?style=" + preview.style : "/dashboard/new"}
            >
              {preview.style
                ? t("Use this style", "यह शैली चुनें")
                : t("Make my free reel", "मुफ़्त रील बनाएँ")}
              <ArrowRight />
            </a>
          </>
        )}
      </div>
    </dialog>
  );
}
