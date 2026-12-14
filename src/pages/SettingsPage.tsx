import { useState, type ChangeEvent } from 'react';
import {
  Bell,
  CalendarPlus,
  CheckCircle2,
  Cpu,
  Database,
  Download,
  Eye,
  EyeOff,
  Loader2,
  Moon,
  ShieldCheck,
  Sun,
  Monitor,
  Upload,
  Volume2,
  Wifi,
} from 'lucide-react';
import { testAiConnection } from '../ai/client';
import { AI_PROVIDER_PRESETS } from '../ai/presets';
import { exportBackupData, importBackupData } from '../db/backup';
import { playWordAudio } from '../engine/audio';
import { useAppStore, useSettingsStore } from '../store/useSettingsStore';
import type { AiProviderId, ThemeMode } from '../types';
import { generateDailyReminderIcs, getLocalDateKey } from '../utils/date';

export function SettingsPage() {
  const { settings, updateSettings, updateAiConfig, updateCloudTts, mergeImportedSettings } =
    useSettingsStore();
  const { showToast } = useAppStore();

  const [showApiKey, setShowApiKey] = useState(false);
  const [testingAi, setTestingAi] = useState(false);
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

      {/* SECTION 2: LEARNING PLAN & VOICE */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <section className="surface-card space-y-4 p-5">
          <h2 className="text-sm font-bold">FSRS 记忆计划与习惯</h2>

          <label className="block space-y-1">
            <div className="flex justify-between text-xs">
              <span>每日新词数</span>
              <strong className="text-brand-600 dark:text-brand-400">
                {settings.dailyNewWords} 词/天
              </strong>
            </div>
            <input
              type="range"
              min={5}
              max={100}
              step={5}
              value={settings.dailyNewWords}
              onChange={(e) => updateSettings({ dailyNewWords: Number(e.target.value) })}
              className="w-full accent-[#0071E3] dark:accent-[#0A84FF]"
            />
          </label>

          <label className="block space-y-1">
            <div className="flex justify-between text-xs">
              <span>每日到期复习上限（防堆积压力）</span>
              <strong className="text-brand-600 dark:text-brand-400">
                {settings.dailyReviewCap} 词/天
              </strong>
            </div>
            <input
              type="range"
              min={20}
              max={200}
              step={10}
              value={settings.dailyReviewCap}
              onChange={(e) => updateSettings({ dailyReviewCap: Number(e.target.value) })}
              className="w-full accent-[#0071E3] dark:accent-[#0A84FF]"
            />
          </label>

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
