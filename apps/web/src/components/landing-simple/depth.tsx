import { useEffect, useRef } from "react";
import { Sparkle } from "lucide-react";

// Only measure static layout boxes. The card and phone use a shared projection
// and exchange faces while the device is turned away from the reader.
const clamp = (x: number) => Math.max(0, Math.min(1, x));
function smooth(x: number) {
  const t = clamp(x);
  return t * t * (3 - 2 * t);
}

export function useDepth() {
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    const page = root.current!;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const mouse = window.matchMedia("(hover:hover) and (pointer:fine)");
    const start = page.querySelector<HTMLElement>(".rs-slot")!;
    const device = page.querySelector<HTMLElement>(".rs-device")!;
    const dock = page.querySelector<HTMLElement>(".rs-dock");
    const phone = page.querySelector<HTMLElement>(".rs-receiver");
    const stage = page.querySelector<HTMLElement>(".rs-stage");
    const hero = page.querySelector<HTMLElement>(".rs-hero")!;
    const fan = page.querySelector<HTMLElement>(".rs-fan")!;
    const later = Array.from(
      page.querySelectorAll<HTMLElement>(
        "#before-after, #features, .rs-reference, #styles, #pricing",
      ),
    );
    let raf = 0;
    let px = 0,
      py = 0;
    let prev = -1;
    let previousFolded = false;

    function frame() {
      raf = 0;
      if (motion.matches) return;
      const vh = window.innerHeight;
      const a = start.getBoundingClientRect();
      const b = dock?.getBoundingClientRect();
      const y = a.top + a.height / 2;
      const from = Math.max(0, y + window.scrollY - vh * 0.65);
      const end = b
        ? window.scrollY + b.top + b.height / 2 - Math.max(vh * 0.56, b.height / 2 + 50)
        : 0;
      const progress = b ? clamp((window.scrollY - from) / Math.max(1, end - from)) : 0;
      const scenes = later.map((node) => node.getBoundingClientRect());
      if (y + a.height > 0) {
        hero.style.setProperty("--mx", String(px));
        hero.style.setProperty("--my", String(py));
        hero.style.setProperty("--drift", String(clamp(window.scrollY / (vh * 0.65))));
      }
      if (b && dock && phone && (prev !== 1 || progress !== 1)) {
        const compact = window.innerWidth <= 880;
        const gather = smooth(progress / 0.55);
        const travel = smooth((progress - 0.12) / 0.88);
        const turn = smooth((progress - 0.19) / 0.81);
        const x = (b.left + b.width / 2 - a.left - a.width / 2) * smooth((progress - 0.24) / 0.69);
        const dy = (b.top + b.height / 2 - y) * travel;
        const angle = -9 - 351 * turn + px * 5 * (1 - gather);
        const pitch = (4 - 4 * py) * (1 - gather) + Math.sin(turn * Math.PI) * (compact ? 6 : 12);
        const bank = Math.sin(turn * Math.PI * 2) * (compact ? 4 : 9);
        const width = a.width + (b.width - a.width) * travel;
        const pose = `perspective(1150px) rotateZ(${bank}deg) rotateY(${angle}deg) rotateX(${pitch}deg)`;
        const place = (tx: number, ty: number, scale: number) =>
          `translate3d(${tx}px,${ty}px,0) ${pose} scale(${scale})`;
        const handoff = angle <= -270;
        device.style.visibility = handoff ? "hidden" : "visible";
        phone.style.visibility = handoff ? "visible" : "hidden";
        if (!handoff) device.style.transform = place(x, dy, width / a.width);
        // The mobile dock is already scaled by CSS. Convert viewport pixels back to local units.
        const ratio = b.width / dock.offsetWidth;
        phone.style.transform =
          handoff && progress < 1
            ? place(
                (x + a.left + a.width / 2 - b.left - b.width / 2) / ratio,
                (dy + y - b.top - b.height / 2) / ratio,
                width / b.width,
              )
            : "";
        if (stage) {
          stage.style.opacity = String(smooth((progress - 0.2) / 0.48));
          if (stage.inert === handoff) stage.inert = !handoff;
        }
        fan.style.setProperty("--fold", String(gather));
        fan.style.setProperty("--retreat", String(smooth((progress - 0.22) / 0.32)));
        const folded = progress > 0.53;
        if (folded !== previousFolded) {
          fan.querySelectorAll<HTMLElement>(".rs-tile").forEach((tile) => {
            tile.inert = folded;
          });
          previousFolded = folded;
        }
        fan.style.setProperty("--shine", String(turn));
        dock.style.setProperty("--arrive", String(smooth((progress - 0.68) / 0.32)));
        prev = progress;
      }
      later.forEach((node, i) => {
        const rect = scenes[i]!;
        const phase = smooth((vh - rect.top) / Math.min(vh * 0.58, rect.height * 0.8));
        if (rect.bottom > 0 && node.style.getPropertyValue("--seen") !== String(phase))
          node.style.setProperty("--seen", String(phase));
      });
    }
    function request() {
      if (!raf) raf = requestAnimationFrame(frame);
    }
    function reset() {
      for (const el of [hero, fan, device, dock, phone, stage, ...later])
        el?.removeAttribute("style");
      prev = -1;
      previousFolded = false;
      if (stage) stage.inert = false;
      fan.querySelectorAll<HTMLElement>(".rs-tile").forEach((tile) => {
        tile.inert = false;
      });
      px = py = 0;
      if (!motion.matches) frame();
    }
    function move(e: PointerEvent) {
      if (!mouse.matches || motion.matches || e.pointerType !== "mouse") return;
      px = (2 * e.clientX) / window.innerWidth - 1;
      py = (2 * e.clientY) / window.innerHeight - 1;
      request();
    }
    function leave() {
      px = py = 0;
      request();
    }
    const observer = new ResizeObserver(request);
    observer.observe(page);
    observer.observe(start);
    if (dock) observer.observe(dock);
    window.addEventListener("scroll", request, { passive: true });
    window.addEventListener("resize", request);
    hero.addEventListener("pointermove", move);
    hero.addEventListener("pointerleave", leave);
    motion.addEventListener("change", reset);
    reset();
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      window.removeEventListener("scroll", request);
      window.removeEventListener("resize", request);
      hero.removeEventListener("pointermove", move);
      hero.removeEventListener("pointerleave", leave);
      motion.removeEventListener("change", reset);
    };
  }, []);
  return root;
}

export function Hardware() {
  return (
    <>
      {Array.from({ length: 9 }, (_, i) => (
        <span key={i} className="rs-metal" style={{ transform: "translateZ(" + -i * 2 + "px)" }} />
      ))}
      <span className="rs-back">
        <span className="rs-cameras">
          <i />
          <i />
          <i />
          <b />
        </span>
        <span className="rs-engraving">
          <Sparkle fill="currentColor" />
        </span>
      </span>
      <span className="rs-rocker" />
      <span className="rs-rocker rs-power" />
    </>
  );
}

export function Accents() {
  return (
    <div className="rs-charms" aria-hidden>
      <div className="rs-charm rs-play">
        <svg viewBox="0 0 140 130" fill="none">
          <defs>
            <linearGradient id="goldSide" x2="0.4" y2="1">
              <stop stopColor="#ffdc70" />
              <stop offset=".54" stopColor="#ff9709" />
              <stop offset=".85" stopColor="#bf5701" />
              <stop offset="1" stopColor="#ff9d08" />
            </linearGradient>
            <linearGradient id="goldFace" x2=".4" y2="1">
              <stop stopColor="#fff18a" />
              <stop offset=".36" stopColor="#ffc635" />
              <stop offset="1" stopColor="#ff8a02" />
            </linearGradient>
          </defs>
          <path
            fill="url(#goldSide)"
            d="M18 32Q19 8 43 10L93 10Q128 9 128 39L128 89Q128 118 100 119L41 119Q13 119 14 91Z"
          />
          <rect
            x="20"
            y="6"
            width="109"
            height="104"
            rx="28"
            fill="url(#goldFace)"
            stroke="#ffcf50"
            strokeWidth="2"
          />
          <path d="M26 39Q25 11 53 11H96" stroke="#fff8c4" strokeWidth="5" strokeLinecap="round" />
          <path fill="#ca6704" d="M56 42Q56 28 67 34L95 51Q107 59 96 66L67 83Q56 89 56 75Z" />
          <path fill="#fffdf0" d="M55 41Q55 30 65 36L92 52Q102 58 91 64L65 79Q55 84 55 74Z" />
        </svg>
        <Sparkle fill="currentColor" />
      </div>
      <div className="rs-charm rs-music">
        <svg viewBox="0 0 136 138" fill="none">
          <defs>
            <linearGradient id="noteFace" x2=".5" y2="1">
              <stop stopColor="#767574" />
              <stop offset=".35" stopColor="#302e2c" />
              <stop offset=".8" stopColor="#131211" />
              <stop offset="1" stopColor="#484541" />
            </linearGradient>
            <path
              id="noteShape"
              d="M39 37Q39 25 50 22L112 6Q125 3 125 17V83C125 112 79 117 79 94C79 81 93 73 108 74V39L56 52V103C56 132 8 138 8 115C8 101 24 94 39 95Z"
            />
          </defs>
          <use href="#noteShape" fill="#994902" transform="translate(-4 7)" />
          <use href="#noteShape" fill="#ffba21" transform="translate(-2 5)" />
          <use href="#noteShape" fill="url(#noteFace)" stroke="#292621" strokeWidth="2" />
          <path
            d="M44 50V36Q44 29 53 27L112 11M15 114Q18 104 32 102M86 92Q91 82 103 81"
            stroke="white"
            strokeOpacity=".55"
            strokeLinecap="round"
            strokeWidth="3"
          />
        </svg>
        <Sparkle fill="currentColor" />
      </div>
    </div>
  );
}
