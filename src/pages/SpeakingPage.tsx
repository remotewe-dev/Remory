import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Award,
  Briefcase,
  Building2,
  Check,
  ChevronDown,
  ChevronUp,
  Coffee,
  HelpCircle,
  History,
  Languages,
  Lightbulb,
  Loader2,
  MessageSquare,
  Mic,
  MicOff,
  Plane,
  Play,
  Send,
  Settings,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { isAiConfigured, sendAiSpeakingTurn, startAiSpeakingSession } from '../ai/client';
import {
  createDemoSpeakingSession,
  generateDemoSpeakingReply,
  getScenarioMeta,
  SPEAKING_SCENARIOS,
} from '../ai/demoSpeaking';
import { ClickableText } from '../components/WordLookup';
import { ensureBuiltinPhrasesLoaded } from '../db/phraseActions';
import { db } from '../db/schema';
import { ensureWordbookLoaded } from '../db/seed';
import { getTodayWordsForContext } from '../db/studyActions';
import { playSentenceAudio, stopAllAudio, unlockAudioPlayback } from '../engine/audio';
import { recordSyncDeletions, scheduleAutoSync } from '../engine/cloudSync';
import { detectMatchedTargetExpressions } from '../engine/phraseUtils';
import {
  isSpeechRecognitionSupported,
  startEnglishSpeechRecognition,
  type SpeechRecognizerHandle,
} from '../engine/speechRecognition';
import { useAppStore, useSettingsStore } from '../store/useSettingsStore';
import type {
  CefrLevel,
  PhraseUnit,
  SpeakingMessage,
  SpeakingScenarioId,
  SpeakingSession,
  SpeakingSourceKind,
} from '../types';
import { getLocalDateKey } from '../utils/date';

const SCENARIO_ICONS: Record<Exclude<SpeakingScenarioId, 'custom'>, typeof Coffee> = {
  cafe: Coffee,
  interview: Briefcase,
  travel: Plane,
  workplace: Building2,
  daily_help: HelpCircle,
  ielts: Award,
};

const CEFR_SPEAKING_OPTIONS: Array<{ level: CefrLevel; label: string }> = [
  { level: 'A2', label: 'A2 基础慢速' },
  { level: 'B1', label: 'B1 日常流畅' },
  { level: 'B2', label: 'B2 职场进阶' },
];

export function SpeakingPage() {
  const { settings } = useSettingsStore();
  const {
    navigate,
    showToast,
    pendingSpeakingLaunch,
    clearPendingSpeakingLaunch,
  } = useAppStore();

  // Setup state
  const [sourceKind, setSourceKind] = useState<SpeakingSourceKind>('today_words');
  const [scenarioId, setScenarioId] = useState<SpeakingScenarioId>('cafe');
  const [customScenario, setCustomScenario] = useState('');
  const [cefrLevel, setCefrLevel] = useState<CefrLevel>('B1');
  const [autoSpeakAi, setAutoSpeakAi] = useState(true);
  const [showSetup, setShowSetup] = useState(true);

  // Target pool state
  const [todayExpressions, setTodayExpressions] = useState<string[]>([]);
  const [phraseUnits, setPhraseUnits] = useState<PhraseUnit[]>([]);
  const [selectedPhraseUnitId, setSelectedPhraseUnitId] = useState<string>('');
  const [handoffTargets, setHandoffTargets] = useState<{
    label: string;
    expressions: string[];
  } | null>(null);

  // Session & Chat state
  const [sessions, setSessions] = useState<SpeakingSession[]>([]);
  const [activeSession, setActiveSession] = useState<SpeakingSession | null>(null);
  const [starting, setStarting] = useState(false);
  const [sending, setSending] = useState(false);
  const [inputText, setInputText] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [showHints, setShowHints] = useState(false);
  const [revealedZhIds, setRevealedZhIds] = useState<Set<string>>(new Set());
  const [collapsedFeedbackIds, setCollapsedFeedbackIds] = useState<Set<string>>(new Set());
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);

  const recognizerRef = useRef<SpeechRecognizerHandle | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  // Initial load: today's words, phrase units, saved speaking sessions
  useEffect(() => {
    let mounted = true;
    const init = async () => {
      await ensureWordbookLoaded(settings.activeWordbookId);
      const { todayWords } = await getTodayWordsForContext(settings.activeWordbookId);
      const dailyUnits = await ensureBuiltinPhrasesLoaded('daily');
      const examUnits = await ensureBuiltinPhrasesLoaded('exam');
      const combinedUnits = [...dailyUnits, ...examUnits];

      const saved = await db.speakingSessions.orderBy('createdAt').reverse().limit(12).toArray();

      if (!mounted) return;
      if (todayWords.length > 0) {
        setTodayExpressions(todayWords.slice(0, 6).map((w) => w.word));
      } else {
        const sample = await db.words
          .where('wordbookId')
          .equals(settings.activeWordbookId)
          .limit(6)
          .toArray();
        setTodayExpressions(sample.map((w) => w.word));
      }

      setPhraseUnits(combinedUnits);
      if (combinedUnits.length > 0 && !selectedPhraseUnitId) {
        setSelectedPhraseUnitId(combinedUnits[0].id);
      }

      setSessions(saved);
      if (saved.length > 0 && !pendingSpeakingLaunch) {
        setActiveSession(saved[0]);
        setShowSetup(false);
      }
    };
    void init();
    return () => {
      mounted = false;
      stopAllAudio();
      recognizerRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.activeWordbookId]);

  // Handle cross-page launch from PhrasesPage or StudyPage
  useEffect(() => {
    if (!pendingSpeakingLaunch) return;
    setSourceKind(pendingSpeakingLaunch.sourceKind);
    setHandoffTargets({
      label: pendingSpeakingLaunch.label,
      expressions: pendingSpeakingLaunch.expressions,
    });
    setShowSetup(true);
    clearPendingSpeakingLaunch();
  }, [pendingSpeakingLaunch, clearPendingSpeakingLaunch]);

  // Smooth scroll chat to bottom on new message
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [activeSession?.messages.length]);

  const activeTargetExpressions = useMemo(() => {
    if (sourceKind === 'free') return [];
    if (handoffTargets && handoffTargets.expressions.length > 0) {
      return handoffTargets.expressions;
    }
    if (sourceKind === 'phrase_unit') {
      const unit = phraseUnits.find((u) => u.id === selectedPhraseUnitId) ?? phraseUnits[0];
      return unit ? unit.items.slice(0, 6).map((i) => i.phrase) : [];
    }
    return todayExpressions;
  }, [sourceKind, handoffTargets, phraseUnits, selectedPhraseUnitId, todayExpressions]);

  const speechRateForLevel = useMemo(() => {
    if (cefrLevel === 'A2') return Math.min(0.85, settings.speechRate);
    return settings.speechRate;
  }, [cefrLevel, settings.speechRate]);

  const saveSession = async (session: SpeakingSession) => {
    await db.speakingSessions.put(session);
    scheduleAutoSync(4000);
    setActiveSession(session);
    setSessions((prev) => {
      const filtered = prev.filter((s) => s.id !== session.id);
      return [session, ...filtered].slice(0, 12);
    });
  };

  const handleStartDemo = async () => {
    unlockAudioPlayback();
    stopAllAudio();
    const demo = createDemoSpeakingSession({
      targetExpressions: activeTargetExpressions,
      sourceKind,
      cefrLevel,
    });
    await saveSession(demo);
    setShowSetup(false);
    setShowHints(false);
    setInputText('');
    showToast('已开启体验 Demo 对话（配置 API Key 可解锁真实 AI 自由情景对练）', 'info');
    if (autoSpeakAi && demo.messages[0]) {
      void playSentenceAudio({
        text: demo.messages[0].textEn,
        accent: settings.accent,
        rate: speechRateForLevel,
        cloudTts: settings.cloudTts,
      });
    }
  };

  const handleStartAiSession = async () => {
    unlockAudioPlayback();
    stopAllAudio();

    if (!isAiConfigured(settings.ai)) {
      showToast('尚未配置模型，可先在设置切换「内置免费 AI」或点「体验 Demo 对话」', 'error');
      return;
    }

    const isCustom = scenarioId === 'custom';
    const scenarioMeta = getScenarioMeta(scenarioId);
    const title = isCustom
      ? customScenario.trim() || '自定义英文情景对话'
      : scenarioMeta.title;
    const promptDesc = isCustom
      ? customScenario.trim() || 'A realistic, engaging everyday English conversation.'
      : scenarioMeta.rolePrompt;

    setStarting(true);
    try {
      const first = await startAiSpeakingSession({
        config: settings.ai,
        scenarioTitle: title,
        scenarioPrompt: promptDesc,
        cefrLevel,
        targetExpressions: activeTargetExpressions,
      });

      const now = Date.now();
      const session: SpeakingSession = {
        id: `spk-${now}`,
        date: getLocalDateKey(),
        scenarioId,
        scenarioTitle: title,
        cefrLevel,
        sourceKind,
        targetExpressions: activeTargetExpressions,
        usedExpressions: [],
        messages: [
          {
            id: `msg-${now}-0`,
            role: 'assistant',
            textEn: first.replyEn,
            textZh: first.replyZh,
            hints: first.hints,
            createdAt: now,
          },
        ],
        createdAt: now,
      };

      await saveSession(session);
      setShowSetup(false);
      setShowHints(false);
      setInputText('');
      if (autoSpeakAi) {
        void playSentenceAudio({
          text: first.replyEn,
          accent: settings.accent,
          rate: speechRateForLevel,
          cloudTts: settings.cloudTts,
        });
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '开启情景对练失败', 'error');
    } finally {
      setStarting(false);
    }
  };

  const handleToggleMic = () => {
    if (isRecording) {
      recognizerRef.current?.stop();
      recognizerRef.current = null;
      setIsRecording(false);
      return;
    }

    stopAllAudio();
    const basePrefix = inputText.trim();
    setIsRecording(true);

    const handle = startEnglishSpeechRecognition({
      lang: settings.accent === 'uk' ? 'en-GB' : 'en-US',
      continuous: false,
      onInterim: (spoken) => {
        setInputText(basePrefix ? `${basePrefix} ${spoken}` : spoken);
      },
      onFinal: (finalSpoken) => {
        setInputText(basePrefix ? `${basePrefix} ${finalSpoken}` : finalSpoken);
      },
      onError: (msg) => {
        showToast(msg, 'error');
        setIsRecording(false);
      },
      onEnd: () => {
        setIsRecording(false);
        recognizerRef.current = null;
      },
    });
    recognizerRef.current = handle;
    if (!handle) setIsRecording(false);
  };

  const handleSendMessage = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!activeSession || sending) return;

    if (isRecording) {
      recognizerRef.current?.stop();
      setIsRecording(false);
    }

    const userText = inputText.trim();
    if (!userText) return;

    unlockAudioPlayback();
    stopAllAudio();
    setSending(true);
    setShowHints(false);

    const matchedThisTurn = detectMatchedTargetExpressions(
      userText,
      activeSession.targetExpressions
    );
    const updatedUsed = Array.from(
      new Set([...activeSession.usedExpressions, ...matchedThisTurn])
    );

    const now = Date.now();
    const userMsg: SpeakingMessage = {
      id: `msg-${now}-u`,
      role: 'user',
      textEn: userText,
      createdAt: now,
    };

    const optimisticSession: SpeakingSession = {
      ...activeSession,
      usedExpressions: updatedUsed,
      messages: [...activeSession.messages, userMsg],
    };
    setActiveSession(optimisticSession);
    setInputText('');

    try {
      let result: {
        feedback: {
          score: number;
          corrected?: string;
          nativeUpgrade: string;
          commentZh: string;
        };
        replyEn: string;
        replyZh: string;
        hints: SpeakingMessage['hints'];
      };

      if (activeSession.isDemo || !isAiConfigured(settings.ai)) {
        const userTurns = optimisticSession.messages.filter((m) => m.role === 'user').length;
        result = generateDemoSpeakingReply(userTurns, userText);
      } else {
        const scenarioMeta = getScenarioMeta(activeSession.scenarioId);
        const promptDesc =
          activeSession.scenarioId === 'custom'
            ? activeSession.scenarioTitle
            : scenarioMeta.rolePrompt;
        const unusedTargets = activeSession.targetExpressions.filter(
          (t) => !updatedUsed.includes(t)
        );
        result = await sendAiSpeakingTurn({
          config: settings.ai,
          scenarioTitle: activeSession.scenarioTitle,
          scenarioPrompt: promptDesc,
          cefrLevel: activeSession.cefrLevel,
          targetExpressions: activeSession.targetExpressions,
          unusedTargets,
          history: activeSession.messages,
          userText,
        });
      }

      const gradedUserMsg: SpeakingMessage = {
        ...userMsg,
        feedback: {
          ...result.feedback,
          matchedTargets: matchedThisTurn,
        },
      };

      const aiMsg: SpeakingMessage = {
        id: `msg-${Date.now()}-a`,
        role: 'assistant',
        textEn: result.replyEn,
        textZh: result.replyZh,
        hints: result.hints,
        createdAt: Date.now(),
      };

      const finalSession: SpeakingSession = {
        ...activeSession,
        usedExpressions: updatedUsed,
        messages: [...activeSession.messages, gradedUserMsg, aiMsg],
      };

      await saveSession(finalSession);

      if (matchedThisTurn.length > 0) {
        showToast(`太棒了！成功用出目标表达：${matchedThisTurn.join('、')}`, 'success');
      }

      if (autoSpeakAi) {
        void playSentenceAudio({
          text: aiMsg.textEn,
          accent: settings.accent,
          rate:
            activeSession.cefrLevel === 'A2'
              ? Math.min(0.85, settings.speechRate)
              : settings.speechRate,
          cloudTts: settings.cloudTts,
        });
      }
    } catch (err) {
      setActiveSession(activeSession);
      setInputText(userText);
      showToast(err instanceof Error ? err.message : '发送失败，请重试', 'error');
    } finally {
      setSending(false);
    }
  };

  const handleDeleteSession = async (sessionId: string) => {
    await db.speakingSessions.delete(sessionId);
    recordSyncDeletions('speakingSessions', [sessionId]);
    const remaining = sessions.filter((s) => s.id !== sessionId);
    setSessions(remaining);
    if (activeSession?.id === sessionId) {
      setActiveSession(remaining[0] ?? null);
      if (remaining.length === 0) setShowSetup(true);
    }
    showToast('已删除该条对练记录', 'info');
  };

  const handleClearAllSessions = async () => {
    if (!confirmClearHistory) {
      setConfirmClearHistory(true);
      globalThis.setTimeout(() => setConfirmClearHistory(false), 3500);
      return;
    }
    const existingIds = (await db.speakingSessions.toArray()).map((s) => s.id);
    await db.speakingSessions.clear();
    recordSyncDeletions('speakingSessions', existingIds);
    setSessions([]);
    setActiveSession(null);
    setShowSetup(true);
    setConfirmClearHistory(false);
    showToast('已清空全部对练记录', 'info');
  };

  const latestAssistantHints = useMemo(() => {
    if (!activeSession) return [];
    for (let i = activeSession.messages.length - 1; i >= 0; i -= 1) {
      const m = activeSession.messages[i];
      if (m.role === 'assistant' && m.hints && m.hints.length > 0) {
        return m.hints;
      }
    }
    return [];
  }, [activeSession]);

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3 px-1">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#1D1D1F] dark:text-white sm:text-[28px]">
            语音对练
          </h1>
          <p className="mt-0.5 text-xs text-[#6E6E73] dark:text-[#98989D]">
            把刚背过的单词和短语放进真实情景开口说：实时语音听写、按需救场灵感与逐句地道批改
          </p>
        </div>

        <div className="flex items-center gap-2">
          {activeSession && (
            <button
              type="button"
              onClick={() => setShowSetup((v) => !v)}
              className="btn-secondary px-3.5 py-2 text-xs"
            >
              {showSetup ? '收起新建面板' : '+ 新建对练'}
            </button>
          )}
          <button
            type="button"
            onClick={() => navigate('settings')}
            className="btn-secondary px-3.5 py-2 text-xs"
          >
            <Settings className="h-3.5 w-3.5" />
            模型配置
          </button>
        </div>
      </div>

      {/* Setup Card */}
      {(showSetup || !activeSession) && (
        <div className="surface-card animate-fade-up space-y-5 p-5 sm:p-6">
          {/* 1. Target Vocabulary/Phrase Source */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#6E6E73] dark:text-[#98989D]">
                1. 本轮想练的目标表达（可选，用出自动打卡）
              </span>
              <div className="apple-segment">
                {(
                  [
                    { id: 'today_words' as SpeakingSourceKind, label: '今日背词' },
                    { id: 'phrase_unit' as SpeakingSourceKind, label: '短语课程' },
                    { id: 'free' as SpeakingSourceKind, label: '自由闲聊' },
                  ]
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setHandoffTargets(null);
                      setSourceKind(opt.id);
                    }}
                    className={
                      sourceKind === opt.id ? 'apple-segment-item-active' : 'apple-segment-item'
                    }
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {sourceKind === 'phrase_unit' && !handoffTargets && phraseUnits.length > 0 && (
              <select
                value={selectedPhraseUnitId}
                onChange={(e) => setSelectedPhraseUnitId(e.target.value)}
                className="input-field py-2 text-xs"
              >
                {phraseUnits.map((u) => (
                  <option key={u.id} value={u.id}>
                    [{u.track === 'daily' ? '日常口语' : '考试搭配'}] Unit {u.unitNumber} · {u.title}
                  </option>
                ))}
              </select>
            )}

            {handoffTargets && (
              <div className="flex items-center justify-between rounded-xl bg-[#0071E3]/[0.07] px-3 py-2 text-xs text-[#0071E3] dark:bg-[#0A84FF]/15 dark:text-[#409CFF]">
                <span>已带入目标词组：{handoffTargets.label}</span>
                <button
                  type="button"
                  onClick={() => setHandoffTargets(null)}
                  className="hover:underline"
                >
                  清除
                </button>
              </div>
            )}

            {activeTargetExpressions.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {activeTargetExpressions.map((expr) => (
                  <span
                    key={expr}
                    className="rounded-lg bg-[#F2F2F7] px-2.5 py-1 text-xs font-medium text-[#1D1D1F] dark:bg-[#2C2C2E] dark:text-[#F5F5F7]"
                  >
                    {expr}
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* 2. Scenario Picker */}
          <div className="space-y-2.5 border-t border-black/[0.06] pt-4 dark:border-white/[0.08]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#6E6E73] dark:text-[#98989D]">
                2. 选择情景角色 & 难度
              </span>
              <div className="apple-segment">
                {CEFR_SPEAKING_OPTIONS.map((opt) => (
                  <button
                    key={opt.level}
                    type="button"
                    onClick={() => setCefrLevel(opt.level)}
                    className={
                      cefrLevel === opt.level
                        ? 'apple-segment-item-active'
                        : 'apple-segment-item'
                    }
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {SPEAKING_SCENARIOS.map((sc) => {
                const Icon = SCENARIO_ICONS[sc.id];
                const selected = scenarioId === sc.id;
                return (
                  <button
                    key={sc.id}
                    type="button"
                    onClick={() => setScenarioId(sc.id)}
                    className={`flex items-center gap-3 rounded-2xl border px-3.5 py-3 text-left transition active:scale-[0.985] ${
                      selected
                        ? 'border-[#0071E3] bg-[#0071E3]/[0.06] dark:border-[#0A84FF] dark:bg-[#0A84FF]/15'
                        : 'border-black/[0.06] bg-[#F5F5F7]/70 hover:bg-white dark:border-white/[0.08] dark:bg-[#2C2C2E]/60'
                    }`}
                  >
                    <div
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] ${
                        selected
                          ? 'bg-[#0071E3] text-white dark:bg-[#0A84FF]'
                          : 'bg-white text-[#6E6E73] shadow-sm dark:bg-[#3A3A3C] dark:text-[#98989D]'
                      }`}
                    >
                      <Icon className="h-4 w-4" strokeWidth={1.75} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1">
                        <span className="truncate text-[13px] font-semibold text-[#1D1D1F] dark:text-white">
                          {sc.title}
                        </span>
                        {selected && (
                          <Check className="h-3.5 w-3.5 shrink-0 text-[#0071E3] dark:text-[#0A84FF]" />
                        )}
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-[#86868B]">{sc.tagline}</div>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Optional Custom Scenario Input */}
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setScenarioId('custom')}
                className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                  scenarioId === 'custom'
                    ? 'border-[#0071E3] bg-[#0071E3]/[0.08] text-[#0071E3] dark:border-[#0A84FF] dark:bg-[#0A84FF]/20 dark:text-[#409CFF]'
                    : 'border-black/[0.08] bg-white text-[#6E6E73] dark:border-white/[0.1] dark:bg-[#2C2C2E] dark:text-[#98989D]'
                }`}
              >
                自定义场景
              </button>
              <input
                type="text"
                value={customScenario}
                onFocus={() => setScenarioId('custom')}
                onChange={(e) => {
                  setScenarioId('custom');
                  setCustomScenario(e.target.value);
                }}
                placeholder="或者输入任意想练的场景，如：向外国老板请年假、租房谈房租…"
                className="input-field py-2 text-xs"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="button"
              disabled={starting}
              onClick={() => void handleStartAiSession()}
              className="btn-primary flex-1 py-3 text-sm"
            >
              {starting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  AI 情景教练正在入场…
                </>
              ) : (
                <>
                  <MessageSquare className="h-4 w-4" />
                  开始语音情景对练
                </>
              )}
            </button>
            {!isAiConfigured(settings.ai) && (
              <button
                type="button"
                disabled={starting}
                onClick={() => void handleStartDemo()}
                className="btn-secondary px-5 py-3 text-xs"
              >
                <Play className="h-3.5 w-3.5" />
                离线示例
              </button>
            )}
          </div>
        </div>
      )}

      {/* History Strip with Single Delete & Clear All */}
      {sessions.length > 0 && (
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-[#86868B]">
            <History className="h-3.5 w-3.5" />
            对练记录：
          </span>
          {sessions.map((s) => {
            const active = activeSession?.id === s.id;
            const shortTitle = s.scenarioTitle
              .replace(/\s*[（(][^）)]*[）)]\s*/g, '')
              .trim()
              .slice(0, 12);
            return (
              <div
                key={s.id}
                className={`inline-flex shrink-0 items-center rounded-full py-1 pl-3 pr-1.5 text-xs font-medium transition ${
                  active
                    ? 'bg-[#0071E3] text-white dark:bg-[#0A84FF]'
                    : 'bg-white text-[#6E6E73] shadow-card hover:text-[#1D1D1F] dark:bg-[#1C1C1E] dark:text-[#98989D] dark:hover:text-white'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    stopAllAudio();
                    setActiveSession(s);
                    setShowSetup(false);
                    setShowHints(false);
                  }}
                  className="py-0.5"
                >
                  {shortTitle} · {s.date.slice(5)}
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleDeleteSession(s.id);
                  }}
                  title="删除记录"
                  className={`ml-1.5 flex h-5 w-5 items-center justify-center rounded-full transition ${
                    active
                      ? 'text-white/75 hover:bg-white/20 hover:text-white'
                      : 'text-[#86868B] hover:bg-black/[0.08] hover:text-[#FF3B30] dark:hover:bg-white/[0.12]'
                  }`}
                >
                  <X className="h-3 w-3" strokeWidth={2.2} />
                </button>
              </div>
            );
          })}
          {sessions.length >= 2 && (
            <button
              type="button"
              onClick={() => void handleClearAllSessions()}
              className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                confirmClearHistory
                  ? 'bg-[#FF3B30] text-white dark:bg-[#FF453A]'
                  : 'text-[#86868B] hover:bg-black/[0.05] hover:text-[#FF3B30] dark:hover:bg-white/[0.08]'
              }`}
            >
              <Trash2 className="h-3 w-3" />
              {confirmClearHistory ? '确认清空全部？' : '清空'}
            </button>
          )}
        </div>
      )}

      {/* Active Roleplay Chat Workspace */}
      {activeSession && (
        <div className="surface-card overflow-hidden">
          {/* Top Target Expressions Checklist & Audio Toggle */}
          <div className="border-b border-black/[0.06] bg-[#F5F5F7]/70 px-5 py-3.5 dark:border-white/[0.08] dark:bg-[#2C2C2E]/50">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold text-[#1D1D1F] dark:text-white">
                  {activeSession.scenarioTitle}
                </span>
                <span className="rounded-md bg-black/[0.06] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#6E6E73] dark:bg-white/[0.1] dark:text-[#D1D1D6]">
                  {activeSession.cefrLevel}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setAutoSpeakAi((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-medium transition ${
                  autoSpeakAi
                    ? 'bg-[#0071E3]/[0.1] text-[#0071E3] dark:bg-[#0A84FF]/20 dark:text-[#409CFF]'
                    : 'bg-black/[0.05] text-[#6E6E73] dark:bg-white/[0.08] dark:text-[#98989D]'
                }`}
              >
                <Volume2 className="h-3 w-3" />
                {autoSpeakAi ? '自动播 AI 语音' : '手动点播语音'}
              </button>
            </div>

            {activeSession.targetExpressions.length > 0 && (
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-[#86868B]">
                  任务词卡（{activeSession.usedExpressions.length}/{activeSession.targetExpressions.length}）：
                </span>
                {activeSession.targetExpressions.map((expr) => {
                  const used = activeSession.usedExpressions.includes(expr);
                  return (
                    <span
                      key={expr}
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium transition ${
                        used
                          ? 'bg-[#34C759]/15 text-[#1E7E34] dark:bg-[#30D158]/20 dark:text-[#30D158]'
                          : 'bg-white text-[#6E6E73] shadow-sm dark:bg-[#3A3A3C] dark:text-[#D1D1D6]'
                      }`}
                    >
                      {used && <Check className="h-3 w-3" strokeWidth={2.5} />}
                      {expr}
                    </span>
                  );
                })}
              </div>
            )}
          </div>

          {/* Messages List */}
          <div className="max-h-[520px] space-y-4 overflow-y-auto px-4 py-5 sm:px-6">
            {activeSession.messages.map((msg) => {
              const isAi = msg.role === 'assistant';
              const zhOpen = revealedZhIds.has(msg.id);
              const feedbackCollapsed = collapsedFeedbackIds.has(msg.id);

              if (isAi) {
                return (
                  <div key={msg.id} className="flex flex-col items-start gap-1.5">
                    <div className="max-w-[88%] rounded-2xl rounded-tl-md border border-black/[0.06] bg-[#F5F5F7] px-4 py-3 text-[#1D1D1F] dark:border-white/[0.08] dark:bg-[#2C2C2E] dark:text-[#F5F5F7] sm:max-w-[78%]">
                      <p className="font-serif text-[15.5px] leading-relaxed">
                        <ClickableText text={msg.textEn} contextSentence={msg.textEn} />
                      </p>
                      {zhOpen && msg.textZh && (
                        <p className="mt-2 border-t border-black/[0.06] pt-2 text-xs text-[#6E6E73] dark:border-white/[0.08] dark:text-[#98989D]">
                          {msg.textZh}
                        </p>
                      )}
                      <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[11px] text-[#6E6E73] dark:text-[#98989D]">
                        <button
                          type="button"
                          onClick={() =>
                            void playSentenceAudio({
                              text: msg.textEn,
                              accent: settings.accent,
                              rate: settings.speechRate,
                              cloudTts: settings.cloudTts,
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-0.5 font-medium text-[#1D1D1F] shadow-sm transition hover:text-[#0071E3] dark:bg-[#3A3A3C] dark:text-[#F5F5F7]"
                        >
                          <Volume2 className="h-3 w-3" />
                          重听
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void playSentenceAudio({
                              text: msg.textEn,
                              accent: settings.accent,
                              rate: 0.78,
                              cloudTts: settings.cloudTts,
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-0.5 font-medium shadow-sm transition hover:text-[#0071E3] dark:bg-[#3A3A3C]"
                        >
                          0.8x 慢速
                        </button>
                        {msg.textZh && (
                          <button
                            type="button"
                            onClick={() =>
                              setRevealedZhIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(msg.id)) next.delete(msg.id);
                                else next.add(msg.id);
                                return next;
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-0.5 font-medium shadow-sm transition hover:text-[#0071E3] dark:bg-[#3A3A3C]"
                          >
                            <Languages className="h-3 w-3" />
                            {zhOpen ? '隐藏译文' : '译文'}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              }

              return (
                <div key={msg.id} className="flex flex-col items-end gap-2">
                  <div className="max-w-[85%] rounded-2xl rounded-tr-md bg-[#0071E3] px-4 py-2.5 text-sm leading-relaxed text-white dark:bg-[#0A84FF] sm:max-w-[75%]">
                    {msg.textEn}
                  </div>

                  {msg.feedback && (
                    <div className="w-full max-w-[88%] rounded-2xl border border-black/[0.06] bg-white p-3.5 text-xs shadow-sm dark:border-white/[0.08] dark:bg-[#1C1C1E] sm:max-w-[78%]">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded-md bg-[#34C759]/15 px-2 py-0.5 font-mono text-[11px] font-bold text-[#1E7E34] dark:bg-[#30D158]/20 dark:text-[#30D158]">
                            地道度 {msg.feedback.score}
                          </span>
                          {msg.feedback.matchedTargets.map((t) => (
                            <span
                              key={t}
                              className="inline-flex items-center gap-0.5 rounded-md bg-[#0071E3]/[0.08] px-1.5 py-0.5 text-[10px] font-semibold text-[#0071E3] dark:bg-[#0A84FF]/20 dark:text-[#409CFF]"
                            >
                              <Check className="h-2.5 w-2.5" />
                              {t}
                            </span>
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setCollapsedFeedbackIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(msg.id)) next.delete(msg.id);
                              else next.add(msg.id);
                              return next;
                            })
                          }
                          className="inline-flex items-center gap-0.5 text-[11px] text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white"
                        >
                          {feedbackCollapsed ? (
                            <>
                              展开点评
                              <ChevronDown className="h-3 w-3" />
                            </>
                          ) : (
                            <>
                              收起
                              <ChevronUp className="h-3 w-3" />
                            </>
                          )}
                        </button>
                      </div>

                      {!feedbackCollapsed && (
                        <div className="mt-2 space-y-2 leading-relaxed">
                          <p className="text-[#6E6E73] dark:text-[#D1D1D6]">
                            {msg.feedback.commentZh}
                          </p>
                          {msg.feedback.corrected &&
                            msg.feedback.corrected.toLowerCase() !== msg.textEn.toLowerCase() && (
                              <div className="rounded-xl bg-[#FF9500]/10 px-3 py-1.5 text-[#8A4B00] dark:bg-[#FF9F0A]/15 dark:text-[#FFD60A]">
                                <span className="font-semibold">语法微调：</span>
                                {msg.feedback.corrected}
                              </div>
                            )}
                          <div className="flex items-start justify-between gap-2 rounded-xl bg-[#F5F5F7] px-3 py-2 dark:bg-[#2C2C2E]/80">
                            <div>
                              <div className="text-[10px] font-semibold uppercase tracking-wider text-[#86868B]">
                                Native 更地道说法
                              </div>
                              <p className="mt-0.5 font-serif text-[13.5px] text-[#1D1D1F] dark:text-[#F5F5F7]">
                                <ClickableText
                                  text={msg.feedback.nativeUpgrade}
                                  contextSentence={msg.feedback.nativeUpgrade}
                                />
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                void playSentenceAudio({
                                  text: msg.feedback!.nativeUpgrade,
                                  accent: settings.accent,
                                  rate: settings.speechRate,
                                  cloudTts: settings.cloudTts,
                                })
                              }
                              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white text-[#0071E3] shadow-sm dark:bg-[#3A3A3C] dark:text-[#0A84FF]"
                              title="听地道升级版发音"
                            >
                              <Volume2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            {sending && (
              <div className="flex items-center gap-2 text-xs text-[#86868B]">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                正在点评你的表达并生成下一轮对话…
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          {/* On-Demand Rescue Hints Drawer */}
          {showHints && latestAssistantHints.length > 0 && (
            <div className="animate-fade-up border-t border-black/[0.06] bg-[#F5F5F7]/80 px-5 py-3.5 dark:border-white/[0.08] dark:bg-[#2C2C2E]/60">
              <div className="mb-2 flex items-center justify-between text-xs font-semibold text-[#6E6E73] dark:text-[#D1D1D6]">
                <span className="inline-flex items-center gap-1">
                  <Lightbulb className="h-3.5 w-3.5 text-[#FF9500]" />
                  开口救场灵感（可先听读，或点「填入」微调后说出）
                </span>
                <button
                  type="button"
                  onClick={() => setShowHints(false)}
                  className="text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {latestAssistantHints.map((hint, idx) => (
                  <div
                    key={idx}
                    className="rounded-xl border border-black/[0.06] bg-white p-3 text-xs dark:border-white/[0.08] dark:bg-[#1C1C1E]"
                  >
                    <div className="flex items-center justify-between gap-1 text-[11px] text-[#86868B]">
                      <span>{hint.zhIdea}</span>
                      {hint.targetUsed && (
                        <span className="shrink-0 rounded bg-[#0071E3]/[0.08] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#0071E3] dark:bg-[#0A84FF]/20 dark:text-[#409CFF]">
                          {hint.targetUsed}
                        </span>
                      )}
                    </div>
                    <p className="mt-1.5 font-serif text-[13.5px] leading-snug text-[#1D1D1F] dark:text-[#F5F5F7]">
                      <ClickableText text={hint.enSuggestion} />
                    </p>
                    <div className="mt-2 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          void playSentenceAudio({
                            text: hint.enSuggestion,
                            accent: settings.accent,
                            rate: settings.speechRate,
                            cloudTts: settings.cloudTts,
                          })
                        }
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[#6E6E73] hover:text-[#0071E3]"
                      >
                        <Volume2 className="h-3 w-3" />
                        先听一遍
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setInputText(hint.enSuggestion);
                          setShowHints(false);
                        }}
                        className="text-[11px] font-semibold text-[#0071E3] hover:underline dark:text-[#0A84FF]"
                      >
                        填入输入框
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Voice + Keyboard Composer */}
          <form
            onSubmit={(e) => void handleSendMessage(e)}
            className="border-t border-black/[0.06] bg-white px-4 py-3.5 dark:border-white/[0.08] dark:bg-[#1C1C1E] sm:px-5"
          >
            <div className="mb-2 flex items-center justify-between text-[11px] text-[#86868B]">
              <span>
                {isRecording
                  ? '正在录音识别英文…说完可再点麦克风停止或直接发送'
                  : isSpeechRecognitionSupported()
                    ? '点麦克风开口说英文，不方便出声也可直接键盘打字'
                    : '直接用英文打字回复即可对练（AI 语音正常播报）'}
              </span>
              {latestAssistantHints.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowHints((v) => !v)}
                  className="inline-flex items-center gap-1 font-semibold text-[#0071E3] hover:underline dark:text-[#0A84FF]"
                >
                  <Lightbulb className="h-3 w-3" />
                  {showHints ? '隐藏灵感' : '给我灵感'}
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              {isSpeechRecognitionSupported() && (
                <button
                  type="button"
                  disabled={sending}
                  onClick={handleToggleMic}
                  title={isRecording ? '停止录音' : '语音输入英文'}
                  className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition active:scale-95 ${
                    isRecording
                      ? 'bg-[#FF3B30] text-white ring-4 ring-[#FF3B30]/20'
                      : 'bg-[#F2F2F7] text-[#1D1D1F] hover:bg-[#0071E3]/[0.1] hover:text-[#0071E3] dark:bg-[#2C2C2E] dark:text-[#F5F5F7]'
                  }`}
                >
                  {isRecording ? (
                    <MicOff className="h-5 w-5" />
                  ) : (
                    <Mic className="h-5 w-5" />
                  )}
                </button>
              )}

              <input
                type="text"
                disabled={sending}
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                placeholder="用英文回复对话（支持点击左侧麦克风语音转文字）…"
                className="input-field flex-1 py-2.5 text-sm"
              />

              <button
                type="submit"
                disabled={sending || !inputText.trim()}
                className="btn-primary h-11 shrink-0 px-5"
              >
                <Send className="h-4 w-4" />
                <span className="hidden sm:inline">发送</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
