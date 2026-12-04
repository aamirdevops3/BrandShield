/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: {
          950: "#060a18",
          900: "#0a1022",
          800: "#101a33",
          700: "#1a2747",
        },
        brand: {
          50: "#edfcfb",
          100: "#d2f7f4",
          200: "#a9ede9",
          300: "#72dedb",
          400: "#3ac7c6",
          500: "#17a9aa",
          600: "#0d888b",
          700: "#0f6c70",
          800: "#11565b",
          900: "#12474b",
        },
        sand: {
          50: "#faf8f5",
          100: "#f4f0e9",
          200: "#e7dfd3",
        },
      },
      fontFamily: {
        sans: [
          "Inter",
          "ui-sans-serif",
          "system-ui",
          "-apple-system",
          "Segoe UI",
          "Roboto",
          "Helvetica Neue",
          "Arial",
          "sans-serif",
        ],
        mono: ["ui-monospace", "SFMono-Regular", "Menlo", "Consolas", "monospace"],
      },
      boxShadow: {
        card: "0 1px 2px rgba(11,20,34,0.06), 0 8px 24px -12px rgba(11,20,34,0.12)",
        lift: "0 18px 50px -24px rgba(11,20,34,0.35)",
      },
      keyframes: {
        "fade-in": {
          "0%": { opacity: "0", transform: "translateY(4px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
      },
      animation: {
        "fade-in": "fade-in 180ms ease-out both",
      },
    },
  },
  plugins: [],
};
