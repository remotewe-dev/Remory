import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { AppPage, AppSettings, SpeakingSourceKind } from '../types';

export function computeRatioReviewCap(dailyNewWords: number, ratio: number = 5): number {
  const safeNew = Math.max(1, Math.min(300, Math.round(dailyNewWords)));
  const safeRatio = Math.max(2, Math.min(10, Math.round(ratio)));
  return Math.min(1000, Math.max(10, safeNew * safeRatio));
}

function createRandomDeviceId(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `dev-${Date.now().toString(36)}-${rand}`;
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
  settingsUpdatedAt: 0,
  ai: {
    providerId: 'builtin_free',
    baseUrl: '/api/ai-free',
    apiKey: '',
    model: 'auto',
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
  cloudSync: {
    enabled: false,
    passphrase: '',
    autoSync: true,
    endpointUrl: '',
    deviceId: createRandomDeviceId(),
  },
};

interface SettingsState {
  settings: AppSettings;
  updateSettings: (patch: Partial<AppSettings>) => void;
  updateAiConfig: (patch: Partial<AppSettings['ai']>) => void;
  updateCloudTts: (patch: Partial<AppSettings['cloudTts']>) => void;
  updateCloudSync: (patch: Partial<AppSettings['cloudSync']>) => void;
  mergeImportedSettings: (
    safeSettings: Partial<Omit<AppSettings, 'ai' | 'cloudTts' | 'cloudSync'>> & {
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
          const merged: AppSettings = {
            ...state.settings,
            ...patch,
            settingsUpdatedAt: Date.now(),
          };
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
      updateCloudSync: (patch) =>
        set((state) => ({
          settings: {
            ...state.settings,
            cloudSync: {
              ...DEFAULT_SETTINGS.cloudSync,
              ...(state.settings.cloudSync ?? {}),
              ...patch,
            },
          },
        })),
      mergeImportedSettings: (safe) =>
        set((state) => {
          const hasLocalAiKey = Boolean(state.settings.ai.apiKey.trim());
          const incomingNeedsKey =
            Boolean(safe.ai?.providerId) && safe.ai?.providerId !== 'builtin_free';
          const nextAi =
            incomingNeedsKey && !hasLocalAiKey
              ? state.settings.ai
              : {
                  ...state.settings.ai,
                  ...(safe.ai ?? {}),
                  apiKey: state.settings.ai.apiKey,
                };
          return {
            settings: {
              ...state.settings,
              ...safe,
              ai: nextAi,
              cloudTts: {
                ...state.settings.cloudTts,
                ...(safe.cloudTts ?? {}),
                apiKey: state.settings.cloudTts.apiKey,
              },
              cloudSync: state.settings.cloudSync,
            },
          };
        }),
    }),
    {
      name: 'lexiflow-settings-v1',
      merge: (persistedState, currentState) => {
        const persisted = persistedState as Partial<SettingsState> | undefined;
        const pSettings = persisted?.settings;
        if (!pSettings) return currentState;
        const persistedAi = pSettings.ai;
        const hadNoApiKeyAndLegacyDefault =
          !persistedAi?.apiKey?.trim() &&
          (!persistedAi?.providerId || persistedAi.providerId === 'deepseek');

        const mergedSettings: AppSettings = {
          ...DEFAULT_SETTINGS,
          ...pSettings,
          ai: hadNoApiKeyAndLegacyDefault
            ? { ...DEFAULT_SETTINGS.ai }
            : {
                ...DEFAULT_SETTINGS.ai,
                ...(persistedAi ?? {}),
              },
          cloudTts: {
            ...DEFAULT_SETTINGS.cloudTts,
            ...(pSettings.cloudTts ?? {}),
          },
          cloudSync: {
            ...DEFAULT_SETTINGS.cloudSync,
            ...(pSettings.cloudSync ?? {}),
            deviceId: pSettings.cloudSync?.deviceId || createRandomDeviceId(),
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

export type WordbooksPanelTab = 'catalog' | 'store' | 'weak' | 'import' | 'ai_gen';
export type SpellingWordSource = 'today' | 'weak' | 'book';

interface NavigationState {
  page: AppPage;
  toast: { id: number; message: string; tone: 'info' | 'success' | 'error' } | null;
  pendingSpeakingLaunch: PendingSpeakingLaunch | null;
  pendingWordbooksTab: WordbooksPanelTab | null;
  pendingSpellingSource: SpellingWordSource | null;
  syncStatus: 'idle' | 'syncing' | 'error';
  syncError: string | null;
  navigate: (page: AppPage) => void;
  launchSpeakingWith: (payload: PendingSpeakingLaunch) => void;
  clearPendingSpeakingLaunch: () => void;
  openWordbooksTab: (tab: WordbooksPanelTab) => void;
  clearPendingWordbooksTab: () => void;
  openSpellingWithSource: (source: SpellingWordSource) => void;
  clearPendingSpellingSource: () => void;
  showToast: (message: string, tone?: 'info' | 'success' | 'error') => void;
  clearToast: () => void;
  setSyncState: (status: 'idle' | 'syncing' | 'error', error?: string | null) => void;
}

const VALID_PAGES = new Set<AppPage>([
  'dashboard',
  'study',
  'phrases',
  'speaking',
  'spelling',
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
  pendingWordbooksTab: null,
  pendingSpellingSource: null,
  syncStatus: 'idle',
  syncError: null,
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
  openWordbooksTab: (tab) => {
    if (typeof window !== 'undefined') {
      if (window.location.pathname !== '/wordbooks' || window.location.hash) {
        window.history.pushState(null, '', '/wordbooks');
      }
    }
    set({ page: 'wordbooks', pendingWordbooksTab: tab });
  },
  clearPendingWordbooksTab: () => set({ pendingWordbooksTab: null }),
  openSpellingWithSource: (source) => {
    if (typeof window !== 'undefined') {
      if (window.location.pathname !== '/spelling' || window.location.hash) {
        window.history.pushState(null, '', '/spelling');
      }
    }
    set({ page: 'spelling', pendingSpellingSource: source });
  },
  clearPendingSpellingSource: () => set({ pendingSpellingSource: null }),
  showToast: (message, tone = 'info') => {
    const id = Date.now();
    set({ toast: { id, message, tone } });
    setTimeout(() => {
      set((state) => (state.toast?.id === id ? { toast: null } : state));
    }, 3200);
  },
  clearToast: () => set({ toast: null }),
  setSyncState: (syncStatus, syncError = null) => set({ syncStatus, syncError }),
}));
