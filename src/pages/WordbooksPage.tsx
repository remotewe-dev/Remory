import { useEffect, useMemo, useState, type ChangeEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Clock,
  CloudDownload,
  Download,
  Feather,
  Loader2,
  Plus,
  Search,
  Trash2,
  Upload,
  Volume2,
} from 'lucide-react';
import { enrichWordBatch, generateTopicWordbook, isAiConfigured } from '../ai/client';
import {
  CLOUD_WORDBOOK_CATALOG,
  downloadAndInstallCloudWordbook,
  type CloudWordbookCatalogItem,
} from '../db/cloudWordbooks';
import { db } from '../db/schema';
import {
  createCustomWordbook,
  deleteCustomWordbook,
  ensureWordbookLoaded,
  parseCustomWordText,
} from '../db/seed';
import { recordWeaknessFromDrills } from '../db/studyActions';
import { playWordAudio } from '../engine/audio';
import { classifyMastery, isWeakWordProgress } from '../engine/fsrs';
import {
  useAppStore,
  useSettingsStore,
  type WordbooksPanelTab,
} from '../store/useSettingsStore';
import type { CefrLevel, RawWordSeedItem, Wordbook } from '../types';

type PanelTab = WordbooksPanelTab;
type StoreGroupFilter = 'all' | CloudWordbookCatalogItem['group'];

const STORE_GROUPS: Array<{ id: StoreGroupFilter; label: string }> = [
  { id: 'all', label: '全部词书 (13)' },
  { id: 'university', label: '四六级 & 考研' },
  { id: 'abroad', label: '雅思 / 托福 / GRE / SAT' },
  { id: 'school_major', label: '高考 & 专四专八' },
  { id: 'daily_business', label: '牛津核心 & 商务 BEC' },
];

export function WordbooksPage() {
  const { settings, updateSettings } = useSettingsStore();
  const {
    navigate,
    showToast,
    pendingWordbooksTab,
    clearPendingWordbooksTab,
    openSpellingWithSource,
  } = useAppStore();

  const [activeTab, setActiveTab] = useState<PanelTab>(() => pendingWordbooksTab ?? 'catalog');

  useEffect(() => {
    if (!pendingWordbooksTab) return;
    setActiveTab(pendingWordbooksTab);
    clearPendingWordbooksTab();
  }, [pendingWordbooksTab, clearPendingWordbooksTab]);
  const [storeGroup, setStoreGroup] = useState<StoreGroupFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [visibleLimit, setVisibleLimit] = useState(60);
  const [loadingBookId, setLoadingBookId] = useState<string | null>(null);
  const [showWatchingWords, setShowWatchingWords] = useState(false);

  // Cloud download state
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadStage, setDownloadStage] = useState<string>('');

  // Import state
  const [importName, setImportName] = useState('');
  const [importCefr, setImportCefr] = useState<CefrLevel>('B1');
  const [importRawText, setImportRawText] = useState('');
  const [enrichOnImport, setEnrichOnImport] = useState(false);
  const [importing, setImporting] = useState(false);

  // AI Topic Generator state
  const [aiTopic, setAiTopic] = useState('');
  const [aiCount, setAiCount] = useState(20);
  const [aiCefr, setAiCefr] = useState<CefrLevel>('B2');
  const [aiGenerating, setAiGenerating] = useState(false);

  const wordbooks = useLiveQuery(() => db.wordbooks.toArray(), [], []);
  const activeBookWords = useLiveQuery(
    () =>
      db.words
        .where('wordbookId')
        .equals(settings.activeWordbookId)
        .sortBy('frequencyRank'),
    [settings.activeWordbookId],
    []
  );
  const allProgress = useLiveQuery(() => db.userWordProgress.toArray(), [], []);
  const allWords = useLiveQuery(() => db.words.toArray(), [], []);

  useEffect(() => {
    void ensureWordbookLoaded(settings.activeWordbookId);
    setVisibleLimit(60);
  }, [settings.activeWordbookId]);

  useEffect(() => {
    setVisibleLimit(60);
  }, [searchQuery]);

  const progressMap = useMemo(
    () => new Map(allProgress.map((p) => [p.wordKey, p])),
    [allProgress]
  );

  const wordbookMap = useMemo(
    () => new Map(wordbooks.map((b) => [b.id, b])),
    [wordbooks]
  );

  const cloudCatalogIds = useMemo(
    () => new Set(CLOUD_WORDBOOK_CATALOG.map((c) => c.id)),
    []
  );

  const filteredStoreItems = useMemo(() => {
    if (storeGroup === 'all') return CLOUD_WORDBOOK_CATALOG;
    return CLOUD_WORDBOOK_CATALOG.filter((item) => item.group === storeGroup);
  }, [storeGroup]);

  const weakWordsList = useMemo(() => {
    const byKey = new Map(allWords.map((w) => [w.wordKey, w]));
    return allProgress
      .filter((p) => isWeakWordProgress(p))
      .sort((a, b) => b.weakScore - a.weakScore)
      .map((p) => ({
        progress: p,
        word: byKey.get(p.wordKey),
      }));
  }, [allProgress, allWords]);

  const watchingWordsList = useMemo(() => {
    const byKey = new Map(allWords.map((w) => [w.wordKey, w]));
    return allProgress
      .filter((p) => !isWeakWordProgress(p) && p.weakScore >= 1.5)
      .sort(
        (a, b) =>
          (b.lastReviewedAt ?? 0) - (a.lastReviewedAt ?? 0) || b.weakScore - a.weakScore
      )
      .map((p) => ({
        progress: p,
        word: byKey.get(p.wordKey),
      }));
  }, [allProgress, allWords]);

  const filteredWords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return activeBookWords;
    return activeBookWords.filter(
      (w) =>
        w.word.toLowerCase().includes(q) ||
        w.meanings.some((m) => m.zh.toLowerCase().includes(q))
    );
  }, [activeBookWords, searchQuery]);

  const displayedWords = useMemo(
    () => filteredWords.slice(0, visibleLimit),
    [filteredWords, visibleLimit]
  );

  const handleSelectWordbook = async (book: Wordbook) => {
    setLoadingBookId(book.id);
    try {
      await ensureWordbookLoaded(book.id);
      updateSettings({ activeWordbookId: book.id });
      showToast(`已切换当前学习词书：${book.name}`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '加载词书失败', 'error');
    } finally {
      setLoadingBookId(null);
    }
  };

  const handleDownloadCloudBook = async (bookId: string, switchAfter: boolean = true) => {
    if (downloadingId) return;
    setDownloadingId(bookId);
    setDownloadStage('正在连接高速词库节点…');
    try {
      const { book, count } = await downloadAndInstallCloudWordbook(bookId, (stage) =>
        setDownloadStage(stage)
      );
      if (switchAfter) {
        updateSettings({ activeWordbookId: book.id });
      }
      showToast(
        `已成功下载「${book.name}」（共 ${count.toLocaleString()} 词）并缓存到本地离线库！`,
        'success'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : '词书下载失败，请稍后重试', 'error');
    } finally {
      setDownloadingId(null);
      setDownloadStage('');
    }
  };

  const handleDeleteBook = async (book: Wordbook) => {
    if (book.isBuiltin) return;
    await deleteCustomWordbook(book.id);
    if (settings.activeWordbookId === book.id) {
      updateSettings({ activeWordbookId: 'oxford-3000' });
    }
    showToast(`已移除词单「${book.name}」`, 'info');
  };

  const handleFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setImportRawText(text);
    if (!importName.trim()) {
      setImportName(file.name.replace(/\.(csv|txt|json)$/i, ''));
    }
  };

  const handleCreateImportBook = async () => {
    let parsed: RawWordSeedItem[] = parseCustomWordText(importRawText);
    if (parsed.length === 0) {
      showToast('未识别到有效英文单词，请检查格式（每行一个词或 word,释义）', 'error');
      return;
    }

    setImporting(true);
    try {
      if (enrichOnImport) {
        if (!isAiConfigured(settings.ai)) {
          showToast('开启 AI 自动补全需要先在「设置」中启用内置免费 AI 或配置 API Key', 'error');
          setImporting(false);
          return;
        }
        const needEnrich = parsed
          .filter((item) => item.meanings[0]?.zh.includes('待 AI 补全') || item.examples.length === 0)
          .slice(0, 25);

        if (needEnrich.length > 0) {
          const enriched = await enrichWordBatch(
            settings.ai,
            needEnrich.map((i) => i.word)
          );
          const enrichMap = new Map(enriched.map((i) => [i.word.toLowerCase(), i]));
          parsed = parsed.map((orig) => enrichMap.get(orig.word.toLowerCase()) ?? orig);
        }
      }

      const book = await createCustomWordbook({
        name: importName.trim() || `自定义词单 (${parsed.length}词)`,
        subtitle: '个人导入词单',
        category: 'custom',
        cefrLevel: importCefr,
        words: parsed,
      });
      updateSettings({ activeWordbookId: book.id });
      setImportName('');
      setImportRawText('');
      setActiveTab('catalog');
      showToast(`已成功导入「${book.name}」（共 ${book.totalWords} 词）并设为当前词书！`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导入失败', 'error');
    } finally {
      setImporting(false);
    }
  };

  const handleAiGenerateWordbook = async () => {
    if (!isAiConfigured(settings.ai)) {
      showToast('请先在「设置」中启用内置免费 AI 或配置 API Key', 'error');
      return;
    }
    if (!aiTopic.trim()) {
      showToast('请输入你想生成的主题，例如「科技新闻高频词」', 'error');
      return;
    }

    setAiGenerating(true);
    try {
      const words = await generateTopicWordbook({
        config: settings.ai,
        topic: aiTopic.trim(),
        count: aiCount,
        cefrLevel: aiCefr,
      });
      const book = await createCustomWordbook({
        name: `AI 主题：${aiTopic.trim()}`,
        subtitle: `由大模型定制生成的 ${aiCefr} 级主题词单`,
        category: 'ai',
        cefrLevel: aiCefr,
        words,
      });
      updateSettings({ activeWordbookId: book.id });
      setAiTopic('');
      setActiveTab('catalog');
      showToast(`已生成专属词书「${book.name}」（${book.totalWords} 词）！`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'AI 生成词单失败', 'error');
    } finally {
      setAiGenerating(false);
    }
  };

  const masteryBadge = (bucket: ReturnType<typeof classifyMastery>) => {
    switch (bucket) {
      case 'mastered':
        return 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300';
      case 'familiar':
        return 'bg-sky-100 text-sky-700 dark:bg-sky-950/70 dark:text-sky-300';
      case 'learning':
        return 'bg-amber-100 text-amber-700 dark:bg-amber-950/70 dark:text-amber-300';
      default:
        return 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400';
    }
  };

  const masteryLabel = {
    mastered: '已掌握',
    familiar: '熟悉',
    learning: '学习中',
    unseen: '未学',
  };

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3 px-1">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#1D1D1F] dark:text-white sm:text-[28px]">
            词库书架
          </h1>
          <p className="mt-0.5 text-xs text-[#6E6E73] dark:text-[#98989D]">
            按需下载四级、六级、考研、雅思、托福、高考与专四专八完整考纲词库
          </p>
        </div>

        <div className="apple-segment flex-wrap">
          {(
            [
              { id: 'catalog', label: '我的词书' },
              { id: 'store', label: '完整词书下载' },
              { id: 'weak', label: `薄弱词 (${weakWordsList.length})` },
              { id: 'import', label: '导入词单' },
              { id: 'ai_gen', label: '定制词单' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={
                activeTab === t.id ? 'apple-segment-item-active' : 'apple-segment-item'
              }
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1: MY WORDBOOKS CATALOG + PAGINATED BROWSER */}
      {activeTab === 'catalog' && (
        <div className="space-y-5">
          {/* Calm Minimalist Callout to Full Wordbook Store */}
          <div className="surface-card flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-neutral-200/80 bg-paper-100 text-neutral-700 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-200">
                <CloudDownload className="h-4 w-4" strokeWidth={1.75} />
              </div>
              <div>
                <div className="text-sm font-semibold text-neutral-900 dark:text-white">
                  内置 13 套完整考纲词书免费下载
                </div>
                <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
                  四级（2,600+）、六级（2,300+）、考研（3,700+）、雅思（3,500+）、托福（4,200+）、高考 3500、专四/专八与牛津词库。
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab('store')}
              className="btn-primary shrink-0 px-4 py-2 text-xs"
            >
              <Download className="h-3.5 w-3.5" strokeWidth={1.75} />
              浏览完整词书
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {wordbooks.map((book) => {
              const isActive = book.id === settings.activeWordbookId;
              const isLoading = loadingBookId === book.id;
              const isUpgrading = downloadingId === book.id;
              const canUpgradeToFull = book.totalWords <= 100 && cloudCatalogIds.has(book.id);

              return (
                <div
                  key={book.id}
                  className={`surface-card flex flex-col justify-between p-5 transition ${
                    isActive
                      ? 'border-[#0071E3] ring-1 ring-[#0071E3]/25 dark:border-[#0A84FF] dark:ring-[#0A84FF]/30'
                      : 'hover:border-black/[0.12] dark:hover:border-white/[0.16]'
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-md bg-brand-50 px-2 py-0.5 text-[11px] font-semibold text-brand-700 dark:bg-brand-950/70 dark:text-brand-300">
                          {book.cefrLevel} ·{' '}
                          {book.category === 'daily'
                            ? '日常高频'
                            : book.category === 'exam'
                              ? '考试词书'
                              : book.category === 'ai'
                                ? 'AI 定制'
                                : '自定义'}
                        </span>
                        {book.totalWords >= 500 ? (
                          <span className="rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                            完整离线版
                          </span>
                        ) : (
                          canUpgradeToFull && (
                            <span className="rounded-md bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
                              精编体验包
                            </span>
                          )
                        )}
                      </div>
                      {!book.isBuiltin && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteBook(book)}
                          className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
                          title="移除词单"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                    <h3 className="mt-2.5 text-base font-bold">{book.name}</h3>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      {book.subtitle}
                    </p>
                  </div>

                  <div className="mt-4 space-y-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                    {isUpgrading && (
                      <div className="flex items-center gap-1.5 text-[11px] font-medium text-brand-600 dark:text-brand-400">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>{downloadStage}</span>
                      </div>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                        共 {book.totalWords.toLocaleString()} 词
                      </span>
                      <div className="flex items-center gap-1.5">
                        {canUpgradeToFull && (
                          <button
                            type="button"
                            disabled={Boolean(downloadingId)}
                            onClick={() => void handleDownloadCloudBook(book.id, isActive)}
                            className="inline-flex items-center gap-1 rounded-lg bg-brand-50 px-2.5 py-1 text-xs font-semibold text-brand-700 transition hover:bg-brand-100 disabled:opacity-50 dark:bg-brand-950/70 dark:text-brand-300"
                          >
                            <Download className="h-3 w-3" />
                            下载完整版
                          </button>
                        )}
                        {isActive ? (
                          <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                            <Check className="h-3.5 w-3.5" />
                            正在学习
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={isLoading}
                            onClick={() => void handleSelectWordbook(book)}
                            className="btn-secondary px-3 py-1 text-xs"
                          >
                            {isLoading ? '加载中…' : '设为当前'}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Current Wordbook Vocabulary Browser (Paginated for 4,000+ word smoothness) */}
          <div className="surface-card p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-sm font-bold">
                当前词书词汇预览（已匹配 {filteredWords.length.toLocaleString()} / 共{' '}
                {activeBookWords.length.toLocaleString()} 词）
              </h2>
              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="搜索英文或中文释义…"
                  className="input-field py-2 pl-9 text-xs"
                />
              </div>
            </div>

            <div className="mt-4 max-h-96 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
              {displayedWords.map((w) => {
                const prog = progressMap.get(w.wordKey);
                const bucket = classifyMastery(prog);
                return (
                  <div
                    key={w.id}
                    className="flex items-center justify-between gap-3 py-2.5 text-sm"
                  >
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() =>
                          void playWordAudio({
                            word: w.word,
                            accent: settings.accent,
                            rate: settings.speechRate,
                            cloudTts: settings.cloudTts,
                          })
                        }
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-brand-50 hover:text-brand-600 dark:hover:bg-brand-950/60"
                        title="朗读"
                      >
                        <Volume2 className="h-4 w-4" />
                      </button>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-bold">{w.word}</span>
                          {w.phoneticUs && (
                            <span className="font-mono text-xs text-slate-400">
                              {w.phoneticUs}
                            </span>
                          )}
                          {isWeakWordProgress(prog) && (
                            <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 dark:bg-rose-950 dark:text-rose-300">
                              薄弱
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {w.meanings.map((m) => `${m.pos}${m.zh}`).join('；')}
                        </p>
                      </div>
                    </div>

                    <span
                      className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${masteryBadge(
                        bucket
                      )}`}
                    >
                      {masteryLabel[bucket]}
                    </span>
                  </div>
                );
              })}
            </div>

            {filteredWords.length > visibleLimit && (
              <div className="mt-3 text-center">
                <button
                  type="button"
                  onClick={() => setVisibleLimit((v) => v + 80)}
                  className="btn-secondary px-4 py-1.5 text-xs"
                >
                  加载更多词汇（剩余 {(filteredWords.length - visibleLimit).toLocaleString()} 词）
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: FULL CHINESE EXAM & CORE WORDBOOK DOWNLOAD STORE */}
      {activeTab === 'store' && (
        <div className="animate-fade-up space-y-4">
          <div className="surface-card p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-2 text-base font-bold">
                  <CloudDownload className="h-5 w-5 text-brand-500" />
                  国内主流考纲完整词书下载书架
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  全部来自开源社区校对词库，通过边缘节点一键下载并永久保存到本机浏览器 IndexedDB，离线秒开且保留你已有的 FSRS 记忆进度。
                </p>
              </div>
            </div>

            {/* Apple Filter Pills */}
            <div className="mt-4 flex flex-wrap gap-1.5">
              {STORE_GROUPS.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => setStoreGroup(g.id)}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                    storeGroup === g.id
                      ? 'bg-[#0071E3] text-white dark:bg-[#0A84FF]'
                      : 'bg-black/[0.05] text-[#6E6E73] hover:bg-black/[0.08] hover:text-[#1D1D1F] dark:bg-white/[0.09] dark:text-[#98989D] dark:hover:text-white'
                  }`}
                >
                  {g.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
            {filteredStoreItems.map((item) => {
              const localBook = wordbookMap.get(item.id);
              const isFullInstalled = Boolean(localBook && localBook.totalWords >= 200);
              const isStarterOnly = Boolean(localBook && localBook.totalWords < 200);
              const isActive = settings.activeWordbookId === item.id;
              const isDownloadingThis = downloadingId === item.id;

              return (
                <div
                  key={item.id}
                  className={`surface-card flex flex-col justify-between p-5 transition ${
                    isActive
                      ? 'border-[#0071E3] ring-1 ring-[#0071E3]/25 dark:border-[#0A84FF] dark:ring-[#0A84FF]/30'
                      : 'hover:border-black/[0.12] dark:hover:border-white/[0.16]'
                  }`}
                >
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex flex-wrap gap-1">
                        <span className="rounded-md bg-brand-50 px-2 py-0.5 text-[11px] font-bold text-brand-700 dark:bg-brand-950/70 dark:text-brand-300">
                          {item.cefrLevel}
                        </span>
                        {item.tags.map((tag) => (
                          <span
                            key={tag}
                            className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                      <span className="font-mono text-[11px] font-semibold text-slate-500">
                        {isFullInstalled
                          ? `${localBook!.totalWords.toLocaleString()} 词`
                          : item.approxWords}
                      </span>
                    </div>

                    <h3 className="mt-2.5 text-base font-bold">{item.name}</h3>
                    <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                      {item.subtitle}
                    </p>
                  </div>

                  <div className="mt-4 space-y-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                    {isDownloadingThis ? (
                      <div className="flex items-center gap-2 rounded-xl bg-brand-50 px-3 py-2 text-xs font-semibold text-brand-700 dark:bg-brand-950/60 dark:text-brand-300">
                        <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                        <span className="truncate">{downloadStage}</span>
                      </div>
                    ) : isFullInstalled ? (
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                          <Check className="h-4 w-4" />
                          已离线缓存完整版
                        </span>
                        {isActive ? (
                          <button
                            type="button"
                            onClick={() => navigate('study')}
                            className="btn-primary px-3 py-1.5 text-xs"
                          >
                            去背词 →
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              updateSettings({ activeWordbookId: item.id });
                              showToast(`已切换为「${item.name}」`, 'success');
                            }}
                            className="btn-secondary px-3 py-1.5 text-xs"
                          >
                            设为当前词书
                          </button>
                        )}
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={Boolean(downloadingId)}
                        onClick={() => void handleDownloadCloudBook(item.id, true)}
                        className="btn-primary w-full py-2 text-xs"
                      >
                        <Download className="h-3.5 w-3.5" />
                        {isStarterOnly
                          ? `升级为完整版（${item.approxWords}）并切换`
                          : `一键下载离线词书（${item.approxWords}）`}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 3: WEAK / LEECH WORDS */}
      {activeTab === 'weak' && (
        <div className="space-y-4">
          <div className="surface-card p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-2 text-base font-bold">
                  <AlertTriangle className="h-4 w-4 text-rose-500" />
                  薄弱词专项突击本
                </h2>
                <p className="text-xs text-slate-500">
                  系统会自动收录背词中当场强化卡壳、复习再次遗忘，或在拼写与语法测验中出错的词，并在 FSRS 复习和语境短文中优先复现；连续记住后会自动移出。
                </p>
              </div>
              {weakWordsList.length > 0 && (
                <button
                  type="button"
                  onClick={() => openSpellingWithSource('weak')}
                  className="btn-primary px-3.5 py-2 text-xs"
                >
                  去拼写特训专攻薄弱词 →
                </button>
              )}
            </div>

            {weakWordsList.length === 0 ? (
              <div className="py-12 text-center text-sm text-slate-400">
                目前没有薄弱词记录，继续保持这份记忆状态！
              </div>
            ) : (
              <div className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
                {weakWordsList.map(({ progress, word }) => {
                  const displayWord = word?.word ?? progress.wordKey;
                  return (
                    <div key={progress.wordKey} className="flex items-center justify-between py-3">
                      <div className="flex items-center gap-3">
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
                          className="rounded-lg p-1.5 text-brand-600 hover:bg-brand-50 dark:hover:bg-brand-950/60"
                        >
                          <Volume2 className="h-4 w-4" />
                        </button>
                        <div>
                          <div className="font-bold">{displayWord}</div>
                          <div className="text-xs text-slate-500">
                            {word
                              ? word.meanings.map((m) => `${m.pos}${m.zh}`).join('；')
                              : '跨设备同步词条（下载所属词书后显示完整释义）'}
                          </div>
                        </div>
                      </div>
                      <div className="text-right text-xs">
                        <span className="rounded-full bg-rose-100 px-2.5 py-0.5 font-semibold text-rose-700 dark:bg-rose-950/70 dark:text-rose-300">
                          薄弱指数 {progress.weakScore}
                        </span>
                        <div className="mt-1 text-[11px] text-slate-400">
                          {progress.fsrsCard.lapses > 0
                            ? `复习遗忘 ${progress.fsrsCard.lapses} 次`
                            : '强化 / 测验卡壳'}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {watchingWordsList.length > 0 && (
            <div className="surface-card overflow-hidden">
              <button
                type="button"
                onClick={() => setShowWatchingWords((v) => !v)}
                className="flex w-full items-center justify-between gap-3 p-5 text-left transition hover:bg-black/[0.015] dark:hover:bg-white/[0.02]"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Clock className="h-4 w-4 shrink-0 text-[#FF9500] dark:text-[#FF9F0A]" />
                    <span className="text-sm font-bold text-[#1D1D1F] dark:text-white">
                      近期不认识 · 巩固观察中
                    </span>
                    <span className="rounded-full bg-[#FF9500]/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#B25E00] dark:bg-[#FF9F0A]/20 dark:text-[#FFB340]">
                      {watchingWordsList.length} 词
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-[#86868B]">
                    首次点过「不认识」的近期生词（暂不计入首页红字）；下次复习或测验再错会自动升级进上方薄弱词，也可手动加入。
                  </p>
                </div>
                <ChevronDown
                  className={`h-4 w-4 shrink-0 text-[#86868B] transition-transform duration-200 ${
                    showWatchingWords ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {showWatchingWords && (
                <div className="animate-fade-up border-t border-black/[0.06] px-5 pb-4 dark:border-white/[0.08]">
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {watchingWordsList.map(({ progress, word }) => {
                      const displayWord = word?.word ?? progress.wordKey;
                      return (
                        <div
                          key={progress.wordKey}
                          className="flex items-center justify-between gap-3 py-3"
                        >
                          <div className="flex min-w-0 items-center gap-3">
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
                              className="shrink-0 rounded-lg p-1.5 text-brand-600 hover:bg-brand-50 dark:hover:bg-brand-950/60"
                            >
                              <Volume2 className="h-4 w-4" />
                            </button>
                            <div className="min-w-0">
                              <div className="font-bold">{displayWord}</div>
                              <div className="truncate text-xs text-slate-500">
                                {word
                                  ? word.meanings.map((m) => `${m.pos}${m.zh}`).join('；')
                                  : '跨设备同步词条（下载所属词书后显示完整释义）'}
                              </div>
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-2 text-xs">
                            <span className="rounded-full bg-[#FF9500]/10 px-2.5 py-0.5 font-medium text-[#B25E00] dark:bg-[#FF9F0A]/15 dark:text-[#FFB340]">
                              待巩固 {progress.weakScore}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                void recordWeaknessFromDrills([progress.wordKey], 1.5).then(() => {
                                  showToast(`已将「${displayWord}」加入重点薄弱词`, 'info');
                                });
                              }}
                              className="rounded-full border border-black/[0.08] bg-white px-2.5 py-1 text-[11px] font-medium text-[#6E6E73] transition hover:border-[#FF3B30]/40 hover:text-[#D70015] dark:border-white/[0.1] dark:bg-[#2C2C2E] dark:text-[#98989D] dark:hover:text-[#FF6961]"
                            >
                              标为薄弱
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: CUSTOM IMPORT */}
      {activeTab === 'import' && (
        <div className="surface-card space-y-4 p-5 sm:p-6">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold">
              <Upload className="h-4 w-4 text-brand-500" />
              导入自定义词单（CSV / TXT / JSON）
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              支持直接粘贴纯英文单词列表（每行一个词），或 <code>单词, 词性, 中文释义</code> 格式。
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="space-y-1 sm:col-span-2">
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                词单名称
              </span>
              <input
                type="text"
                value={importName}
                onChange={(e) => setImportName(e.target.value)}
                placeholder="例如：本周外刊生词本 / 面试高频词"
                className="input-field"
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                目标难度
              </span>
              <select
                value={importCefr}
                onChange={(e) => setImportCefr(e.target.value as CefrLevel)}
                className="input-field"
              >
                <option value="A2">A2 基础</option>
                <option value="B1">B1 中级</option>
                <option value="B2">B2 进阶</option>
                <option value="C1">C1 学术</option>
              </select>
            </label>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                粘贴单词文本或上传文件
              </span>
              <label className="cursor-pointer text-xs font-semibold text-brand-600 hover:underline dark:text-brand-400">
                选择本地文件 (.txt/.csv/.json)
                <input
                  type="file"
                  accept=".txt,.csv,.json"
                  onChange={(e) => void handleFileUpload(e)}
                  className="hidden"
                />
              </label>
            </div>
            <textarea
              rows={7}
              value={importRawText}
              onChange={(e) => setImportRawText(e.target.value)}
              placeholder={`resilient, adj., 有韧性的；能迅速恢复的\npragmatic, adj., 务实的\nubiquitous\nalleviate`}
              className="input-field font-mono text-xs"
            />
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            <input
              type="checkbox"
              checked={enrichOnImport}
              onChange={(e) => setEnrichOnImport(e.target.checked)}
              className="rounded border-slate-300 text-brand-600"
            />
            <span>
              使用 AI 自动补全缺失的音标、释义、例句与词根助记（单次最多补全前 25 个缺失词）
            </span>
          </label>

          <button
            type="button"
            disabled={importing}
            onClick={() => void handleCreateImportBook()}
            className="btn-primary"
          >
            {importing ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                正在解析并保存词单…
              </>
            ) : (
              <>
                <Plus className="h-4 w-4" />
                保存并开始学习该词单
              </>
            )}
          </button>
        </div>
      )}

      {/* TAB 5: AI TOPIC WORDBOOK GENERATOR */}
      {activeTab === 'ai_gen' && (
        <div className="surface-card space-y-4 p-5 sm:p-6">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold">
              <Feather className="h-4 w-4 text-neutral-500" strokeWidth={1.75} />
              按主题生成专属词单
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              输入任意你感兴趣的主题或工作场景，大模型直接为你生成带音标、双语例句、高频搭配和词根助记的专属词书。
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {[
              '程序员技术文档高频词',
              '外企全英文面试核心表达',
              '海外自由行酒店与机场实战',
              '经济学人科技评论核心词',
            ].map((sample) => (
              <button
                key={sample}
                type="button"
                onClick={() => setAiTopic(sample)}
                className="rounded-full border border-slate-200 bg-paper-50 px-3 py-1 text-xs text-slate-600 hover:border-brand-400 hover:text-brand-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
              >
                {sample}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <label className="space-y-1 sm:col-span-2">
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                场景 / 主题描述
              </span>
              <input
                type="text"
                value={aiTopic}
                onChange={(e) => setAiTopic(e.target.value)}
                placeholder="例如：跨境电商商务邮件高频词"
                className="input-field"
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                生成词数
              </span>
              <select
                value={aiCount}
                onChange={(e) => setAiCount(Number(e.target.value))}
                className="input-field"
              >
                <option value={12}>12 词（快速精学）</option>
                <option value={20}>20 词（推荐）</option>
                <option value={30}>30 词（深度专题）</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                难度级别
              </span>
              <select
                value={aiCefr}
                onChange={(e) => setAiCefr(e.target.value as CefrLevel)}
                className="input-field"
              >
                <option value="A2">A2 基础</option>
                <option value="B1">B1 四级/日常</option>
                <option value="B2">B2 六级/雅思</option>
                <option value="C1">C1 托福/专业</option>
              </select>
            </label>
          </div>

          <button
            type="button"
            disabled={aiGenerating}
            onClick={() => void handleAiGenerateWordbook()}
            className="btn-primary"
          >
            {aiGenerating ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                AI 正在编写专属词书（含例句与词根助记）…
              </>
            ) : (
              <>
                <Feather className="h-4 w-4" strokeWidth={1.75} />
                生成专属词书
              </>
            )}
          </button>
        </div>
      )}
    </div>
  );
}
