import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}', './lib/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: {
          50: '#f6f8fb',
          100: '#eaeff6',
          200: '#d5deea',
          300: '#b3c4d9',
          400: '#8aa3c2',
          500: '#6685a8',
          600: '#4e6a8c',
          700: '#3f5571',
          800: '#36485f',
          900: '#303e50',
          950: '#1c2633',
        },
        brand: {
          50: '#effcf9',
          100: '#c8f7ee',
          200: '#92eddd',
          300: '#54ddc9',
          400: '#26c4b3',
          500: '#0ea89a',
          600: '#07877e',
          700: '#0a6c66',
          800: '#0c5652',
          900: '#0d4745',
        },
        amber: {
          450: '#f0a900',
        },
      },
      fontFamily: {
        sans: ['var(--font-inter)', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      boxShadow: {
        card: '0 1px 2px rgba(16, 24, 40, 0.05), 0 1px 3px rgba(16, 24, 40, 0.08)',
        float: '0 12px 35px -12px rgba(16, 24, 40, 0.25)',
      },
      keyframes: {
        'fade-in': {
          from: { opacity: '0', transform: 'translateY(4px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
      },
      animation: {
        'fade-in': 'fade-in 180ms ease-out',
      },
    },
  },
  plugins: [],
};

export default config;
