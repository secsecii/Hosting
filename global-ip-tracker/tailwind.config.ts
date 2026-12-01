import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/app/**/*.{ts,tsx}",
    "./src/components/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        void: "#06090f",
        deck: "#0b1220",
        deck2: "#0e1729",
        line: "#1b2a44",
        neon: "#ef4444",
        neonSoft: "#f87171",
        cyan: "#22d3ee",
        mint: "#34d399",
        amber: "#fbbf24",
        violet: "#a78bfa",
      },
      fontFamily: {
        mono: ["ui-monospace", "SFMono-Regular", "Menlo", "Consolas", "monospace"],
      },
      boxShadow: {
        neon: "0 0 0 1px rgba(239,68,68,.35), 0 0 24px -6px rgba(239,68,68,.55)",
        deck: "0 18px 50px -24px rgba(0,0,0,.9)",
      },
      keyframes: {
        "pulse-ring": {
          "0%": { transform: "scale(.4)", opacity: "0.9" },
          "80%, 100%": { transform: "scale(2.6)", opacity: "0" },
        },
        scan: {
          "0%": { transform: "translateY(-100%)" },
          "100%": { transform: "translateY(100%)" },
        },
        flicker: {
          "0%, 19%, 21%, 23%, 25%, 54%, 56%, 100%": { opacity: "1" },
          "20%, 22%, 24%, 55%": { opacity: "0.45" },
        },
        "fade-up": {
          "0%": { opacity: "0", transform: "translateY(10px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
        "spin-slow": {
          "0%": { transform: "rotate(0deg)" },
          "100%": { transform: "rotate(360deg)" },
        },
      },
      animation: {
        "pulse-ring": "pulse-ring 2s cubic-bezier(0.2, 0.6, 0.35, 1) infinite",
        scan: "scan 4s linear infinite",
        flicker: "flicker 6s linear infinite",
        "fade-up": "fade-up .45s ease-out both",
        "spin-slow": "spin-slow 9s linear infinite",
      },
    },
  },
  plugins: [],
};

export default config;
