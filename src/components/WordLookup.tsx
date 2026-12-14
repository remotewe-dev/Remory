import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { BookmarkCheck, BookmarkPlus, Feather, Loader2, Volume2, X } from 'lucide-react';
import { playWordAudio } from '../engine/audio';
import {
  lookupWordInstant,
  lookupWordWithAiContext,
  saveWordToReadingNotebook,
  type WordLookupResult,
} from '../engine/wordLookup';
import { useAppStore, useSettingsStore } from '../store/useSettingsStore';

interface LookupAnchor {
  top: number;
  bottom: number;
  left: number;
  width: number;
}

interface OpenLookupParams {
  word: string;
  contextSentence?: string;
  anchorRect: DOMRect;
}

interface WordLookupContextValue {
  openLookup: (params: OpenLookupParams) => void;
  closeLookup: () => void;
}

const WordLookupContext = createContext<WordLookupContextValue | null>(null);

export function useWordLookup(): WordLookupContextValue {
  const ctx = useContext(WordLookupContext);
  if (!ctx) {
    return {
      openLookup: () => {},
      closeLookup: () => {},
    };
  }
  return ctx;
}

export function WordLookupProvider({ children }: { children: ReactNode }) {
  const { settings } = useSettingsStore();
  const { showToast } = useAppStore();

  const [activeQuery, setActiveQuery] = useState<{
    word: string;
    contextSentence?: string;
    anchor: LookupAnchor;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [result, setResult] = useState<WordLookupResult | null>(null);
  const [saved, setSaved] = useState(false);

  const popoverRef = useRef<HTMLDivElement | null>(null);
  const requestIdRef = useRef(0);

  const closeLookup = useCallback(() => {
    requestIdRef.current += 1;
    setActiveQuery(null);
    setResult(null);
    setLoading(false);
    setAiLoading(false);
    setSaved(false);
  }, []);

  const openLookup = useCallback(
    ({ word, contextSentence, anchorRect }: OpenLookupParams) => {
      const clean = word.replace(/^[^a-zA-Z]+|[^a-zA-Z]+$/g, '');
      if (!clean) return;

      const reqId = ++requestIdRef.current;
      setActiveQuery({
        word: clean,
        contextSentence,
        anchor: {
          top: anchorRect.top,
          bottom: anchorRect.bottom,
          left: anchorRect.left,
          width: anchorRect.width,
        },
      });
      setResult(null);
      setLoading(true);
      setAiLoading(false);
      setSaved(false);

      // Play pronunciation crisply on tap
      void playWordAudio({
        word: clean,
        accent: settings.accent,
        rate: settings.speechRate,
        cloudTts: settings.cloudTts,
      });

      void lookupWordInstant(clean).then(async (res) => {
        if (requestIdRef.current !== reqId) return;

        // If free dict missed and AI API key is configured, auto-fallback to contextual AI
        if (res.source === 'miss' && settings.ai.apiKey.trim()) {
          try {
            const aiRes = await lookupWordWithAiContext(settings.ai, clean, contextSentence);
            if (requestIdRef.current !== reqId) return;
            setResult(aiRes);
            setLoading(false);
            return;
          } catch {
            // Keep miss result below
          }
        }

        setResult(res);
        setLoading(false);
      });
    },
    [settings.accent, settings.speechRate, settings.cloudTts, settings.ai]
  );

  // Close on Escape or outside pointer click
  useEffect(() => {
    if (!activeQuery) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeLookup();
    };
    const onMouseDown = (e: globalThis.MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      if (target.closest('[data-lookup-word="true"]')) return;
      closeLookup();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onMouseDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onMouseDown);
    };
  }, [activeQuery, closeLookup]);

  const handleAiContextExplain = async () => {
    if (!activeQuery) return;
    if (!settings.ai.apiKey.trim()) {
      showToast('请先在「系统设置」配置大模型 API Key', 'error');
      return;
    }
    const reqId = requestIdRef.current;
    setAiLoading(true);
    try {
      const aiRes = await lookupWordWithAiContext(
        settings.ai,
        activeQuery.word,
        activeQuery.contextSentence
      );
      if (requestIdRef.current !== reqId) return;
      setResult((prev) => ({
        ...aiRes,
        phoneticUs: aiRes.phoneticUs || prev?.phoneticUs,
        phoneticUk: prev?.phoneticUk,
        meanings: aiRes.meanings.length > 0 ? aiRes.meanings : prev?.meanings ?? [],
      }));
    } catch (err) {
      showToast(err instanceof Error ? err.message : '语境精讲请求失败', 'error');
    } finally {
      if (requestIdRef.current === reqId) setAiLoading(false);
    }
  };

  const handleSaveToNotebook = async () => {
    if (!result || saved) return;
    try {
      const { alreadyExists } = await saveWordToReadingNotebook(
        result,
        activeQuery?.contextSentence
      );
      setSaved(true);
      showToast(
        alreadyExists
          ? `「${result.baseWord}」已在阅读生词本中`
          : `已将「${result.baseWord}」收录到阅读生词本`,
        'success'
      );
    } catch {
      showToast('收录失败，请重试', 'error');
    }
  };

  const desktopStyle = useMemo(() => {
    if (!activeQuery || typeof window === 'undefined') return undefined;
    const width = 320;
    const margin = 16;
    const centerX = activeQuery.anchor.left + activeQuery.anchor.width / 2;
    const left = Math.max(margin, Math.min(window.innerWidth - width - margin, centerX - width / 2));

    const spaceBelow = window.innerHeight - activeQuery.anchor.bottom;
    const placeAbove = spaceBelow < 240 && activeQuery.anchor.top > 240;
    const top = placeAbove
      ? Math.max(margin, activeQuery.anchor.top - 220)
      : Math.min(window.innerHeight - 230, activeQuery.anchor.bottom + 10);

    return { left, top };
  }, [activeQuery]);

  const contextValue = useMemo(
    () => ({ openLookup, closeLookup }),
    [openLookup, closeLookup]
  );

  const displayWord = result?.word || activeQuery?.word || '';
  const showBaseTag =
    result &&
    result.baseWord &&
    result.baseWord.toLowerCase() !== displayWord.toLowerCase();

  return (
    <WordLookupContext.Provider value={contextValue}>
      {children}

      {activeQuery && (
        <div
          ref={popoverRef}
          style={
            typeof window !== 'undefined' && window.innerWidth >= 640
              ? desktopStyle
              : undefined
          }
          className="fixed inset-x-3 bottom-20 z-50 animate-fade-up rounded-[20px] border border-black/[0.08] bg-white/95 p-4 shadow-2xl backdrop-blur-2xl backdrop-saturate-150 dark:border-white/[0.12] dark:bg-[#2C2C2E]/95 sm:inset-auto sm:w-80"
        >
          {/* Header */}
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="font-display text-lg font-bold tracking-tight text-[#1D1D1F] dark:text-white">
                  {displayWord}
                </span>
                {showBaseTag && (
                  <span className="rounded-md bg-black/[0.05] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#6E6E73] dark:bg-white/[0.1] dark:text-[#98989D]">
                    原形 {result.baseWord}
                  </span>
                )}
              </div>
              <div className="mt-0.5 flex items-center gap-2">
                {(result?.phoneticUs || result?.phoneticUk) && (
                  <span className="font-mono text-xs text-[#86868B]">
                    {settings.accent === 'uk'
                      ? result.phoneticUk || result.phoneticUs
                      : result.phoneticUs || result.phoneticUk}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() =>
                    void playWordAudio({
                      word: displayWord,
                      accent: settings.accent,
                      rate: settings.speechRate,
                      cloudTts: settings.cloudTts,
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-full bg-[#0071E3]/[0.09] px-2 py-0.5 text-[11px] font-medium text-[#0071E3] transition hover:bg-[#0071E3]/[0.16] dark:bg-[#0A84FF]/20 dark:text-[#409CFF]"
                >
                  <Volume2 className="h-3 w-3" />
                  朗读
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={closeLookup}
              className="rounded-full p-1 text-[#86868B] transition hover:bg-black/[0.06] hover:text-[#1D1D1F] dark:hover:bg-white/[0.1] dark:hover:text-white"
              title="关闭 (Esc)"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Body */}
          <div className="mt-3 min-h-[44px]">
            {loading ? (
              <div className="flex items-center gap-2 py-2 text-xs text-[#86868B]">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0071E3]" />
                正在查询释义…
              </div>
            ) : result && result.meanings.length > 0 ? (
              <div className="space-y-1.5">
                {result.meanings.slice(0, 4).map((m, idx) => (
                  <div key={idx} className="flex items-baseline gap-1.5 text-[13px] leading-snug">
                    {m.pos && (
                      <span className="shrink-0 font-mono text-[11px] font-semibold text-[#0071E3] dark:text-[#0A84FF]">
                        {m.pos}
                      </span>
                    )}
                    <span className="text-[#1D1D1F] dark:text-[#F5F5F7]">{m.zh}</span>
                  </div>
                ))}
                {result.contextNoteZh && (
                  <p className="mt-2 rounded-xl bg-black/[0.04] p-2.5 text-[11.5px] leading-relaxed text-[#6E6E73] dark:bg-white/[0.07] dark:text-[#D1D1D6]">
                    {result.contextNoteZh}
                  </p>
                )}
                {!result.contextNoteZh && result.mnemonic && (
                  <p className="mt-1.5 text-[11px] text-[#86868B]">助记：{result.mnemonic}</p>
                )}
              </div>
            ) : (
              <p className="py-1 text-xs text-[#86868B]">
                暂未查到该词释义，可点击下方「结合本句精讲」查看。
              </p>
            )}
          </div>

          {/* Footer Actions */}
          <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-black/[0.06] pt-3 dark:border-white/[0.09]">
            <button
              type="button"
              disabled={!result || saved}
              onClick={() => void handleSaveToNotebook()}
              className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11.5px] font-medium transition ${
                saved
                  ? 'bg-[#34C759]/15 text-[#1E7E34] dark:bg-[#30D158]/20 dark:text-[#30D158]'
                  : 'bg-black/[0.05] text-[#1D1D1F] hover:bg-black/[0.09] disabled:opacity-40 dark:bg-white/[0.1] dark:text-[#F5F5F7]'
              }`}
            >
              {saved ? (
                <>
                  <BookmarkCheck className="h-3.5 w-3.5" />
                  已收生词本
                </>
              ) : (
                <>
                  <BookmarkPlus className="h-3.5 w-3.5" />
                  收进生词本
                </>
              )}
            </button>

            {activeQuery.contextSentence && result?.source !== 'ai' && (
              <button
                type="button"
                disabled={aiLoading}
                onClick={() => void handleAiContextExplain()}
                className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[#0071E3] hover:underline disabled:opacity-50 dark:text-[#0A84FF]"
              >
                {aiLoading ? (
                  <>
                    <Loader2 className="h-3 w-3 animate-spin" />
                    解析中…
                  </>
                ) : (
                  <>
                    <Feather className="h-3 w-3" />
                    结合本句精讲
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      )}
    </WordLookupContext.Provider>
  );
}

interface ClickableTextProps {
  text: string;
  contextSentence?: string;
  highlightWords?: Set<string>;
  className?: string;
}

export function ClickableText({
  text,
  contextSentence,
  highlightWords,
  className,
}: ClickableTextProps) {
  const { openLookup } = useWordLookup();

  const tokens = useMemo(() => text.split(/(\b[a-zA-Z]+(?:['’-][a-zA-Z]+)*\b)/g), [text]);

  const isHighlighted = (token: string) => {
    if (!highlightWords || highlightWords.size === 0) return false;
    const lower = token.toLowerCase();
    if (highlightWords.has(lower)) return true;
    for (const target of highlightWords) {
      if (
        target.length >= 4 &&
        lower.startsWith(target.slice(0, target.length - 1)) &&
        Math.abs(lower.length - target.length) <= 3
      ) {
        return true;
      }
    }
    return false;
  };

  const handleWordTap = (e: MouseEvent<HTMLSpanElement>, word: string) => {
    e.stopPropagation();
    openLookup({
      word,
      contextSentence: contextSentence || text,
      anchorRect: e.currentTarget.getBoundingClientRect(),
    });
  };

  return (
    <span className={className}>
      {tokens.map((tok, idx) => {
        const isWord = /^[a-zA-Z]{2,}(?:['’-][a-zA-Z]+)*$/.test(tok);
        if (!isWord) {
          return <span key={idx}>{tok}</span>;
        }
        const highlighted = isHighlighted(tok);
        return (
          <span
            key={idx}
            role="button"
            tabIndex={0}
            data-lookup-word="true"
            onClick={(e) => handleWordTap(e, tok)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                openLookup({
                  word: tok,
                  contextSentence: contextSentence || text,
                  anchorRect: e.currentTarget.getBoundingClientRect(),
                });
              }
            }}
            className={
              highlighted
                ? 'mx-0.5 inline cursor-pointer rounded-md bg-[#0071E3]/[0.09] px-1 py-0.5 font-medium text-[#0071E3] transition hover:bg-[#0071E3] hover:text-white dark:bg-[#0A84FF]/20 dark:text-[#409CFF] dark:hover:bg-[#0A84FF] dark:hover:text-white'
                : 'inline cursor-pointer rounded-[5px] px-[1px] transition-colors hover:bg-[#0071E3]/[0.10] hover:text-[#0071E3] dark:hover:bg-[#0A84FF]/20 dark:hover:text-[#409CFF]'
            }
          >
            {tok}
          </span>
        );
      })}
    </span>
  );
}
