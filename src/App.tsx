import { useEffect, useState } from 'react';
import {
  BookMarked,
  BookOpen,
  Cloud,
  CloudOff,
  Feather,
  Headphones,
  Keyboard,
  Layers,
  LayoutDashboard,
  MessageSquare,
  Moon,
  MoreHorizontal,
  RefreshCw,
  Settings,
  Sun,
} from 'lucide-react';
import { WordLookupProvider } from './components/WordLookup';
import { ensureBuiltinWordbookCatalog } from './db/seed';
import { flushPendingAutoSync, pullCloudIfStale, syncNow } from './engine/cloudSync';
import { AutoPlayPage } from './pages/AutoPlayPage';
import { ContextStudioPage } from './pages/ContextStudioPage';
import { DashboardPage } from './pages/DashboardPage';
import { PhrasesPage } from './pages/PhrasesPage';
import { SettingsPage } from './pages/SettingsPage';
import { SpeakingPage } from './pages/SpeakingPage';
import { SpellingPage } from './pages/SpellingPage';
import { StudyPage } from './pages/StudyPage';
import { WordbooksPage } from './pages/WordbooksPage';
import {
  readPageFromLocation,
  useAppStore,
  useSettingsStore,
} from './store/useSettingsStore';
import type { AppPage } from './types';
import { getLocalDateKey } from './utils/date';

interface NavItem {
  id: AppPage;
  label: string;
  shortLabel: string;
  icon: typeof LayoutDashboard;
}

const PRIMARY_NAV: NavItem[] = [
  { id: 'dashboard', label: '今日总览', shortLabel: '总览', icon: LayoutDashboard },
  { id: 'study', label: '每日背词', shortLabel: '背词', icon: BookOpen },
  { id: 'phrases', label: '短语课程', shortLabel: '短语', icon: Layers },
  { id: 'speaking', label: '语音对练', shortLabel: '对练', icon: MessageSquare },
  { id: 'context', label: '语境短文', shortLabel: '语境', icon: Feather },
];

const SECONDARY_NAV: NavItem[] = [
  { id: 'spelling', label: '拼写特训', shortLabel: '拼写', icon: Keyboard },
  { id: 'autoplay', label: '磨耳朵', shortLabel: '磨耳', icon: Headphones },
  { id: 'wordbooks', label: '词库书架', shortLabel: '词库', icon: BookMarked },
  { id: 'settings', label: '系统设置', shortLabel: '设置', icon: Settings },
];

export function App() {
  const { settings, updateSettings } = useSettingsStore();
  const { page, navigate, toast, clearToast, showToast, syncStatus } = useAppStore();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const cloudSyncReady = Boolean(
    settings.cloudSync?.enabled && settings.cloudSync?.passphrase?.trim()
  );

  useEffect(() => {
    void ensureBuiltinWordbookCatalog();
  }, []);

  // Automatic cross-device cloud sync: pull on startup / return to foreground, flush on background
  useEffect(() => {
    if (!cloudSyncReady || !settings.cloudSync?.autoSync) return;
    pullCloudIfStale(0);

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        flushPendingAutoSync();
      } else if (document.visibilityState === 'visible') {
        pullCloudIfStale(45000);
      }
    };
    const onPageHide = () => {
      flushPendingAutoSync();
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [cloudSyncReady, settings.cloudSync?.autoSync]);

  const handleQuickCloudSync = async () => {
    if (!cloudSyncReady) {
      navigate('settings');
      return;
    }
    try {
      const res = await syncNow();
      showToast(
        res.status === 'up_to_date'
          ? `已是最新（${res.wordProgressCount} 词 · ${res.dailyLogCount} 天打卡）`
          : `同步完成（${res.wordProgressCount} 词 · ${res.dailyLogCount} 天打卡）`,
        'success'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : '云同步失败', 'error');
    }
  };

  useEffect(() => {
    const onPopState = () => {
      const next = readPageFromLocation();
      useAppStore.setState({ page: next });
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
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
          body: '该完成今天的记忆复习与语境练习了。',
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

  const handleNavigate = (target: AppPage) => {
    setMobileMenuOpen(false);
    navigate(target);
  };

  const renderPage = () => {
    switch (page) {
      case 'study':
        return <StudyPage />;
      case 'phrases':
        return <PhrasesPage />;
      case 'speaking':
        return <SpeakingPage />;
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

  const isSecondaryActive = SECONDARY_NAV.some((item) => item.id === page);

  return (
    <WordLookupProvider>
      <div className="min-h-screen bg-[#F5F5F7] text-[#1D1D1F] dark:bg-black dark:text-[#F5F5F7]">
        {/* macOS Frosted Vibrancy Grouped Sidebar */}
        <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-black/[0.06] bg-white/75 px-3.5 py-6 backdrop-blur-2xl backdrop-saturate-150 dark:border-white/[0.08] dark:bg-[#1C1C1E]/80 lg:flex">
          <button
            type="button"
            onClick={() => handleNavigate('dashboard')}
            className="flex items-center gap-3 px-2 text-left"
          >
            <img
              src="/icons/icon.svg"
              alt="Remory"
              className="h-9 w-9 rounded-[10px] shadow-sm"
            />
            <div>
              <div className="font-display text-[15px] font-semibold tracking-tight text-[#1D1D1F] dark:text-white">
                Remory
              </div>
              <div className="text-[11px] font-medium text-[#86868B]">遥记</div>
            </div>
          </button>

          <nav className="mt-6 flex-1 space-y-5 overflow-y-auto">
            <div>
              <div className="mb-1.5 px-3 text-[10.5px] font-semibold uppercase tracking-wider text-[#86868B]">
                学习
              </div>
              <div className="space-y-0.5">
                {PRIMARY_NAV.map((item) => {
                  const Icon = item.icon;
                  const active = page === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleNavigate(item.id)}
                      className={`flex w-full items-center gap-2.5 rounded-[10px] px-3 py-2 text-[13.5px] transition-all duration-150 ${
                        active
                          ? 'bg-black/[0.06] font-semibold text-[#1D1D1F] dark:bg-white/[0.11] dark:text-white'
                          : 'font-medium text-[#6E6E73] hover:bg-black/[0.035] hover:text-[#1D1D1F] dark:text-[#98989D] dark:hover:bg-white/[0.05] dark:hover:text-white'
                      }`}
                    >
                      <Icon
                        className={`h-[17px] w-[17px] ${
                          active
                            ? 'text-[#0071E3] dark:text-[#0A84FF]'
                            : 'text-[#86868B] dark:text-[#8E8E93]'
                        }`}
                        strokeWidth={active ? 2 : 1.7}
                      />
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="mb-1.5 px-3 text-[10.5px] font-semibold uppercase tracking-wider text-[#86868B]">
                工具
              </div>
              <div className="space-y-0.5">
                {SECONDARY_NAV.map((item) => {
                  const Icon = item.icon;
                  const active = page === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleNavigate(item.id)}
                      className={`flex w-full items-center gap-2.5 rounded-[10px] px-3 py-2 text-[13.5px] transition-all duration-150 ${
                        active
                          ? 'bg-black/[0.06] font-semibold text-[#1D1D1F] dark:bg-white/[0.11] dark:text-white'
                          : 'font-medium text-[#6E6E73] hover:bg-black/[0.035] hover:text-[#1D1D1F] dark:text-[#98989D] dark:hover:bg-white/[0.05] dark:hover:text-white'
                      }`}
                    >
                      <Icon
                        className={`h-[17px] w-[17px] ${
                          active
                            ? 'text-[#0071E3] dark:text-[#0A84FF]'
                            : 'text-[#86868B] dark:text-[#8E8E93]'
                        }`}
                        strokeWidth={active ? 2 : 1.7}
                      />
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </nav>

          <div className="space-y-1 border-t border-black/[0.06] pt-3 dark:border-white/[0.08]">
            {cloudSyncReady && (
              <button
                type="button"
                onClick={() => void handleQuickCloudSync()}
                disabled={syncStatus === 'syncing'}
                className="flex w-full items-center justify-between rounded-[10px] px-3 py-2 text-xs font-medium text-[#6E6E73] transition hover:bg-black/[0.04] hover:text-[#1D1D1F] disabled:opacity-60 dark:text-[#98989D] dark:hover:bg-white/[0.06] dark:hover:text-white"
                title="立即双向同步云端进度"
              >
                <span>{syncStatus === 'syncing' ? '正在同步…' : '云端同步'}</span>
                {syncStatus === 'syncing' ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin text-[#0071E3] dark:text-[#0A84FF]" strokeWidth={1.75} />
                ) : syncStatus === 'error' ? (
                  <CloudOff className="h-3.5 w-3.5 text-[#FF3B30]" strokeWidth={1.75} />
                ) : (
                  <Cloud className="h-3.5 w-3.5 text-[#34C759]" strokeWidth={1.75} />
                )}
              </button>
            )}
            <button
              type="button"
              onClick={toggleQuickTheme}
              className="flex w-full items-center justify-between rounded-[10px] px-3 py-2 text-xs font-medium text-[#6E6E73] transition hover:bg-black/[0.04] hover:text-[#1D1D1F] dark:text-[#98989D] dark:hover:bg-white/[0.06] dark:hover:text-white"
            >
              <span>外观模式</span>
              <span className="dark:hidden">
                <Moon className="h-3.5 w-3.5" strokeWidth={1.75} />
              </span>
              <span className="hidden dark:inline">
                <Sun className="h-3.5 w-3.5" strokeWidth={1.75} />
              </span>
            </button>
          </div>
        </aside>

        {/* iOS Translucent Top Navigation Bar */}
        <header className="sticky top-0 z-20 flex items-center justify-between border-b border-black/[0.06] bg-white/75 px-4 py-2.5 backdrop-blur-2xl backdrop-saturate-150 dark:border-white/[0.08] dark:bg-[#1C1C1E]/80 lg:hidden">
          <button
            type="button"
            onClick={() => handleNavigate('dashboard')}
            className="flex items-center gap-2"
          >
            <img src="/icons/icon.svg" alt="Remory" className="h-7 w-7 rounded-[7px]" />
            <span className="font-display text-[15px] font-semibold tracking-tight">
              Remory · 遥记
            </span>
          </button>

          <div className="relative flex items-center gap-1">
            {cloudSyncReady && (
              <button
                type="button"
                onClick={() => void handleQuickCloudSync()}
                disabled={syncStatus === 'syncing'}
                className="rounded-full p-2 text-[#6E6E73] transition hover:bg-black/[0.05] dark:text-[#98989D] dark:hover:bg-white/[0.08]"
                title="立即双向同步云端进度"
              >
                {syncStatus === 'syncing' ? (
                  <RefreshCw className="h-4 w-4 animate-spin text-[#0071E3] dark:text-[#0A84FF]" strokeWidth={1.75} />
                ) : syncStatus === 'error' ? (
                  <CloudOff className="h-4 w-4 text-[#FF3B30]" strokeWidth={1.75} />
                ) : (
                  <Cloud className="h-4 w-4 text-[#34C759]" strokeWidth={1.75} />
                )}
              </button>
            )}
            <button
              type="button"
              onClick={toggleQuickTheme}
              className="rounded-full p-2 text-[#6E6E73] transition hover:bg-black/[0.05] dark:text-[#98989D] dark:hover:bg-white/[0.08]"
              title="切换外观"
            >
              <Moon className="h-4 w-4 dark:hidden" strokeWidth={1.75} />
              <Sun className="hidden h-4 w-4 dark:block" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className={`rounded-full p-2 transition ${
                mobileMenuOpen || isSecondaryActive
                  ? 'bg-[#0071E3]/[0.1] text-[#0071E3] dark:bg-[#0A84FF]/20 dark:text-[#409CFF]'
                  : 'text-[#6E6E73] hover:bg-black/[0.05] dark:text-[#98989D] dark:hover:bg-white/[0.08]'
              }`}
              title="更多工具与设置"
            >
              <MoreHorizontal className="h-5 w-5" strokeWidth={1.9} />
            </button>

            {mobileMenuOpen && (
              <>
                <div
                  className="fixed inset-0 z-30"
                  onClick={() => setMobileMenuOpen(false)}
                />
                <div className="animate-fade-up absolute right-0 top-11 z-40 w-44 overflow-hidden rounded-2xl border border-black/[0.08] bg-white/95 p-1.5 shadow-xl backdrop-blur-2xl dark:border-white/[0.12] dark:bg-[#1C1C1E]/95">
                  {SECONDARY_NAV.map((item) => {
                    const Icon = item.icon;
                    const active = page === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleNavigate(item.id)}
                        className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-medium transition ${
                          active
                            ? 'bg-[#0071E3]/[0.1] font-semibold text-[#0071E3] dark:bg-[#0A84FF]/20 dark:text-[#409CFF]'
                            : 'text-[#1D1D1F] hover:bg-black/[0.04] dark:text-[#F5F5F7] dark:hover:bg-white/[0.06]'
                        }`}
                      >
                        <Icon className="h-4 w-4" strokeWidth={1.75} />
                        {item.label}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </header>

        {/* Main Content Area */}
        <main className="px-4 pb-24 pt-6 sm:px-8 lg:ml-60 lg:pb-14 lg:pt-9">
          {renderPage()}
        </main>

        {/* iOS Standard 5-Tab Translucent Tab Bar */}
        <nav className="safe-pb fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-black/[0.07] bg-white/80 pt-1.5 backdrop-blur-2xl backdrop-saturate-150 dark:border-white/[0.09] dark:bg-[#1C1C1E]/85 lg:hidden">
          {PRIMARY_NAV.map((item) => {
            const Icon = item.icon;
            const active = page === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavigate(item.id)}
                className={`flex flex-col items-center justify-center gap-0.5 py-1 text-[10.5px] transition ${
                  active
                    ? 'font-semibold text-[#0071E3] dark:text-[#0A84FF]'
                    : 'font-medium text-[#8E8E93]'
                }`}
              >
                <Icon className="h-[20px] w-[20px]" strokeWidth={active ? 2 : 1.65} />
                <span>{item.shortLabel}</span>
              </button>
            );
          })}
        </nav>

        {/* Apple Dynamic Pill Toast */}
        {toast && (
          <div className="fixed bottom-20 left-1/2 z-50 max-w-[90vw] -translate-x-1/2 animate-fade-up lg:bottom-7">
            <div
              onClick={clearToast}
              className={`inline-flex cursor-pointer items-center gap-2 rounded-full px-5 py-2.5 text-center text-xs font-medium shadow-lg backdrop-blur-xl ${
                toast.tone === 'error'
                  ? 'bg-[#FF3B30] text-white dark:bg-[#FF453A]'
                  : 'bg-[#1D1D1F] text-white dark:bg-[#F5F5F7] dark:text-[#1D1D1F]'
              }`}
            >
              {toast.tone === 'success' && (
                <span className="h-2 w-2 shrink-0 rounded-full bg-[#34C759]" />
              )}
              <span>{toast.message}</span>
            </div>
          </div>
        )}
      </div>
    </WordLookupProvider>
  );
}

export default App;
