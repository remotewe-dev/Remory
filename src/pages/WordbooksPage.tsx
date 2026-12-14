import { useEffect, useMemo, useState, type ChangeEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertTriangle,
  BookMarked,
  Check,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
} from 'lucide-react';
import { enrichWordBatch, generateTopicWordbook } from '../ai/client';
import { db } from '../db/schema';
import {
  createCustomWordbook,
  deleteCustomWordbook,
  ensureWordbookLoaded,
  parseCustomWordText,
} from '../db/seed';
import { playWordAudio } from '../engine/audio';
import { classifyMastery } from '../engine/fsrs';
import { useAppStore, useSettingsStore } from '../store/useSettingsStore';
import type { CefrLevel, RawWordSeedItem, Wordbook } from '../types';

type PanelTab = 'catalog' | 'weak' | 'import' | 'ai_gen';

export function WordbooksPage() {
  const { settings, updateSettings } = useSettingsStore();
  const { navigate, showToast } = useAppStore();

  const [activeTab, setActiveTab] = useState<PanelTab>('catalog');
  const [searchQuery, setSearchQuery] = useState('');
  const [loadingBookId, setLoadingBookId] = useState<string | null>(null);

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
  }, [settings.activeWordbookId]);

  const progressMap = useMemo(
    () => new Map(allProgress.map((p) => [p.wordKey, p])),
    [allProgress]
  );

  const weakWordsList = useMemo(() => {
    const byKey = new Map(allWords.map((w) => [w.wordKey, w]));
    return allProgress
      .filter((p) => p.isLeech || p.weakScore >= 1.5)
      .sort((a, b) => b.weakScore - a.weakScore)
      .map((p) => ({
        progress: p,
        word: byKey.get(p.wordKey),
      }))
      .filter((item) => Boolean(item.word));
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

  const handleDeleteBook = async (book: Wordbook) => {
    if (book.isBuiltin) return;
    await deleteCustomWordbook(book.id);
    if (settings.activeWordbookId === book.id) {
      updateSettings({ activeWordbookId: 'oxford-3000' });
    }
    showToast(`已删除自定义词单「${book.name}」`, 'info');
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
        if (!settings.ai.apiKey.trim()) {
          showToast('开启 AI 自动补全需要先在「设置」中配置 API Key', 'error');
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
    if (!settings.ai.apiKey.trim()) {
      showToast('请先在「设置」中配置大模型 API Key', 'error');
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
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold">
            <BookMarked className="h-5 w-5 text-brand-500" />
            词库中心与薄弱词本
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            内置四六级、雅思、托福与日常高频词书，支持导入自定义词单或让 AI 按场景定制专属词书
          </p>
        </div>

        <div className="inline-flex flex-wrap rounded-xl border border-slate-200 bg-white p-1 dark:border-slate-800 dark:bg-slate-900">
          {(
            [
              { id: 'catalog', label: '全部词书' },
              { id: 'weak', label: `薄弱词本 (${weakWordsList.length})` },
              { id: 'import', label: '导入词单' },
              { id: 'ai_gen', label: 'AI 定制词单' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                activeTab === t.id
                  ? 'bg-brand-600 text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1: WORDBOOK CATALOG + CURRENT BOOK BROWSER */}
      {activeTab === 'catalog' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {wordbooks.map((book) => {
              const isActive = book.id === settings.activeWordbookId;
              const isLoading = loadingBookId === book.id;
              return (
                <div
                  key={book.id}
                  className={`surface-card flex flex-col justify-between p-4 transition ${
                    isActive
                      ? 'border-brand-500 ring-2 ring-brand-500/20'
                      : 'hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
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
                      {!book.isBuiltin && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteBook(book)}
                          className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
                          title="删除词单"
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

                  <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 dark:border-slate-800">
                    <span className="text-xs font-medium text-slate-500">
                      共 {book.totalWords} 词
                    </span>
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
                        className="btn-secondary px-3 py-1.5 text-xs"
                      >
                        {isLoading ? '加载中…' : '切换为当前'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Current Wordbook Vocabulary Browser */}
          <div className="surface-card p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-sm font-bold">
                当前词书词汇预览（{filteredWords.length} / {activeBookWords.length}）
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
              {filteredWords.map((w) => {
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
                          {prog?.isLeech && (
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
          </div>
        </div>
      )}

      {/* TAB 2: WEAK / LEECH WORDS */}
      {activeTab === 'weak' && (
        <div className="surface-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-base font-bold">
                <AlertTriangle className="h-4 w-4 text-rose-500" />
                薄弱词专项突击本
              </h2>
              <p className="text-xs text-slate-500">
                系统会自动追踪你点过「忘记/模糊」以及在语法微测中答错的词，并在 FSRS 复习和 AI 短文中优先安排复现。
              </p>
            </div>
            {weakWordsList.length > 0 && (
              <button
                type="button"
                onClick={() => navigate('autoplay')}
                className="btn-primary px-3.5 py-2 text-xs"
              >
                去磨耳朵专听薄弱词 →
              </button>
            )}
          </div>

          {weakWordsList.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-400">
              目前没有薄弱词记录，继续保持这份记忆状态！
            </div>
          ) : (
            <div className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
              {weakWordsList.map(({ progress, word }) =>
                word ? (
                  <div key={progress.wordKey} className="flex items-center justify-between py-3">
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() =>
                          void playWordAudio({
                            word: word.word,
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
                        <div className="font-bold">{word.word}</div>
                        <div className="text-xs text-slate-500">
                          {word.meanings.map((m) => `${m.pos}${m.zh}`).join('；')}
                        </div>
                      </div>
                    </div>
                    <div className="text-right text-xs">
                      <span className="rounded-full bg-rose-100 px-2.5 py-0.5 font-semibold text-rose-700 dark:bg-rose-950/70 dark:text-rose-300">
                        薄弱指数 {progress.weakScore}
                      </span>
                      <div className="mt-1 text-[11px] text-slate-400">
                        遗忘 {progress.fsrsCard.lapses} 次
                      </div>
                    </div>
                  </div>
                ) : null
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: CUSTOM IMPORT */}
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

      {/* TAB 4: AI TOPIC WORDBOOK GENERATOR */}
      {activeTab === 'ai_gen' && (
        <div className="surface-card space-y-4 p-5 sm:p-6">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold">
              <Sparkles className="h-4 w-4 text-brand-500" />
              AI 主题词单生成器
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
                <Sparkles className="h-4 w-4" />
                立即生成专属词书
              </>
            )}
          </button>
        </div>
      )}
    </div>
  );
}
