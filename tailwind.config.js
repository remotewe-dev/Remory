/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          '"Inter"',
          '"Plus Jakarta Sans"',
          '"PingFang SC"',
          '"Hiragino Sans GB"',
          '"Microsoft YaHei"',
          'system-ui',
          '-apple-system',
          'sans-serif',
        ],
        serif: ['"Newsreader"', '"Georgia"', '"Songti SC"', 'serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      colors: {
        paper: {
          50: '#FAFAF8',
          100: '#F4F3EF',
          200: '#E7E5DF',
        },
        ink: {
          900: '#18181B',
          800: '#27272A',
          700: '#3F3F46',
          500: '#71717A',
          400: '#A1A1AA',
        },
        brand: {
          50: '#F4F4F5',
          100: '#E4E4E7',
          200: '#D4D4D8',
          400: '#71717A',
          500: '#3F3F46',
          600: '#18181B',
          700: '#09090B',
        },
      },
      boxShadow: {
        card: '0 1px 2px rgba(0, 0, 0, 0.03)',
        'card-dark': '0 1px 2px rgba(0, 0, 0, 0.35)',
      },
      keyframes: {
        fadeUp: {
          '0%': { opacity: '0', transform: 'translateY(6px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        pulseSoft: {
          '0%, 100%': { opacity: '1' },
          '50%': { opacity: '0.5' },
        },
      },
      animation: {
        'fade-up': 'fadeUp 0.2s ease-out',
        'pulse-soft': 'pulseSoft 1.8s ease-in-out infinite',
      },
    },
  },
  plugins: [],
};
