// tailwind.config.js
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: { DEFAULT: '#0b0f17', card: '#131a26', hover: '#1c2536' },
        accent: { DEFAULT: '#22d3ee', dim: '#0e7490' },
        good: '#22c55e',
        warn: '#eab308',
        bad: '#ef4444',
      },
      fontFamily: {
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
    },
  },
  plugins: [],
};