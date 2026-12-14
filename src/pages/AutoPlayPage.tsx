import { useEffect, useRef, useState } from 'react';
import {
  Clock,
  Headphones,
  Pause,
  Play,
  Repeat,
  Shuffle,
  SkipBack,
  SkipForward,
  Smartphone,
  Volume2,
} from 'lucide-react';
import { db } from '../db/schema';
import { ensureWordbookLoaded } from '../db/seed';
import {
  acquireWakeLock,
  playSentenceAudio,
  playWordAudio,
  releaseWakeLock,
  speakWithWebSpeech,
  stopAllAudio,
} from '../engine/audio';
import { useAppStore, useSettingsStore } from '../store/useSettingsStore';
import type { WordItem } from '../types';
import { getLocalDateKey } from '../utils/date';

type SourceKind = 'today' | 'weak' | 'book';
type PlayStage = 'idle' | 'word' | 'pause' | 'meaning' | 'example';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => globalThis.setTimeout(resolve, ms));
}

export function AutoPlayPage() {
  const { settings, updateSettings } = useSettingsStore();
  const { showToast } = useAppStore();

  const [source, setSource] = useState<SourceKind>('today');
  const [playlist, setPlaylist] = useState<WordItem[]>([]);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [stage, setStage] = useState<PlayStage>('idle');
  const [wordRepeats, setWordRepeats] = useState(2);
  const [thinkPauseSec, setThinkPauseSec] = useState(1.5);
  const [speakChinese, setSpeakChinese] = useState(true);
  const [speakExample, setSpeakExample] = useState(true);
  const [loopList, setLoopList] = useState(true);
  const [sleepMinutes, setSleepMinutes] = useState<number>(0);
  const [remainingSec, setRemainingSec] = useState<number>(0);
  const [wakeLocked, setWakeLocked] = useState(false);

  const playTokenRef = useRef(0);

  useEffect(() => {
    let active = true;
    const load = async () => {
      await ensureWordbookLoaded(settings.activeWordbookId);
      const bookWords = await db.words
        .where('wordbookId')
        .equals(settings.activeWordbookId)
        .sortBy('frequencyRank');
      const byKey = new Map(bookWords.map((w) => [w.wordKey, w]));

      let list: WordItem[] = [];
      if (source === 'today') {
        const log = await db.dailyLogs.get(getLocalDateKey());
        const keys = Array.from(
          new Set([
            ...(log?.weakWords ?? []),
            ...(log?.newLearnedWords ?? []),
            ...(log?.reviewedWords ?? []),
          ])
        );
        for (const k of keys) {
          const found = byKey.get(k) ?? (await db.words.where('wordKey').equals(k).first());
          if (found) list.push(found);
        }
        if (list.length === 0) {
          list = bookWords.slice(0, settings.dailyNewWords);
        }
      } else if (source === 'weak') {
        const weakProgress = await db.userWordProgress
          .filter((p) => p.isLeech || p.weakScore >= 1.5)
          .toArray();
        for (const p of weakProgress) {
          const found =
            byKey.get(p.wordKey) ?? (await db.words.where('wordKey').equals(p.wordKey).first());
          if (found) list.push(found);
        }
      } else {
        list = bookWords.slice(0, 120);
      }

      if (active) {
        setIsPlaying(false);
        playTokenRef.current += 1;
        stopAllAudio();
        setPlaylist(list);
        setCurrentIdx(0);
        setStage('idle');
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [source, settings.activeWordbookId, settings.dailyNewWords]);

  useEffect(() => {
    if (!isPlaying || sleepMinutes <= 0) {
      setRemainingSec(0);
      return;
    }
    setRemainingSec(sleepMinutes * 60);
    const interval = globalThis.setInterval(() => {
      setRemainingSec((sec) => {
        if (sec <= 1) {
          globalThis.clearInterval(interval);
          setIsPlaying(false);
          playTokenRef.current += 1;
          stopAllAudio();
          showToast('定时关闭已触发，播放已暂停', 'info');
          return 0;
        }
        return sec - 1;
      });
    }, 1000);
    return () => globalThis.clearInterval(interval);
  }, [isPlaying, sleepMinutes, showToast]);

  useEffect(() => {
    if (!isPlaying || playlist.length === 0) {
      setStage('idle');
      void releaseWakeLock().then(() => setWakeLocked(false));
      return;
    }

    const token = ++playTokenRef.current;
    void acquireWakeLock().then((ok) => setWakeLocked(ok));

    const runLoop = async () => {
      let idx = currentIdx;
      while (playTokenRef.current === token && idx < playlist.length) {
        setCurrentIdx(idx);
        const item = playlist[idx];

        setStage('word');
        for (let r = 0; r < wordRepeats; r += 1) {
          if (playTokenRef.current !== token) return;
          await playWordAudio({
            word: item.word,
            accent: settings.accent,
            rate: settings.speechRate,
            cloudTts: settings.cloudTts,
          });
          if (r < wordRepeats - 1) await sleep(650);
        }

        if (playTokenRef.current !== token) return;
        setStage('pause');
        await sleep(thinkPauseSec * 1000);

        if (speakChinese && playTokenRef.current === token) {
          setStage('meaning');
          const zhText = item.meanings
            .slice(0, 2)
            .map((m) => m.zh)
            .join('，');
          await speakWithWebSpeech(zhText, { lang: 'zh', rate: 1.05 });
          await sleep(450);
        }

        if (speakExample && item.examples[0]?.en && playTokenRef.current === token) {
          setStage('example');
          await playSentenceAudio({
            text: item.examples[0].en,
            accent: settings.accent,
            rate: settings.speechRate,
            cloudTts: settings.cloudTts,
          });
          await sleep(600);
        }

        if (playTokenRef.current !== token) return;
        if (idx + 1 < playlist.length) {
          idx += 1;
        } else if (loopList) {
          idx = 0;
        } else {
          setIsPlaying(false);
          setStage('idle');
          return;
        }
      }
    };

    void runLoop();

    return () => {
      playTokenRef.current += 1;
      stopAllAudio();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying]);

  useEffect(() => {
    return () => {
      playTokenRef.current += 1;
      stopAllAudio();
      void releaseWakeLock();
    };
  }, []);

  const currentWord = playlist[currentIdx];

  const handleTogglePlay = () => {
    if (playlist.length === 0) {
      showToast('当前列表暂无单词可播放', 'error');
      return;
    }
    if (isPlaying) {
      playTokenRef.current += 1;
      stopAllAudio();
      setIsPlaying(false);
    } else {
      setIsPlaying(true);
    }
  };

  const handleJump = (nextIndex: number) => {
    if (playlist.length === 0) return;
    const wrapped = (nextIndex + playlist.length) % playlist.length;
    setCurrentIdx(wrapped);
    if (isPlaying) {
      playTokenRef.current += 1;
      stopAllAudio();
      setIsPlaying(false);
      globalThis.setTimeout(() => setIsPlaying(true), 60);
    }
  };

  const handleShuffle = () => {
    const shuffled = [...playlist].sort(() => Math.random() - 0.5);
    setPlaylist(shuffled);
    setCurrentIdx(0);
    showToast('已打乱播放顺序', 'info');
  };

  const stageLabel: Record<PlayStage, string> = {
    idle: '已暂停',
    word: '朗读单词',
    pause: '停顿回忆',
    meaning: '中文释义',
    example: '例句朗读',
  };

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight">
            <Headphones className="h-5 w-5 text-neutral-600 dark:text-neutral-300" strokeWidth={1.75} />
            磨耳朵
          </h1>
          <p className="mt-0.5 text-xs text-neutral-400">
            自动轮播发音、停顿回忆、释义与例句，适合通勤或睡前听背
          </p>
        </div>

        <div className="inline-flex rounded-xl border border-neutral-200/80 bg-paper-100/80 p-0.5 dark:border-neutral-800 dark:bg-neutral-900">
          {(
            [
              { id: 'today', label: '今日词单' },
              { id: 'weak', label: '薄弱词' },
              { id: 'book', label: '当前词书' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSource(tab.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                source === tab.id
                  ? 'bg-white text-neutral-950 shadow-sm dark:bg-neutral-800 dark:text-white'
                  : 'text-neutral-500 hover:text-neutral-900 dark:text-neutral-400'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Minimal Audio Player Card */}
      <div className="surface-card overflow-hidden p-6 sm:p-8">
        <div className="flex items-center justify-between text-xs text-neutral-400">
          <span className="inline-flex items-center gap-1.5 font-medium text-neutral-600 dark:text-neutral-300">
            <Volume2 className={`h-3.5 w-3.5 ${isPlaying ? 'animate-pulse-soft' : ''}`} />
            {stageLabel[stage]}
          </span>
          <div className="flex items-center gap-2.5">
            {wakeLocked && (
              <span className="inline-flex items-center gap-1 text-[11px] text-neutral-500">
                <Smartphone className="h-3 w-3" />
                防息屏
              </span>
            )}
            {remainingSec > 0 && (
              <span className="inline-flex items-center gap-1 font-mono text-[11px]">
                <Clock className="h-3 w-3" />
                {Math.floor(remainingSec / 60)}:{String(remainingSec % 60).padStart(2, '0')}
              </span>
            )}
          </div>
        </div>

        {currentWord ? (
          <div className="my-8 text-center">
            <div className="font-mono text-xs text-neutral-400">
              {currentIdx + 1} / {playlist.length}
            </div>
            <h2 className="mt-2 text-4xl font-bold tracking-tight text-neutral-950 dark:text-white">
              {currentWord.word}
            </h2>
            <p className="mt-1 font-mono text-sm text-neutral-400">
              {settings.accent === 'uk'
                ? currentWord.phoneticUk || currentWord.phoneticUs
                : currentWord.phoneticUs || currentWord.phoneticUk}
            </p>
            <p className="mt-4 text-base font-medium text-neutral-800 dark:text-neutral-200">
              {currentWord.meanings
                .map((m) => `${m.pos ? `${m.pos} ` : ''}${m.zh}`)
                .join('；')}
            </p>
            {currentWord.examples[0] && (
              <div className="surface-subtle mx-auto mt-5 max-w-xl p-3.5">
                <p className="font-serif text-sm text-neutral-700 dark:text-neutral-200">
                  {currentWord.examples[0].en}
                </p>
                <p className="mt-1 text-xs text-neutral-400">
                  {currentWord.examples[0].zh}
                </p>
              </div>
            )}
          </div>
        ) : (
          <div className="my-12 text-center text-sm text-neutral-400">
            {source === 'weak' ? '目前没有薄弱词记录。' : '暂无单词数据'}
          </div>
        )}

        {/* Controls */}
        <div className="flex items-center justify-center gap-4">
          <button
            type="button"
            onClick={handleShuffle}
            className="rounded-xl p-2.5 text-neutral-400 transition hover:bg-neutral-100 hover:text-neutral-900 dark:hover:bg-neutral-800 dark:hover:text-white"
            title="随机打乱"
          >
            <Shuffle className="h-4 w-4" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            onClick={() => handleJump(currentIdx - 1)}
            className="rounded-xl p-2.5 text-neutral-700 transition hover:bg-neutral-100 dark:text-neutral-200 dark:hover:bg-neutral-800"
            title="上一个"
          >
            <SkipBack className="h-5 w-5" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            onClick={handleTogglePlay}
            className="flex h-14 w-14 items-center justify-center rounded-full bg-neutral-900 text-white transition hover:bg-neutral-800 active:scale-95 dark:bg-neutral-100 dark:text-neutral-950 dark:hover:bg-white"
          >
            {isPlaying ? <Pause className="h-5 w-5" /> : <Play className="ml-0.5 h-5 w-5" />}
          </button>
          <button
            type="button"
            onClick={() => handleJump(currentIdx + 1)}
            className="rounded-xl p-2.5 text-neutral-700 transition hover:bg-neutral-100 dark:text-neutral-200 dark:hover:bg-neutral-800"
            title="下一个"
          >
            <SkipForward className="h-5 w-5" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            onClick={() => setLoopList((v) => !v)}
            className={`rounded-xl p-2.5 transition ${
              loopList
                ? 'bg-neutral-100 text-neutral-950 dark:bg-neutral-800 dark:text-white'
                : 'text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800'
            }`}
            title="列表循环"
          >
            <Repeat className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        {/* Rhythm Controls */}
        <div className="mt-7 grid grid-cols-2 gap-3 border-t border-neutral-100 pt-5 text-xs dark:border-neutral-800/80 sm:grid-cols-4">
          <label className="space-y-1">
            <span className="text-neutral-400">英文遍数</span>
            <select
              value={wordRepeats}
              onChange={(e) => setWordRepeats(Number(e.target.value))}
              className="input-field py-1.5 text-xs"
            >
              <option value={1}>1 遍</option>
              <option value={2}>2 遍</option>
              <option value={3}>3 遍</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-neutral-400">回忆停顿</span>
            <select
              value={thinkPauseSec}
              onChange={(e) => setThinkPauseSec(Number(e.target.value))}
              className="input-field py-1.5 text-xs"
            >
              <option value={0.8}>0.8 秒</option>
              <option value={1.5}>1.5 秒</option>
              <option value={2.5}>2.5 秒</option>
              <option value={4}>4 秒</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-neutral-400">语速</span>
            <select
              value={settings.speechRate}
              onChange={(e) => updateSettings({ speechRate: Number(e.target.value) })}
              className="input-field py-1.5 text-xs"
            >
              <option value={0.75}>0.75x</option>
              <option value={0.9}>0.9x</option>
              <option value={1}>1.0x</option>
              <option value={1.15}>1.15x</option>
              <option value={1.25}>1.25x</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-neutral-400">定时关闭</span>
            <select
              value={sleepMinutes}
              onChange={(e) => setSleepMinutes(Number(e.target.value))}
              className="input-field py-1.5 text-xs"
            >
              <option value={0}>不限时</option>
              <option value={10}>10 分钟</option>
              <option value={20}>20 分钟</option>
              <option value={30}>30 分钟</option>
            </select>
          </label>
        </div>

        <div className="mt-3.5 flex flex-wrap gap-5 text-xs text-neutral-500 dark:text-neutral-400">
          <label className="inline-flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={speakChinese}
              onChange={(e) => setSpeakChinese(e.target.checked)}
              className="rounded border-neutral-300 accent-neutral-900 dark:accent-neutral-100"
            />
            朗读中文释义
          </label>
          <label className="inline-flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={speakExample}
              onChange={(e) => setSpeakExample(e.target.checked)}
              className="rounded border-neutral-300 accent-neutral-900 dark:accent-neutral-100"
            />
            朗读英文例句
          </label>
        </div>
      </div>

      {/* Queue List */}
      {playlist.length > 0 && (
        <div className="surface-card p-4">
          <div className="mb-2.5 flex items-center justify-between px-2">
            <h3 className="text-xs font-semibold text-neutral-500">
              播放清单（{playlist.length} 词）
            </h3>
            <span className="text-[11px] text-neutral-400">点击跳转</span>
          </div>
          <div className="max-h-72 divide-y divide-neutral-100 overflow-y-auto dark:divide-neutral-800/70">
            {playlist.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                onClick={() => handleJump(idx)}
                className={`flex w-full items-center justify-between px-3 py-2.5 text-left transition ${
                  idx === currentIdx
                    ? 'rounded-xl bg-neutral-100 text-neutral-950 dark:bg-neutral-800 dark:text-white'
                    : 'hover:bg-paper-50 dark:hover:bg-neutral-900/50'
                }`}
              >
                <div className="flex items-center gap-3">
                  <span className="w-6 font-mono text-[11px] text-neutral-400">{idx + 1}</span>
                  <span className="text-sm font-semibold">{item.word}</span>
                </div>
                <span className="max-w-[55%] truncate text-xs text-neutral-400">
                  {item.meanings.map((m) => m.zh).join('；')}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
