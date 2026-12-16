import { useEffect, useState, type ChangeEvent } from 'react';
import {
  Bell,
  CalendarPlus,
  CheckCircle2,
  Cloud,
  Copy,
  Cpu,
  Database,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sun,
  Monitor,
  Trash2,
  Upload,
  Volume2,
  Wifi,
} from 'lucide-react';
import { testAiConnection } from '../ai/client';
import { AI_PROVIDER_PRESETS } from '../ai/presets';
import { exportBackupData, importBackupData } from '../db/backup';
import { playWordAudio } from '../engine/audio';
import {
  clearCloudVault,
  generateSyncPassphrase,
  pingCloudSyncServer,
  syncNow,
} from '../engine/cloudSync';
import { computeRatioReviewCap, useAppStore, useSettingsStore } from '../store/useSettingsStore';
import type { AiProviderId, StudyMixMode, ThemeMode } from '../types';
import { generateDailyReminderIcs, getLocalDateKey } from '../utils/date';

export function SettingsPage() {
  const {
    settings,
    updateSettings,
    updateAiConfig,
    updateCloudTts,
    updateCloudSync,
    mergeImportedSettings,
  } = useSettingsStore();
  const { showToast, syncStatus, syncError } = useAppStore();

  const [showApiKey, setShowApiKey] = useState(false);
  const [testingAi, setTestingAi] = useState(false);
  const [showSyncPassphrase, setShowSyncPassphrase] = useState(false);
  const [testingSync, setTestingSync] = useState(false);
  const [syncPingResult, setSyncPingResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [showSyncAdvanced, setShowSyncAdvanced] = useState(false);
  const [confirmClearCloud, setConfirmClearCloud] = useState(false);
  const [newWordsDraft, setNewWordsDraft] = useState(String(settings.dailyNewWords));
  const [reviewCapDraft, setReviewCapDraft] = useState(String(settings.dailyReviewCap));

  useEffect(() => {
    setNewWordsDraft(String(settings.dailyNewWords));
  }, [settings.dailyNewWords]);

  useEffect(() => {
    setReviewCapDraft(String(settings.dailyReviewCap));
  }, [settings.dailyReviewCap]);

  const reviewCapMode = settings.reviewCapMode ?? 'ratio';
  const reviewRatio = settings.reviewToNewRatio ?? 5;
  const estDailyMinutes = Math.max(
    3,
    Math.round((settings.dailyNewWords * 16 + settings.dailyReviewCap * 6) / 60)
  );

  const commitNewWordsDraft = () => {
    const parsed = Number.parseInt(newWordsDraft, 10);
    if (!Number.isFinite(parsed) || parsed < 1) {
      setNewWordsDraft(String(settings.dailyNewWords));
      return;
    }
    const clamped = Math.max(1, Math.min(300, parsed));
    setNewWordsDraft(String(clamped));
    updateSettings({ dailyNewWords: clamped });
  };

  const commitReviewCapDraft = () => {
    const parsed = Number.parseInt(reviewCapDraft, 10);
    if (!Number.isFinite(parsed) || parsed < 0) {
      setReviewCapDraft(String(settings.dailyReviewCap));
      return;
    }
    const clamped = Math.max(0, Math.min(1000, parsed));
    setReviewCapDraft(String(clamped));
    updateSettings({ reviewCapMode: 'custom', dailyReviewCap: clamped });
  };
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [showCloudTts, setShowCloudTts] = useState(settings.cloudTts.enabled);
  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge');

  const activePreset =
    AI_PROVIDER_PRESETS.find((p) => p.id === settings.ai.providerId) ?? AI_PROVIDER_PRESETS[0];

  const handleSelectPreset = (providerId: AiProviderId) => {
    const preset = AI_PROVIDER_PRESETS.find((p) => p.id === providerId);
    if (!preset) return;
    updateAiConfig({
      providerId,
      baseUrl: preset.id === 'custom' ? settings.ai.baseUrl : preset.baseUrl,
      model: preset.id === 'custom' ? settings.ai.model : preset.defaultModel,
    });
    setTestResult(null);
  };

  const handleTestAi = async () => {
    setTestingAi(true);
    setTestResult(null);
    try {
      const res = await testAiConnection(settings.ai);
      setTestResult({
        ok: true,
        message: `连接成功！耗时 ${res.latencyMs}ms，JSON 输出正常（${res.preview}）`,
      });
      showToast('大模型 API 连通性测试通过！', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '连接失败';
      setTestResult({ ok: false, message: msg });
      showToast(msg, 'error');
    } finally {
      setTestingAi(false);
    }
  };

  const handleExportBackup = async () => {
    try {
      const payload = await exportBackupData(settings);
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `remory-backup-${getLocalDateKey()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('学习记录 JSON 备份已导出（已自动剔除 API Key）', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导出失败', 'error');
    }
  };

  const handleImportBackup = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const summary = await importBackupData(text, importMode);
      if (summary.safeSettings) {
        mergeImportedSettings(summary.safeSettings);
      }
      showToast(
        `导入成功：恢复 ${summary.progressCount} 条词汇进度、${summary.dailyLogCount} 天打卡与 ${summary.sessionCount} 篇短文！`,
        'success'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导入备份失败', 'error');
    } finally {
      e.target.value = '';
    }
  };

  const handleDownloadIcs = () => {
    const ics = generateDailyReminderIcs(settings.reminderTime);
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'remory-daily-study.ics';
    a.click();
    URL.revokeObjectURL(url);
    showToast('已下载每日循环日历提醒 (.ics)，双击导入手机或电脑日历即可生效！', 'success');
  };

  const handleToggleBrowserNotify = async (enabled: boolean) => {
    if (!enabled) {
      updateSettings({ browserNotifications: false });
      return;
    }
    if (typeof window === 'undefined' || !('Notification' in window)) {
      showToast('当前浏览器不支持桌面通知，建议使用下方的 .ics 日历提醒', 'error');
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      updateSettings({ browserNotifications: true });
      showToast('浏览器通知权限已开启', 'success');
    } else {
      showToast('未获得浏览器通知权限，请改用 .ics 日历提醒', 'error');
    }
  };

  const cloudSync = settings.cloudSync;

  const formatSyncTime = (ts?: number): string => {
    if (!ts) return '尚未同步';
    const d = new Date(ts);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  };

  const handleGeneratePassphrase = () => {
    const next = generateSyncPassphrase();
    updateCloudSync({ passphrase: next, enabled: true });
    setShowSyncPassphrase(true);
    setSyncPingResult(null);
    showToast('已生成专属同步口令，请复制到手机和电脑两端的相同位置', 'success');
  };

  const handleCopyPassphrase = async () => {
    const text = cloudSync.passphrase.trim();
    if (!text) {
      showToast('请先输入或生成一个同步口令', 'error');
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      showToast('同步口令已复制，直接发给另一台设备粘贴即可', 'success');
    } catch {
      showToast('复制失败，请手动选中口令复制', 'error');
    }
  };

  const handlePingCloudSync = async () => {
    setTestingSync(true);
    setSyncPingResult(null);
    try {
      const res = await pingCloudSyncServer(cloudSync);
      setSyncPingResult({ ok: res.configured, message: res.message });
      showToast(res.message, res.configured ? 'success' : 'error');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '无法连接云同步服务';
      setSyncPingResult({ ok: false, message: msg });
      showToast(msg, 'error');
    } finally {
      setTestingSync(false);
    }
  };

  const handleManualSync = async () => {
    if (!cloudSync.passphrase.trim()) {
      showToast('请先输入或生成同步口令', 'error');
      return;
    }
    if (!cloudSync.enabled) {
      updateCloudSync({ enabled: true });
    }
    setSyncPingResult(null);
    try {
      const res = await syncNow();
      const label =
        res.status === 'up_to_date'
          ? `已是最新状态（${res.wordProgressCount} 词进度 · ${res.dailyLogCount} 天打卡）`
          : `双向同步完成（${res.wordProgressCount} 词进度 · ${res.dailyLogCount} 天打卡 · v${res.revision}）`;
      setSyncPingResult({ ok: true, message: label });
      showToast(label, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '云同步失败';
      setSyncPingResult({ ok: false, message: msg });
      showToast(msg, 'error');
    }
  };

  const handleClearCloudVault = async () => {
    if (!confirmClearCloud) {
      setConfirmClearCloud(true);
      return;
    }
    setConfirmClearCloud(false);
    try {
      await clearCloudVault(cloudSync);
      setSyncPingResult({ ok: true, message: '云端密文副本已删除（本机数据不受影响）' });
      showToast('云端副本已删除', 'info');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '删除云端数据失败';
      setSyncPingResult({ ok: false, message: msg });
      showToast(msg, 'error');
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="px-1">
        <h1 className="text-2xl font-bold tracking-tight text-[#1D1D1F] dark:text-white sm:text-[28px]">
          系统设置
        </h1>
        <p className="mt-0.5 text-xs text-[#6E6E73] dark:text-[#98989D]">
          所有配置与 API Key 仅保存在本机浏览器，无状态代理不留存任何密钥
        </p>
      </div>

      {/* SECTION 1: AI MODEL CONFIG */}
      <section className="surface-card space-y-4 p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-[15px] font-semibold">
            <Cpu className="h-4 w-4 text-[#0071E3] dark:text-[#0A84FF]" strokeWidth={1.8} />
            大模型 API 配置
          </h2>
          <span className="inline-flex items-center gap-1 rounded-full bg-black/[0.05] px-2.5 py-0.5 text-[11px] font-medium text-[#6E6E73] dark:bg-white/[0.08] dark:text-[#98989D]">
            <ShieldCheck className="h-3.5 w-3.5 text-[#34C759]" strokeWidth={1.8} />
            仅本机保存
          </span>
        </div>

        {/* Apple-Style Provider Preset Tiles */}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
          {AI_PROVIDER_PRESETS.map((preset) => {
            const selected = settings.ai.providerId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleSelectPreset(preset.id)}
                className={`rounded-2xl border p-3.5 text-left transition-all duration-150 ${
                  selected
                    ? 'border-[#0071E3] bg-[#0071E3]/[0.06] text-[#1D1D1F] dark:border-[#0A84FF] dark:bg-[#0A84FF]/15 dark:text-white'
                    : 'border-black/[0.06] bg-[#F5F5F7]/70 text-[#1D1D1F] hover:border-black/[0.12] hover:bg-white dark:border-white/[0.08] dark:bg-[#2C2C2E]/60 dark:text-[#F5F5F7]'
                }`}
              >
                <div className="text-xs font-semibold">{preset.name}</div>
                <div
                  className={`mt-1.5 inline-block rounded-full px-2 py-0.5 text-[10px] font-medium ${
                    selected
                      ? 'bg-[#0071E3] text-white dark:bg-[#0A84FF]'
                      : 'bg-black/[0.06] text-[#6E6E73] dark:bg-white/[0.1] dark:text-[#98989D]'
                  }`}
                >
                  {preset.badge}
                </div>
              </button>
            );
          })}
        </div>

        <p className="text-xs text-slate-500 dark:text-slate-400">{activePreset.description}</p>

        {settings.ai.providerId === 'builtin_free' ? (
          <div className="space-y-3 rounded-2xl bg-[#F5F5F7]/80 p-4 dark:bg-[#2C2C2E]/60">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-[#1D1D1F] dark:text-white">
                免填 Key · 已启用内置免费 AI（Cloudflare Workers AI）
              </div>
              <span className="rounded-full bg-[#34C759]/15 px-2.5 py-0.5 text-[10.5px] font-medium text-[#1E7E34] dark:bg-[#30D158]/20 dark:text-[#30D158]">
                免费额度 · 免 VPN
              </span>
            </div>

            <div className="space-y-1.5">
              <div className="text-[11px] font-medium text-[#6E6E73] dark:text-[#98989D]">
                模型档位选择
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {[
                  {
                    id: 'auto',
                    title: '智能自动（推荐）',
                    desc: '优先 Gemma 4 / Qwen 中文强模型，自动兜底',
                  },
                  {
                    id: '@cf/google/gemma-4-26b-a4b-it',
                    title: 'Gemma 4 26B',
                    desc: 'Google 开源双语模型，讲解细腻',
                  },
                  {
                    id: '@cf/meta/llama-3.1-8b-instruct-fp8',
                    title: 'Llama 3.1 8B',
                    desc: '极速响应，免费额度极省',
                  },
                ].map((opt) => {
                  const active = (settings.ai.model || 'auto') === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => updateAiConfig({ model: opt.id })}
                      className={`rounded-xl border p-2.5 text-left transition ${
                        active
                          ? 'border-[#0071E3] bg-[#0071E3]/[0.08] text-[#1D1D1F] dark:border-[#0A84FF] dark:bg-[#0A84FF]/15 dark:text-white'
                          : 'border-black/[0.06] bg-white text-[#6E6E73] hover:text-[#1D1D1F] dark:border-white/[0.08] dark:bg-[#1C1C1E] dark:text-[#98989D]'
                      }`}
                    >
                      <div className="text-xs font-semibold">{opt.title}</div>
                      <div className="mt-0.5 text-[10.5px] opacity-80">{opt.desc}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="text-[11px] text-[#86868B]">
                每日免费 10,000 Neurons（UTC 0 点重置，绝不扣费）；也可随时点击上方卡片切回自己的 Gemini / DeepSeek Key。
              </span>
              <button
                type="button"
                disabled={testingAi}
                onClick={() => void handleTestAi()}
                className="btn-primary px-4 py-2 text-xs"
              >
                {testingAi ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    正在测试连通性…
                  </>
                ) : (
                  <>
                    <Wifi className="h-3.5 w-3.5" />
                    测试免费 AI 连通性
                  </>
                )}
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="space-y-1">
                <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  API Base URL（OpenAI 兼容格式）
                </span>
                <input
                  type="url"
                  value={settings.ai.baseUrl}
                  onChange={(e) => updateAiConfig({ baseUrl: e.target.value })}
                  placeholder="https://api.deepseek.com/v1"
                  className="input-field font-mono text-xs"
                />
              </label>

              <label className="space-y-1">
                <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  模型名称（Model ID）
                </span>
                <input
                  type="text"
                  value={settings.ai.model}
                  onChange={(e) => updateAiConfig({ model: e.target.value })}
                  placeholder="deepseek-chat"
                  className="input-field font-mono text-xs"
                />
                {activePreset.suggestedModels.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-1">
                    {activePreset.suggestedModels.map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => updateAiConfig({ model: m })}
                        className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] text-slate-600 hover:bg-brand-100 hover:text-brand-700 dark:bg-slate-800 dark:text-slate-300"
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                )}
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                API Key
              </span>
              <div className="relative">
                <input
                  type={showApiKey ? 'text' : 'password'}
                  value={settings.ai.apiKey}
                  onChange={(e) => updateAiConfig({ apiKey: e.target.value })}
                  placeholder={activePreset.keyHint}
                  className="input-field pr-10 font-mono text-xs"
                />
                <button
                  type="button"
                  onClick={() => setShowApiKey((v) => !v)}
                  className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600"
                  title="显示/隐藏密钥"
                >
                  {showApiKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </label>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={settings.ai.useProxy}
                  onChange={(e) => updateAiConfig({ useProxy: e.target.checked })}
                  className="rounded border-slate-300 text-brand-600"
                />
                <span>
                  启用内置无状态防跨域代理（<code>/api/ai-proxy</code>，推荐在 Vercel / Cloudflare / 本地开发开启）
                </span>
              </label>

              <button
                type="button"
                disabled={testingAi}
                onClick={() => void handleTestAi()}
                className="btn-primary px-4 py-2 text-xs"
              >
                {testingAi ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    正在测试连通性…
                  </>
                ) : (
                  <>
                    <Wifi className="h-3.5 w-3.5" />
                    测试连接与 JSON 输出
                  </>
                )}
              </button>
            </div>
          </>
        )}

        {testResult && (
          <div
            className={`flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-xs font-medium ${
              testResult.ok
                ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200'
                : 'bg-rose-50 text-rose-800 dark:bg-rose-950/60 dark:text-rose-200'
            }`}
          >
            {testResult.ok && <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />}
            <span>{testResult.message}</span>
          </div>
        )}
      </section>

      {/* SECTION 1.5: MULTI-DEVICE CLOUD SYNC (CLOUDFLARE KV + E2E AES-256-GCM) */}
      <section className="surface-card space-y-4 p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-[15px] font-semibold">
            <Cloud className="h-4 w-4 text-[#0071E3] dark:text-[#0A84FF]" strokeWidth={1.8} />
            多端云同步（手机 / 电脑自动同步）
          </h2>
          <span className="inline-flex items-center gap-1 rounded-full bg-black/[0.05] px-2.5 py-0.5 text-[11px] font-medium text-[#6E6E73] dark:bg-white/[0.08] dark:text-[#98989D]">
            <ShieldCheck className="h-3.5 w-3.5 text-[#34C759]" strokeWidth={1.8} />
            AES-256 端到端加密
          </span>
        </div>

        <p className="text-xs leading-relaxed text-[#6E6E73] dark:text-[#98989D]">
          在手机和电脑输入同一个<strong>同步口令</strong>，即可通过你的 Cloudflare KV 免 VPN 双向同步背词进度、每日打卡、短语、语境短文与生词本。两台设备会按最新时间<strong>智能合并</strong>，不会互相覆盖，API Key 始终只留在本机。
        </p>

        <div className="flex flex-wrap items-center gap-5 text-xs">
          <label className="flex cursor-pointer items-center gap-2 font-medium text-[#1D1D1F] dark:text-[#F5F5F7]">
            <input
              type="checkbox"
              checked={cloudSync.enabled}
              onChange={(e) => updateCloudSync({ enabled: e.target.checked })}
              className="rounded border-black/20 accent-[#0071E3] dark:accent-[#0A84FF]"
            />
            启用多端云同步
          </label>
          <label className="flex cursor-pointer items-center gap-2 text-[#6E6E73] dark:text-[#98989D]">
            <input
              type="checkbox"
              checked={cloudSync.autoSync}
              onChange={(e) => updateCloudSync({ autoSync: e.target.checked })}
              className="rounded border-black/20 accent-[#0071E3] dark:accent-[#0A84FF]"
            />
            打开网页自动拉取、背完词自动上传（推荐）
          </label>
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
              同步口令（手机与电脑填同一串即可）
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleGeneratePassphrase}
                className="inline-flex items-center gap-1 rounded-full bg-[#0071E3]/[0.09] px-2.5 py-1 text-[11px] font-medium text-[#0071E3] transition hover:bg-[#0071E3]/[0.16] dark:bg-[#0A84FF]/15 dark:text-[#409CFF]"
              >
                <KeyRound className="h-3 w-3" />
                随机生成口令
              </button>
              <button
                type="button"
                onClick={() => void handleCopyPassphrase()}
                className="inline-flex items-center gap-1 rounded-full bg-black/[0.05] px-2.5 py-1 text-[11px] font-medium text-[#6E6E73] transition hover:bg-black/[0.09] hover:text-[#1D1D1F] dark:bg-white/[0.08] dark:text-[#98989D] dark:hover:text-white"
              >
                <Copy className="h-3 w-3" />
                复制
              </button>
            </div>
          </div>

          <div className="relative">
            <input
              type={showSyncPassphrase ? 'text' : 'password'}
              value={cloudSync.passphrase}
              onChange={(e) => updateCloudSync({ passphrase: e.target.value })}
              placeholder="点击右上角「随机生成口令」，或自定义至少 6 位私密口令"
              className="input-field pr-10 font-mono text-xs"
            />
            <button
              type="button"
              onClick={() => setShowSyncPassphrase((v) => !v)}
              className="absolute right-2.5 top-2.5 text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white"
              title="显示/隐藏同步口令"
            >
              {showSyncPassphrase ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="text-[11px] text-[#86868B]">
            上次同步：
            <strong className="font-mono text-[#1D1D1F] dark:text-[#F5F5F7]">
              {formatSyncTime(cloudSync.lastSyncedAt)}
            </strong>
            {cloudSync.lastRevision ? ` · 版本 v${cloudSync.lastRevision}` : ''}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={testingSync}
              onClick={() => void handlePingCloudSync()}
              className="btn-secondary px-3.5 py-2 text-xs"
            >
              {testingSync ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Wifi className="h-3.5 w-3.5" />
              )}
              检测 KV 状态
            </button>
            <button
              type="button"
              disabled={syncStatus === 'syncing'}
              onClick={() => void handleManualSync()}
              className="btn-primary px-4 py-2 text-xs"
            >
              {syncStatus === 'syncing' ? (
                <>
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  正在加密同步…
                </>
              ) : (
                <>
                  <RefreshCw className="h-3.5 w-3.5" />
                  立即双向同步
                </>
              )}
            </button>
          </div>
        </div>

        {(syncPingResult || syncError) && (
          <div
            className={`flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-xs font-medium ${
              syncPingResult?.ok
                ? 'bg-[#34C759]/10 text-[#1E7E34] dark:bg-[#30D158]/15 dark:text-[#30D158]'
                : 'bg-[#FF3B30]/10 text-[#D70015] dark:bg-[#FF453A]/15 dark:text-[#FF6961]'
            }`}
          >
            {syncPingResult?.ok && <CheckCircle2 className="h-4 w-4 shrink-0" />}
            <span>{syncPingResult?.message || syncError}</span>
          </div>
        )}

        <div className="border-t border-black/[0.06] pt-3 dark:border-white/[0.08]">
          <button
            type="button"
            onClick={() => {
              setShowSyncAdvanced((v) => !v);
              setConfirmClearCloud(false);
            }}
            className="text-[11px] font-medium text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white"
          >
            {showSyncAdvanced ? '收起高级选项' : '高级选项（自定义地址 / 清空云端副本）'}
          </button>

          {showSyncAdvanced && (
            <div className="mt-3 space-y-3 rounded-2xl bg-[#F5F5F7]/80 p-3.5 dark:bg-[#2C2C2E]/60">
              <label className="block space-y-1">
                <span className="text-[11px] font-medium text-[#6E6E73] dark:text-[#98989D]">
                  同步服务器地址（留空自动使用当前域名 /api/sync，安卓 App 默认连接 remory.dpdns.org）
                </span>
                <input
                  type="url"
                  value={cloudSync.endpointUrl}
                  onChange={(e) => updateCloudSync({ endpointUrl: e.target.value })}
                  placeholder="留空即可（默认自动识别）"
                  className="input-field py-1.5 font-mono text-xs"
                />
              </label>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-[11px] text-[#86868B]">
                  设备标识：<code className="font-mono">{cloudSync.deviceId}</code>
                </span>
                <button
                  type="button"
                  onClick={() => void handleClearCloudVault()}
                  className="inline-flex items-center gap-1 rounded-full bg-[#FF3B30]/10 px-3 py-1 text-[11px] font-medium text-[#D70015] transition hover:bg-[#FF3B30]/20 dark:bg-[#FF453A]/15 dark:text-[#FF6961]"
                >
                  <Trash2 className="h-3 w-3" />
                  {confirmClearCloud ? '再次点击确认清空云端副本' : '清空云端密文副本'}
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* SECTION 2: LEARNING PLAN & VOICE */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <section className="surface-card space-y-4 p-5">
          <h2 className="text-sm font-bold">FSRS 记忆计划与习惯</h2>

          {/* Daily New Words: Custom Numeric Input + Slider */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-medium text-[#1D1D1F] dark:text-[#F5F5F7]">每日新词数</span>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  inputMode="numeric"
                  value={newWordsDraft}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/[^\d]/g, '').slice(0, 3);
                    setNewWordsDraft(digits);
                    const n = Number.parseInt(digits, 10);
                    if (Number.isFinite(n) && n >= 1 && n <= 300) {
                      updateSettings({ dailyNewWords: n });
                    }
                  }}
                  onBlur={commitNewWordsDraft}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.currentTarget.blur();
                    }
                  }}
                  aria-label="自定义每日新词数"
                  className="w-16 rounded-lg border border-black/[0.1] bg-[#F5F5F7] px-2 py-1 text-center font-mono text-xs font-bold text-[#0071E3] focus:border-[#0071E3] focus:bg-white focus:outline-none dark:border-white/[0.12] dark:bg-[#2C2C2E] dark:text-[#409CFF] dark:focus:bg-[#1C1C1E]"
                />
                <span className="text-[11px] text-[#86868B]">词/天</span>
              </div>
            </div>
            <input
              type="range"
              min={5}
              max={100}
              step={1}
              value={Math.min(100, Math.max(5, settings.dailyNewWords))}
              onChange={(e) => updateSettings({ dailyNewWords: Number(e.target.value) })}
              className="w-full cursor-pointer accent-[#0071E3] focus:outline-none dark:accent-[#0A84FF]"
            />
          </div>

          {/* Daily Review Cap: Default Scientific FSRS Ratio + Custom Override */}
          <div className="space-y-2.5 rounded-2xl bg-[#F5F5F7]/80 p-3.5 dark:bg-[#2C2C2E]/60">
            <div className="flex items-center justify-between gap-2 text-xs">
              <div>
                <span className="font-medium text-[#1D1D1F] dark:text-[#F5F5F7]">
                  每日到期复习上限
                </span>
                <span className="ml-1.5 text-[10.5px] text-[#86868B]">防堆积压力</span>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  inputMode="numeric"
                  value={reviewCapDraft}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/[^\d]/g, '').slice(0, 4);
                    setReviewCapDraft(digits);
                    const n = Number.parseInt(digits, 10);
                    if (Number.isFinite(n) && n >= 0 && n <= 1000) {
                      updateSettings({ reviewCapMode: 'custom', dailyReviewCap: n });
                    }
                  }}
                  onBlur={commitReviewCapDraft}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.currentTarget.blur();
                    }
                  }}
                  aria-label="自定义每日复习上限"
                  className="w-16 rounded-lg border border-black/[0.1] bg-white px-2 py-1 text-center font-mono text-xs font-bold text-[#0071E3] focus:border-[#0071E3] focus:outline-none dark:border-white/[0.12] dark:bg-[#1C1C1E] dark:text-[#409CFF]"
                />
                <span className="text-[11px] text-[#86868B]">词/天</span>
              </div>
            </div>

            <div className="apple-segment grid w-full grid-cols-2">
              <button
                type="button"
                onClick={() =>
                  updateSettings({
                    reviewCapMode: 'ratio',
                    dailyReviewCap: computeRatioReviewCap(settings.dailyNewWords, reviewRatio),
                  })
                }
                className={
                  reviewCapMode === 'ratio'
                    ? 'apple-segment-item-active py-1.5'
                    : 'apple-segment-item py-1.5'
                }
              >
                科学配比（默认）
              </button>
              <button
                type="button"
                onClick={() => updateSettings({ reviewCapMode: 'custom' })}
                className={
                  reviewCapMode === 'custom'
                    ? 'apple-segment-item-active py-1.5'
                    : 'apple-segment-item py-1.5'
                }
              >
                自定义上限
              </button>
            </div>

            {reviewCapMode === 'ratio' ? (
              <div className="space-y-2">
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { ratio: 4, label: '1 : 4', tag: '轻松减压' },
                    { ratio: 5, label: '1 : 5', tag: 'FSRS 推荐' },
                    { ratio: 6, label: '1 : 6', tag: '高留存' },
                  ].map((opt) => {
                    const active = reviewRatio === opt.ratio;
                    return (
                      <button
                        key={opt.ratio}
                        type="button"
                        onClick={() =>
                          updateSettings({
                            reviewCapMode: 'ratio',
                            reviewToNewRatio: opt.ratio,
                          })
                        }
                        className={`rounded-xl border px-2 py-1.5 text-center transition ${
                          active
                            ? 'border-[#0071E3] bg-[#0071E3]/[0.08] text-[#0071E3] dark:border-[#0A84FF] dark:bg-[#0A84FF]/20 dark:text-[#409CFF]'
                            : 'border-black/[0.06] bg-white text-[#6E6E73] hover:text-[#1D1D1F] dark:border-white/[0.08] dark:bg-[#1C1C1E] dark:text-[#98989D]'
                        }`}
                      >
                        <div className="font-mono text-xs font-bold">{opt.label}</div>
                        <div className="text-[10px] opacity-80">{opt.tag}</div>
                      </button>
                    );
                  })}
                </div>
                <p className="text-[11px] leading-relaxed text-[#6E6E73] dark:text-[#98989D]">
                  按 FSRS-5 记忆稳态规律，每新学 1 词长期约产生 4～6 次复习：当前自动联动为{' '}
                  <strong className="font-mono text-[#1D1D1F] dark:text-white">
                    {settings.dailyNewWords} × {reviewRatio} = {settings.dailyReviewCap}
                  </strong>{' '}
                  词/天（稳态日均约 {estDailyMinutes} 分钟）。直接修改上方数字可随时切换自定义。
                </p>
              </div>
            ) : (
              <div className="space-y-1.5">
                <input
                  type="range"
                  min={0}
                  max={400}
                  step={5}
                  value={Math.min(400, Math.max(0, settings.dailyReviewCap))}
                  onChange={(e) =>
                    updateSettings({
                      reviewCapMode: 'custom',
                      dailyReviewCap: Number(e.target.value),
                    })
                  }
                  className="w-full cursor-pointer accent-[#0071E3] focus:outline-none dark:accent-[#0A84FF]"
                />
                <div className="flex items-center justify-between text-[11px] text-[#86868B]">
                  <span>可拖动或直接输入 0～1000 任意整数</span>
                  <button
                    type="button"
                    onClick={() => updateSettings({ reviewCapMode: 'ratio' })}
                    className="font-medium text-[#0071E3] hover:underline dark:text-[#0A84FF]"
                  >
                    恢复 1:{reviewRatio} 配比
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="space-y-1.5 pt-1">
            <div className="flex items-center justify-between text-xs">
              <span>每日学习顺序</span>
              <span className="text-[11px] text-[#86868B]">
                {(settings.studyMixMode ?? 'mixed') === 'mixed'
                  ? '新词与复习按比例均匀穿插'
                  : settings.studyMixMode === 'new_first'
                    ? '先学完今日新词，再清复习'
                    : '先清完到期复习，再学新词'}
              </span>
            </div>
            <div className="apple-segment grid w-full grid-cols-3">
              {(
                [
                  { id: 'mixed', label: '混合穿插' },
                  { id: 'new_first', label: '先新词后复习' },
                  { id: 'review_first', label: '先复习后新词' },
                ] as Array<{ id: StudyMixMode; label: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => updateSettings({ studyMixMode: opt.id })}
                  className={
                    (settings.studyMixMode ?? 'mixed') === opt.id
                      ? 'apple-segment-item-active py-1.5'
                      : 'apple-segment-item py-1.5'
                  }
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5 pt-1">
            <div className="flex items-center justify-between text-xs">
              <span>新词出词顺序</span>
              <span className="text-[11px] text-[#86868B]">
                {(settings.newWordOrder ?? 'random') === 'random'
                  ? '打破 A-Z 顺序，稳定乱序'
                  : '按词书原排列顺序'}
              </span>
            </div>
            <div className="apple-segment grid w-full grid-cols-2">
              <button
                type="button"
                onClick={() => updateSettings({ newWordOrder: 'random' })}
                className={
                  (settings.newWordOrder ?? 'random') === 'random'
                    ? 'apple-segment-item-active py-1.5'
                    : 'apple-segment-item py-1.5'
                }
              >
                乱序（推荐）
              </button>
              <button
                type="button"
                onClick={() => updateSettings({ newWordOrder: 'sequential' })}
                className={
                  settings.newWordOrder === 'sequential'
                    ? 'apple-segment-item-active py-1.5'
                    : 'apple-segment-item py-1.5'
                }
              >
                按词书顺序
              </button>
            </div>
          </div>

          <div className="space-y-2 pt-1 text-xs text-slate-600 dark:text-slate-300">
            <label className="flex cursor-pointer items-center justify-between">
              <span>翻卡自动朗读单词发音</span>
              <input
                type="checkbox"
                checked={settings.autoPlayPronunciation}
                onChange={(e) => updateSettings({ autoPlayPronunciation: e.target.checked })}
                className="rounded border-slate-300 text-brand-600"
              />
            </label>
            <label className="flex cursor-pointer items-center justify-between">
              <span>默认先听音隐藏拼写（盲听强化）</span>
              <input
                type="checkbox"
                checked={settings.blindListenFirst}
                onChange={(e) => updateSettings({ blindListenFirst: e.target.checked })}
                className="rounded border-slate-300 text-brand-600"
              />
            </label>
            <label className="flex cursor-pointer items-center justify-between">
              <span>轻松模式：今日只复习不学新词</span>
              <input
                type="checkbox"
                checked={settings.reviewOnlyMode}
                onChange={(e) => updateSettings({ reviewOnlyMode: e.target.checked })}
                className="rounded border-slate-300 text-brand-600"
              />
            </label>
          </div>
        </section>

        <section className="surface-card space-y-4 p-5">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-1.5 text-sm font-bold">
              <Volume2 className="h-4 w-4 text-brand-500" />
              分层混合发音设置
            </h2>
            <button
              type="button"
              onClick={() =>
                void playWordAudio({
                  word: 'resilient',
                  accent: settings.accent,
                  rate: settings.speechRate,
                  cloudTts: settings.cloudTts,
                })
              }
              className="text-xs font-semibold text-brand-600 hover:underline dark:text-brand-400"
            >
              试听发音
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <label className="space-y-1">
              <span className="text-slate-500">首选口音</span>
              <select
                value={settings.accent}
                onChange={(e) => updateSettings({ accent: e.target.value as 'us' | 'uk' })}
                className="input-field py-2 text-xs"
              >
                <option value="us">美式英语 (US)</option>
                <option value="uk">英式英语 (UK)</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-500">默认语速</span>
              <select
                value={settings.speechRate}
                onChange={(e) => updateSettings({ speechRate: Number(e.target.value) })}
                className="input-field py-2 text-xs"
              >
                <option value={0.8}>0.8x 清晰慢速</option>
                <option value={0.9}>0.9x 适中</option>
                <option value={1}>1.0x 标准</option>
                <option value={1.15}>1.15x 自然偏快</option>
              </select>
            </label>
          </div>

          <div className="border-t border-slate-100 pt-3 dark:border-slate-800">
            <label className="flex cursor-pointer items-center justify-between text-xs font-medium">
              <span>可选扩展：启用云端 TTS（OpenAI 兼容接口）</span>
              <input
                type="checkbox"
                checked={showCloudTts}
                onChange={(e) => {
                  setShowCloudTts(e.target.checked);
                  updateCloudTts({ enabled: e.target.checked });
                }}
                className="rounded border-slate-300 text-brand-600"
              />
            </label>
            {showCloudTts && (
              <div className="mt-3 space-y-2">
                <input
                  type="url"
                  value={settings.cloudTts.baseUrl}
                  onChange={(e) => updateCloudTts({ baseUrl: e.target.value })}
                  placeholder="TTS Base URL（如 https://api.openai.com/v1）"
                  className="input-field py-1.5 font-mono text-xs"
                />
                <input
                  type="password"
                  value={settings.cloudTts.apiKey}
                  onChange={(e) => updateCloudTts({ apiKey: e.target.value })}
                  placeholder="TTS API Key"
                  className="input-field py-1.5 font-mono text-xs"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={settings.cloudTts.model}
                    onChange={(e) => updateCloudTts({ model: e.target.value })}
                    placeholder="tts-1"
                    className="input-field py-1.5 font-mono text-xs"
                  />
                  <input
                    type="text"
                    value={settings.cloudTts.voice}
                    onChange={(e) => updateCloudTts({ voice: e.target.value })}
                    placeholder="alloy / nova"
                    className="input-field py-1.5 font-mono text-xs"
                  />
                </div>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* SECTION 3: THEME, REMINDER & BACKUP */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <section className="surface-card space-y-4 p-5">
          <h2 className="flex items-center gap-1.5 text-sm font-bold">
            <Bell className="h-4 w-4 text-brand-500" />
            主题外观与每日提醒
          </h2>

          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { id: 'light', label: '日间护眼', icon: Sun },
                { id: 'dark', label: '深色专注', icon: Moon },
                { id: 'system', label: '跟随系统', icon: Monitor },
              ] as Array<{ id: ThemeMode; label: string; icon: typeof Sun }>
            ).map((opt) => {
              const Icon = opt.icon;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => updateSettings({ theme: opt.id })}
                  className={`flex flex-col items-center gap-1.5 rounded-2xl border py-3 text-xs font-medium transition ${
                    settings.theme === opt.id
                      ? 'border-[#0071E3] bg-[#0071E3]/[0.07] text-[#0071E3] dark:border-[#0A84FF] dark:bg-[#0A84FF]/15 dark:text-[#409CFF]'
                      : 'border-black/[0.06] bg-[#F5F5F7]/70 text-[#6E6E73] hover:bg-white dark:border-white/[0.08] dark:bg-[#2C2C2E]/60 dark:text-[#98989D]'
                  }`}
                >
                  <Icon className="h-4 w-4" strokeWidth={1.75} />
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div className="space-y-2.5 border-t border-slate-100 pt-3 text-xs dark:border-slate-800">
            <div className="flex items-center justify-between">
              <span>每日学习提醒时间</span>
              <input
                type="time"
                value={settings.reminderTime}
                onChange={(e) => updateSettings({ reminderTime: e.target.value })}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
            </div>

            <label className="flex cursor-pointer items-center justify-between">
              <span>打开网页时触发浏览器通知提醒</span>
              <input
                type="checkbox"
                checked={settings.browserNotifications}
                onChange={(e) => void handleToggleBrowserNotify(e.target.checked)}
                className="rounded border-slate-300 text-brand-600"
              />
            </label>

            <button
              type="button"
              onClick={handleDownloadIcs}
              className="btn-secondary w-full py-2 text-xs"
            >
              <CalendarPlus className="h-3.5 w-3.5 text-brand-500" />
              一键导出系统日历每日提醒 (.ics)（手机熄屏也 100% 准时）
            </button>
          </div>
        </section>

        <section className="surface-card space-y-4 p-5">
          <h2 className="flex items-center gap-1.5 text-sm font-bold">
            <Database className="h-4 w-4 text-brand-500" />
            本地数据备份与跨设备迁移
          </h2>
          <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            所有 FSRS 记忆状态、打卡热力图、自定义词单与历史 AI 短文都保存在浏览器 IndexedDB 中。通过 JSON 文件可在手机和电脑之间无损迁移（导出时会自动移除 API Key）。
          </p>

          <button
            type="button"
            onClick={() => void handleExportBackup()}
            className="btn-primary w-full py-2.5 text-xs"
          >
            <Download className="h-4 w-4" />
            导出完整学习数据备份 (.json)
          </button>

          <div className="space-y-2 border-t border-slate-100 pt-3 dark:border-slate-800">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-500">导入恢复策略</span>
              <select
                value={importMode}
                onChange={(e) => setImportMode(e.target.value as 'merge' | 'replace')}
                className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-900"
              >
                <option value="merge">智能合并（保留现有并覆盖同词条）</option>
                <option value="replace">完全覆盖（先清空再恢复）</option>
              </select>
            </div>
            <label className="btn-secondary w-full cursor-pointer py-2 text-xs">
              <Upload className="h-4 w-4" />
              选择 JSON 备份文件导入恢复
              <input
                type="file"
                accept=".json"
                onChange={(e) => void handleImportBackup(e)}
                className="hidden"
              />
            </label>
          </div>
        </section>
      </div>
    </div>
  );
}
