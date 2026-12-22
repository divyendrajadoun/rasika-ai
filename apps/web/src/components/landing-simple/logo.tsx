import { brand } from "@/config/brand";
export function Logo() {
  return (
    <a className="rs-logo" href="#top">
      <svg width="41" height="41" viewBox="0 0 48 48" aria-hidden>
        <g fill="var(--sun)">
          {Array.from({ length: 12 }, (_, i) => (
            <rect
              key={i}
              x="18.8"
              width="10.4"
              height="28"
              rx="5.2"
              transform={"rotate(" + 30 * i + " 24 24)"}
            />
          ))}
        </g>
        <path d="M19 17q0-2.2 2-1l12 7q1.8 1 0 2l-12 7q-2 1.2-2-1z" fill="currentColor" />
      </svg>
      {brand.name}
    </a>
  );
}
