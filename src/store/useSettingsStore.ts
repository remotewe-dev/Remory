import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { AppPage, AppSettings, SpeakingSourceKind } from '../types';

export function computeRatioReviewCap(dailyNewWords: number, ratio: number = 5): number {
  const safeNew = Math.max(1, Math.min(300, Math.round(dailyNewWords)));
  const safeRatio = Math.max(2, Math.min(10, Math.round(ratio)));
  return Math.min(1000, Math.max(10, safeNew * safeRatio));
}

export const DEFAULT_SETTINGS: AppSettings = {
  activeWordbookId: 'oxford-3000',
  dailyNewWords: 15,
  dailyReviewCap: 75,
  reviewCapMode: 'ratio',
  reviewToNewRatio: 5,
  reviewOnlyMode: false,
  newWordOrder: 'random',
  studyMixMode: 'mixed',
  studyMode: 'scientific',
  blindListenFirst: false,
  autoPlayPronunciation: true,
  accent: 'us',
  speechRate: 1.0,
  theme: 'system',
  reminderTime: '20:30',
  browserNotifications: false,
  ai: {
    providerId: 'deepseek',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: '',
    model: 'deepseek-chat',
    useProxy: true,
    temperature: 0.7,
  },
  cloudTts: {
    enabled: false,
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'tts-1',
    voice: 'alloy',
  },
};

interface SettingsState {
  settings: AppSettings;
  updateSettings: (patch: Partial<AppSettings>) => void;
  updateAiConfig: (patch: Partial<AppSettings['ai']>) => void;
  updateCloudTts: (patch: Partial<AppSettings['cloudTts']>) => void;
  mergeImportedSettings: (
    safeSettings: Partial<Omit<AppSettings, 'ai' | 'cloudTts'>> & {
      ai?: Partial<Omit<AppSettings['ai'], 'apiKey'>>;
      cloudTts?: Partial<Omit<AppSettings['cloudTts'], 'apiKey'>>;
    }
  ) => void;
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      settings: DEFAULT_SETTINGS,
      updateSettings: (patch) =>
        set((state) => {
          const merged: AppSettings = { ...state.settings, ...patch };
          const mode = merged.reviewCapMode ?? 'ratio';
          const ratio = merged.reviewToNewRatio ?? 5;
          if (mode === 'ratio') {
            merged.dailyReviewCap = computeRatioReviewCap(merged.dailyNewWords, ratio);
          }
          return { settings: merged };
        }),
      updateAiConfig: (patch) =>
        set((state) => ({
          settings: {
            ...state.settings,
            ai: { ...state.settings.ai, ...patch },
          },
        })),
      updateCloudTts: (patch) =>
        set((state) => ({
          settings: {
            ...state.settings,
            cloudTts: { ...state.settings.cloudTts, ...patch },
          },
        })),
      mergeImportedSettings: (safe) =>
        set((state) => ({
          settings: {
            ...state.settings,
            ...safe,
            ai: {
              ...state.settings.ai,
              ...(safe.ai ?? {}),
              apiKey: state.settings.ai.apiKey,
            },
            cloudTts: {
              ...state.settings.cloudTts,
              ...(safe.cloudTts ?? {}),
              apiKey: state.settings.cloudTts.apiKey,
            },
          },
        })),
    }),
    {
      name: 'lexiflow-settings-v1',
      merge: (persistedState, currentState) => {
        const persisted = persistedState as Partial<SettingsState> | undefined;
        const pSettings = persisted?.settings;
        if (!pSettings) return currentState;
        const mergedSettings: AppSettings = {
          ...DEFAULT_SETTINGS,
          ...pSettings,
          ai: {
            ...DEFAULT_SETTINGS.ai,
            ...(pSettings.ai ?? {}),
          },
          cloudTts: {
            ...DEFAULT_SETTINGS.cloudTts,
            ...(pSettings.cloudTts ?? {}),
          },
        };
        if ((mergedSettings.reviewCapMode ?? 'ratio') === 'ratio') {
          mergedSettings.dailyReviewCap = computeRatioReviewCap(
            mergedSettings.dailyNewWords,
            mergedSettings.reviewToNewRatio ?? 5
          );
        }
        return {
          ...currentState,
          settings: mergedSettings,
        };
      },
    }
  )
);

export interface PendingSpeakingLaunch {
  sourceKind: SpeakingSourceKind;
  label: string;
  expressions: string[];
}

interface NavigationState {
  page: AppPage;
  toast: { id: number; message: string; tone: 'info' | 'success' | 'error' } | null;
  pendingSpeakingLaunch: PendingSpeakingLaunch | null;
  navigate: (page: AppPage) => void;
  launchSpeakingWith: (payload: PendingSpeakingLaunch) => void;
  clearPendingSpeakingLaunch: () => void;
  showToast: (message: string, tone?: 'info' | 'success' | 'error') => void;
  clearToast: () => void;
}

const VALID_PAGES = new Set<AppPage>([
  'dashboard',
  'study',
  'phrases',
  'speaking',
  'spelling',
  'autoplay',
  'context',
  'wordbooks',
  'settings',
]);

export function readPageFromLocation(): AppPage {
  if (typeof window === 'undefined') return 'dashboard';

  // Graceful fallback for legacy #/page links
  if (window.location.hash.startsWith('#/')) {
    const fromHash = window.location.hash.replace(/^#\/?/, '').split('/')[0] as AppPage;
    if (VALID_PAGES.has(fromHash)) {
      const cleanPath = fromHash === 'dashboard' ? '/' : `/${fromHash}`;
      window.history.replaceState(null, '', cleanPath);
      return fromHash;
    }
  }

  const segment = window.location.pathname.replace(/^\/+|\/+$/g, '').split('/')[0] as AppPage;
  return VALID_PAGES.has(segment) ? segment : 'dashboard';
}

export const useAppStore = create<NavigationState>((set) => ({
  page: readPageFromLocation(),
  toast: null,
  pendingSpeakingLaunch: null,
  navigate: (page) => {
    if (typeof window !== 'undefined') {
      const targetPath = page === 'dashboard' ? '/' : `/${page}`;
      if (window.location.pathname !== targetPath || window.location.hash) {
        window.history.pushState(null, '', targetPath);
      }
    }
    set({ page });
  },
  launchSpeakingWith: (payload) => {
    if (typeof window !== 'undefined') {
      if (window.location.pathname !== '/speaking' || window.location.hash) {
        window.history.pushState(null, '', '/speaking');
      }
    }
    set({ page: 'speaking', pendingSpeakingLaunch: payload });
  },
  clearPendingSpeakingLaunch: () => set({ pendingSpeakingLaunch: null }),
  showToast: (message, tone = 'info') => {
    const id = Date.now();
    set({ toast: { id, message, tone } });
    setTimeout(() => {
      set((state) => (state.toast?.id === id ? { toast: null } : state));
    }, 3200);
  },
  clearToast: () => set({ toast: null }),
}));
