import type { Locale } from "@/lib/product-docs/locale";

export function Worksheet({ locale }: { locale: Locale }) {
  const german = locale === "de";
  return (
    <svg
      aria-hidden="true"
      className="mx-auto w-full max-w-[32rem]"
      viewBox="0 0 520 440"
      fill="none"
    >
      <defs>
        <pattern id="grid" width="22" height="22" patternUnits="userSpaceOnUse">
          <path d="M22 0H0V22" stroke="#bfd3eb" strokeWidth="1.4" />
        </pattern>
        <pattern id="dots" width="16" height="16" patternUnits="userSpaceOnUse">
          <circle cx="8" cy="8" r="1.6" fill="#7892b1" opacity=".45" />
        </pattern>
        <filter id="shadow" x="-40%" y="-40%" width="180%" height="200%">
          <feDropShadow dx="0" dy="12" stdDeviation="11" floodColor="#13283f" floodOpacity=".16" />
          <feDropShadow dx="0" dy="2" stdDeviation="2" floodColor="#13283f" floodOpacity=".08" />
        </filter>
      </defs>
      <rect x="34" y="104" width="460" height="258" rx="60" fill="url(#dots)" />
      <g strokeLinecap="round" strokeLinejoin="round">
        <g transform="rotate(-8 268 215)" filter="url(#shadow)">
          <rect x="117" y="49" width="292" height="347" rx="14" fill="#adc9f5" />
          <rect x="117" y="49" width="292" height="347" rx="14" fill="url(#grid)" />
        </g>
        <g transform="rotate(7 285 208)">
          <rect x="137" y="30" width="296" height="356" rx="13" fill="#fff" filter="url(#shadow)" />
          <g fontFamily="Arial,sans-serif" fill="#13283f">
            <text x="162" y="65" fontSize="10" letterSpacing="2" fontWeight="bold" fill="#5577ac">
              {german ? "MATHE  /  01" : "MATHS  /  01"}
            </text>
            <text x="162" y="97" fontSize={german ? 22 : 26} fontWeight="bold" letterSpacing="-1">
              {german ? "Lineare Funktionen" : "Linear functions"}
            </text>
            <text x="162" y="123" fontSize={german ? 13 : 14}>
              {german ? "Bestimme die Steigung der Geraden." : "Find the slope of the line."}
            </text>
          </g>
          <g transform="translate(162 143)">
            <rect width="242" height="154" rx="4" fill="#f7fbff" />
            <rect width="242" height="154" rx="4" fill="url(#grid)" stroke="#d7e3f1" />
            <path
              d="M6 88H235l-5-3m5 3-5 3M88 149V6l-3 5m3-5 3 5"
              stroke="#294358"
              strokeWidth="1.8"
            />
            <path d="M11 148.5 231 38.5" stroke="#ff6a45" strokeWidth="4" />
            <path d="M88 110h44V88" stroke="#4f7cc4" strokeWidth="2.5" strokeDasharray="4 4" />
            <g fill="#13283f">
              <circle cx="88" cy="110" r="4.5" />
              <circle cx="132" cy="88" r="4.5" />
              <g fontFamily="Georgia,serif" fontStyle="italic" fontSize="16">
                <text x="222" y="106">
                  x
                </text>
                <text x="99" y="16">
                  y
                </text>
                <text x="137" y="107">
                  N
                </text>
                <text x="212" y="32" fill="#ba391f">
                  g
                </text>
              </g>
            </g>
          </g>
          <path d="M163 325h237m-237 25h237" stroke="#d7e3f1" strokeWidth="2" />
          <path
            d="M368 52v26a8 8 0 0 0 16 0V30a12 12 0 0 0-24 0v3"
            stroke="#4f7cc4"
            strokeWidth="4"
          />
        </g>
        <g transform="translate(462 183) rotate(25)" filter="url(#shadow)">
          <rect x="-12" width="24" height="38" rx="7" fill="#ff9881" />
          <path d="M-12 26h24v151l-12 30-12-30Z" fill="#ffcd91" />
          <path d="M-12 26h24v151l-8-4-8 5-8-1Z" fill="#ff6a45" />
          <path d="M4 26h8v151l-8-4Z" fill="#db472b" />
          <path d="M-12 26h8v152l-8-1Z" fill="#ff9248" />
          <path d="M-5 195h10l-5 12Z" fill="#13283f" />
          <path d="M-12 19h24v15h-24Z" fill="#294358" />
          <path d="M-12 23h24" stroke="#90abc1" strokeWidth="2" />
        </g>
        <path d="M80 53l12 16M60 77l19 6m27-49 2 25" stroke="#ff6a45" strokeWidth="5" />
        <path
          d="M465 99q0 17 16 17-16 0-16 17 0-17-16-17 16 0 16-17Z"
          fill="#4f7cc4"
          stroke="#4f7cc4"
          strokeWidth="3"
        />
        <g transform="translate(24 267) rotate(-4 121 62)">
          <rect width="241" height="125" rx="16" fill="#13283f" filter="url(#shadow)" />
          <circle cx="22" cy="21" r="4" fill="#ff6a45" />
          <circle cx="36" cy="21" r="4" fill="#ffbd79" />
          <circle cx="50" cy="21" r="4" fill="#91b5ed" />
          <g fontFamily="monospace" fontSize="16" fill="#f9f4ed">
            <text x="20" y="54">
              <tspan fill="#ff926e">lines</tspan>:
            </text>
            <text x="38" y="79">
              - <tspan fill="#accbff">slope</tspan>: 0.5
            </text>
            <text x="57" y="104">
              <tspan fill="#accbff">intercept</tspan>: -1
            </text>
          </g>
        </g>
      </g>
    </svg>
  );
}
