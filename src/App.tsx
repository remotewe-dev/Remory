import { useEffect } from 'react';
import {
  BookMarked,
  BookOpen,
  Headphones,
  Keyboard,
  LayoutDashboard,
  Moon,
  Settings,
  Sparkles,
  Sun,
} from 'lucide-react';
import { ensureBuiltinWordbookCatalog } from './db/seed';
import { AutoPlayPage } from './pages/AutoPlayPage';
import { ContextStudioPage } from './pages/ContextStudioPage';
import { DashboardPage } from './pages/DashboardPage';
import { SettingsPage } from './pages/SettingsPage';
import { SpellingPage } from './pages/SpellingPage';
import { StudyPage } from './pages/StudyPage';
import { WordbooksPage } from './pages/WordbooksPage';
import {
  readPageFromHash,
  useAppStore,
  useSettingsStore,
} from './store/useSettingsStore';
import type { AppPage } from './types';
import { getLocalDateKey } from './utils/date';

const NAV_ITEMS: Array<{
  id: AppPage;
  label: string;
  shortLabel: string;
  icon: typeof LayoutDashboard;
}> = [
  { id: 'dashboard', label: '今日总览', shortLabel: '总览', icon: LayoutDashboard },
  { id: 'study', label: '每日背词', shortLabel: '背词', icon: BookOpen },
  { id: 'spelling', label: '拼写特训', shortLabel: '拼写', icon: Keyboard },
  { id: 'context', label: 'AI 语境工坊', shortLabel: '语境', icon: Sparkles },
  { id: 'autoplay', label: '磨耳朵听背', shortLabel: '磨耳', icon: Headphones },
  { id: 'wordbooks', label: '词库与薄弱词', shortLabel: '词库', icon: BookMarked },
  { id: 'settings', label: '设置与模型', shortLabel: '设置', icon: Settings },
];

export function App() {
  const { settings, updateSettings } = useSettingsStore();
  const { page, navigate, toast, clearToast } = useAppStore();

  // Initialize built-in wordbook catalog in IndexedDB
  useEffect(() => {
    void ensureBuiltinWordbookCatalog();
  }, []);

  // Sync URL hash back/forward navigation
  useEffect(() => {
    const onHashChange = () => {
      const next = readPageFromHash();
      useAppStore.setState({ page: next });
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  // Sync light/dark theme class on <html>
  useEffect(() => {
    const root = document.documentElement;
    const media = window.matchMedia('(prefers-color-scheme: dark)');

    const applyTheme = () => {
      const isDark =
        settings.theme === 'dark' || (settings.theme === 'system' && media.matches);
      root.classList.toggle('dark', isDark);
    };

    applyTheme();
    media.addEventListener('change', applyTheme);
    return () => media.removeEventListener('change', applyTheme);
  }, [settings.theme]);

  // Lightweight browser notification check while tab is open
  useEffect(() => {
    if (!settings.browserNotifications || !('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;

    const timer = setInterval(() => {
      const now = new Date();
      const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(
        now.getMinutes()
      ).padStart(2, '0')}`;
      const notifiedKey = `lexiflow-notified-${getLocalDateKey(now)}`;
      if (hhmm === settings.reminderTime && !localStorage.getItem(notifiedKey)) {
        localStorage.setItem(notifiedKey, '1');
        new Notification('LexiFlow 语流记词', {
          body: '该完成今天的 FSRS 复习与 AI 语境短文巩固啦！',
          icon: '/icons/icon.svg',
        });
      }
    }, 30000);

    return () => clearInterval(timer);
  }, [settings.browserNotifications, settings.reminderTime]);

  const toggleQuickTheme = () => {
    const isDarkNow = document.documentElement.classList.contains('dark');
    updateSettings({ theme: isDarkNow ? 'light' : 'dark' });
  };

  const renderPage = () => {
    switch (page) {
      case 'study':
        return <StudyPage />;
      case 'spelling':
        return <SpellingPage />;
      case 'context':
        return <ContextStudioPage />;
      case 'autoplay':
        return <AutoPlayPage />;
      case 'wordbooks':
        return <WordbooksPage />;
      case 'settings':
        return <SettingsPage />;
      case 'dashboard':
      default:
        return <DashboardPage />;
    }
  };

  return (
    <div className="min-h-screen bg-paper-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-slate-200/80 bg-white/90 px-3 py-5 backdrop-blur-md dark:border-slate-800/90 dark:bg-slate-900/90 lg:flex">
        <button
          type="button"
          onClick={() => navigate('dashboard')}
          className="flex items-center gap-2.5 px-3 text-left"
        >
          <img src="/icons/icon.svg" alt="LexiFlow" className="h-9 w-9 rounded-xl shadow-sm" />
          <div>
            <div className="text-base font-extrabold tracking-tight">LexiFlow</div>
            <div className="text-[11px] text-slate-400">语流记词 · FSRS + AI</div>
          </div>
        </button>

        <nav className="mt-7 flex-1 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = page === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigate(item.id)}
                className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition ${
                  active
                    ? 'bg-brand-50 text-brand-700 dark:bg-brand-950/70 dark:text-brand-300'
                    : 'text-slate-600 hover:bg-slate-100/80 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/70 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-100 pt-3 dark:border-slate-800">
          <button
            type="button"
            onClick={toggleQuickTheme}
            className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-medium text-slate-600 transition hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <span>切换日/夜护眼主题</span>
            <span className="dark:hidden">
              <Moon className="h-4 w-4" />
            </span>
            <span className="hidden dark:inline">
              <Sun className="h-4 w-4 text-amber-400" />
            </span>
          </button>
        </div>
      </aside>

      {/* Mobile Compact Top Header */}
      <header className="sticky top-0 z-20 flex items-center justify-between border-b border-slate-200/80 bg-white/85 px-4 py-3 backdrop-blur-md dark:border-slate-800/90 dark:bg-slate-900/85 lg:hidden">
        <button
          type="button"
          onClick={() => navigate('dashboard')}
          className="flex items-center gap-2"
        >
          <img src="/icons/icon.svg" alt="LexiFlow" className="h-7 w-7 rounded-lg" />
          <span className="text-sm font-extrabold tracking-tight">LexiFlow 语流记词</span>
        </button>
        <button
          type="button"
          onClick={toggleQuickTheme}
          className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
          title="切换主题"
        >
          <Moon className="h-4 w-4 dark:hidden" />
          <Sun className="hidden h-4 w-4 text-amber-400 dark:block" />
        </button>
      </header>

      {/* Main Content Area */}
      <main className="px-4 pb-24 pt-5 sm:px-6 lg:ml-60 lg:pb-10 lg:pt-7">
        {renderPage()}
      </main>

      {/* Mobile Bottom Navigation Bar */}
      <nav className="safe-pb fixed inset-x-0 bottom-0 z-30 grid grid-cols-7 border-t border-slate-200/80 bg-white/95 pt-1.5 backdrop-blur-md dark:border-slate-800 dark:bg-slate-900/95 lg:hidden">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = page === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => navigate(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 py-1 text-[10px] font-semibold transition ${
                active
                  ? 'text-brand-600 dark:text-brand-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Icon className="h-5 w-5" />
              <span>{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>

      {/* Floating Toast */}
      {toast && (
        <div className="fixed bottom-20 left-1/2 z-50 w-[90%] max-w-md -translate-x-1/2 animate-fade-up lg:bottom-6">
          <div
            onClick={clearToast}
            className={`cursor-pointer rounded-xl px-4 py-3 text-center text-xs font-semibold shadow-lg ${
              toast.tone === 'error'
                ? 'bg-rose-600 text-white'
                : toast.tone === 'success'
                  ? 'bg-emerald-600 text-white'
                  : 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
            }`}
          >
            {toast.message}
          </div>
        </div>
      )}
    </div>
  );
}
export default App;
