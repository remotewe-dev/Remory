/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          '-apple-system',
          'BlinkMacSystemFont',
          '"SF Pro Text"',
          '"SF Pro Display"',
          '"PingFang SC"',
          '"Hiragino Sans GB"',
          '"Helvetica Neue"',
          '"Segoe UI"',
          '"Microsoft YaHei"',
          'sans-serif',
        ],
        display: [
          '-apple-system',
          'BlinkMacSystemFont',
          '"SF Pro Display"',
          '"PingFang SC"',
          '"Helvetica Neue"',
          'sans-serif',
        ],
        serif: [
          '"New York"',
          '"Iowan Old Style"',
          '"Apple Garamond"',
          'Georgia',
          '"Songti SC"',
          '"STSong"',
          'serif',
        ],
        mono: [
          '"SF Mono"',
          'ui-monospace',
          'SFMono-Regular',
          'Menlo',
          'Monaco',
          'Consolas',
          'monospace',
        ],
      },
      colors: {
        paper: {
          50: '#F5F5F7',
          100: '#F2F2F7',
          200: '#E5E5EA',
        },
        apple: {
          bg: '#F5F5F7',
          surface: '#FFFFFF',
          fill: '#F2F2F7',
          ink: '#1D1D1F',
          secondary: '#6E6E73',
          tertiary: '#86868B',
          blue: '#0071E3',
          'blue-hover': '#0077ED',
          'dark-bg': '#000000',
          'dark-surface': '#1C1C1E',
          'dark-fill': '#2C2C2E',
          'dark-blue': '#0A84FF',
        },
        brand: {
          50: '#EBF5FF',
          100: '#D6EBFF',
          200: '#ADD6FF',
          400: '#409CFF',
          500: '#0A84FF',
          600: '#0071E3',
          700: '#005BB5',
        },
      },
      boxShadow: {
        card: '0 1px 3px rgba(0, 0, 0, 0.04), 0 4px 16px rgba(0, 0, 0, 0.025)',
        'card-dark': '0 1px 2px rgba(0, 0, 0, 0.45)',
        segment: '0 1px 3px rgba(0, 0, 0, 0.10), 0 0.5px 1px rgba(0, 0, 0, 0.06)',
      },
      keyframes: {
        fadeUp: {
          '0%': { opacity: '0', transform: 'translateY(6px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        pulseSoft: {
          '0%, 100%': { opacity: '1' },
          '50%': { opacity: '0.45' },
        },
      },
      animation: {
        'fade-up': 'fadeUp 0.22s cubic-bezier(0.25, 0.1, 0.25, 1)',
        'pulse-soft': 'pulseSoft 1.8s ease-in-out infinite',
      },
    },
  },
  plugins: [],
};
