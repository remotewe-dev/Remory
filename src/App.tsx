import { useEffect } from 'react';
import {
  BookMarked,
  BookOpen,
  Feather,
  Headphones,
  Keyboard,
  LayoutDashboard,
  Moon,
  Settings,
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
  { id: 'dashboard', label: '总览', shortLabel: '总览', icon: LayoutDashboard },
  { id: 'study', label: '背词', shortLabel: '背词', icon: BookOpen },
  { id: 'spelling', label: '拼写', shortLabel: '拼写', icon: Keyboard },
  { id: 'context', label: '语境短文', shortLabel: '语境', icon: Feather },
  { id: 'autoplay', label: '磨耳朵', shortLabel: '磨耳', icon: Headphones },
  { id: 'wordbooks', label: '词库', shortLabel: '词库', icon: BookMarked },
  { id: 'settings', label: '设置', shortLabel: '设置', icon: Settings },
];

export function App() {
  const { settings, updateSettings } = useSettingsStore();
  const { page, navigate, toast, clearToast } = useAppStore();

  useEffect(() => {
    void ensureBuiltinWordbookCatalog();
  }, []);

  useEffect(() => {
    const onHashChange = () => {
      const next = readPageFromHash();
      useAppStore.setState({ page: next });
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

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

  useEffect(() => {
    if (!settings.browserNotifications || !('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;

    const timer = globalThis.setInterval(() => {
      const now = new Date();
      const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(
        now.getMinutes()
      ).padStart(2, '0')}`;
      const notifiedKey = `lexiflow-notified-${getLocalDateKey(now)}`;
      if (hhmm === settings.reminderTime && !localStorage.getItem(notifiedKey)) {
        localStorage.setItem(notifiedKey, '1');
        new Notification('Remory 遥记', {
          body: '该完成今天的记忆复习与语境短文练习了。',
          icon: '/icons/icon.svg',
        });
      }
    }, 30000);

    return () => globalThis.clearInterval(timer);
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
    <div className="min-h-screen bg-paper-50 text-neutral-900 dark:bg-[#0C0C0D] dark:text-neutral-100">
      {/* Desktop Minimal Sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-56 flex-col border-r border-neutral-200/75 bg-white/95 px-3 py-5 dark:border-neutral-800/80 dark:bg-[#111113]/95 lg:flex">
        <button
          type="button"
          onClick={() => navigate('dashboard')}
          className="flex items-center gap-2.5 px-2.5 text-left"
        >
          <img src="/icons/icon.svg" alt="Remory" className="h-8 w-8 rounded-lg" />
          <div>
            <div className="text-sm font-bold tracking-tight">Remory</div>
            <div className="text-[11px] text-neutral-400">遥记</div>
          </div>
        </button>

        <nav className="mt-8 flex-1 space-y-0.5">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = page === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigate(item.id)}
                className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] transition ${
                  active
                    ? 'bg-neutral-100 font-semibold text-neutral-950 dark:bg-neutral-800/85 dark:text-white'
                    : 'font-medium text-neutral-500 hover:bg-neutral-100/60 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800/40 dark:hover:text-neutral-100'
                }`}
              >
                <Icon
                  className={`h-4 w-4 ${active ? 'text-neutral-950 dark:text-white' : 'text-neutral-400'}`}
                  strokeWidth={active ? 2 : 1.75}
                />
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-neutral-200/70 pt-3 dark:border-neutral-800/80">
          <button
            type="button"
            onClick={toggleQuickTheme}
            className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-medium text-neutral-500 transition hover:bg-neutral-100/70 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800/50 dark:hover:text-neutral-100"
          >
            <span>日夜外观</span>
            <span className="dark:hidden">
              <Moon className="h-3.5 w-3.5" strokeWidth={1.75} />
            </span>
            <span className="hidden dark:inline">
              <Sun className="h-3.5 w-3.5" strokeWidth={1.75} />
            </span>
          </button>
        </div>
      </aside>

      {/* Mobile Minimal Top Header */}
      <header className="sticky top-0 z-20 flex items-center justify-between border-b border-neutral-200/75 bg-white/90 px-4 py-2.5 backdrop-blur-md dark:border-neutral-800/80 dark:bg-[#111113]/90 lg:hidden">
        <button
          type="button"
          onClick={() => navigate('dashboard')}
          className="flex items-center gap-2"
        >
          <img src="/icons/icon.svg" alt="Remory" className="h-6 w-6 rounded-md" />
          <span className="text-sm font-bold tracking-tight">Remory · 遥记</span>
        </button>
        <button
          type="button"
          onClick={toggleQuickTheme}
          className="rounded-lg p-1.5 text-neutral-500 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-neutral-800"
          title="切换外观"
        >
          <Moon className="h-4 w-4 dark:hidden" strokeWidth={1.75} />
          <Sun className="hidden h-4 w-4 dark:block" strokeWidth={1.75} />
        </button>
      </header>

      {/* Main Content Area */}
      <main className="px-4 pb-24 pt-6 sm:px-8 lg:ml-56 lg:pb-12 lg:pt-8">
        {renderPage()}
      </main>

      {/* Mobile Bottom Navigation Bar */}
      <nav className="safe-pb fixed inset-x-0 bottom-0 z-30 grid grid-cols-7 border-t border-neutral-200/80 bg-white/95 pt-1.5 backdrop-blur-md dark:border-neutral-800/90 dark:bg-[#111113]/95 lg:hidden">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = page === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => navigate(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 py-1 text-[10px] transition ${
                active
                  ? 'font-semibold text-neutral-950 dark:text-white'
                  : 'font-medium text-neutral-400 dark:text-neutral-500'
              }`}
            >
              <Icon className="h-4 w-4" strokeWidth={active ? 2.1 : 1.75} />
              <span>{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>

      {/* Minimal Toast */}
      {toast && (
        <div className="fixed bottom-20 left-1/2 z-50 w-[90%] max-w-md -translate-x-1/2 animate-fade-up lg:bottom-6">
          <div
            onClick={clearToast}
            className={`cursor-pointer rounded-xl border px-4 py-2.5 text-center text-xs font-medium shadow-sm ${
              toast.tone === 'error'
                ? 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/90 dark:text-rose-200'
                : 'border-neutral-800 bg-neutral-900 text-white dark:border-neutral-200 dark:bg-neutral-100 dark:text-neutral-950'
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
