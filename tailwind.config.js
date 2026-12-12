/** @type {import('tailwindcss').Config} */
export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        bg: {
          base: "#E6EBEC",
          panel: "#FFFFFF",
          elevated: "#F3F6F6",
          hover: "#E9EFF0",
        },
        border: {
          subtle: "#D6DFE1",
          strong: "#BCCACD",
        },
        text: {
          primary: "#13262A",
          secondary: "#4A6267",
          muted: "#6E8489",
        },
        accent: {
          DEFAULT: "#1C7C87",
          soft: "#D7EDEF",
        },
        traffic: {
          free: "#22c55e",
          moderate: "#eab308",
          slow: "#f97316",
          heavy: "#ef4444",
          none: "#6E8489",
        },
      },
      fontFamily: {
        sans: ["Open Sans", "system-ui", "-apple-system", "Segoe UI", "sans-serif"],
        serif: ["Open Sans", "system-ui", "sans-serif"],
        mono: ["IBM Plex Mono", "ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
      },
    },
  },
  plugins: [],
};
