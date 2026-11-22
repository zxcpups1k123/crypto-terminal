/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: '#0b0e11',
        panel: '#12161c',
        panel2: '#181d25',
        line: '#232a34',
        muted: '#8b949e',
        long: '#16c784',
        short: '#ea3943',
        wait: '#f0b90b',
        accent: '#3b82f6',
      },
      fontFamily: {
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
    },
  },
  plugins: [],
};
