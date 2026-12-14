#!/usr/bin/env node
/**
 * LexiFlow 全量开源词库拉取与标准化脚本
 * 用法：npm run fetch-wordbooks
 *
 * 从公开 GitHub 开源词库拉取四级、六级、雅思、托福及常用词完整词表，
 * 清洗去重并转换为 LexiFlow 统一 JSON 格式写入 public/wordbooks/。
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '../public/wordbooks');

const SOURCES = [
  {
    id: 'cet4',
    name: '大学英语四级核心（CET-4）',
    subtitle: '开源全量四级词库（已标准化清洗）',
    category: 'exam',
    cefrLevel: 'B1',
    url: 'https://raw.githubusercontent.com/KyleBing/english-vocabulary/master/json/3-CET4-顺序.json',
  },
  {
    id: 'cet6',
    name: '大学英语六级核心（CET-6）',
    subtitle: '开源全量六级词库（已标准化清洗）',
    category: 'exam',
    cefrLevel: 'B2',
    url: 'https://raw.githubusercontent.com/KyleBing/english-vocabulary/master/json/4-CET6-顺序.json',
  },
  {
    id: 'toefl',
    name: '托福学术核心（TOEFL）',
    subtitle: '开源全量托福词库（已标准化清洗）',
    category: 'exam',
    cefrLevel: 'C1',
    url: 'https://raw.githubusercontent.com/KyleBing/english-vocabulary/master/json/6-托福-顺序.json',
  },
];

function normalizeRecord(item) {
  const word = String(item.word || '').trim();
  if (!word) return null;

  const meanings = Array.isArray(item.translations)
    ? item.translations
        .map((t) => ({
          pos: t.type ? `${String(t.type).replace(/\.$/, '')}.` : '',
          zh: String(t.translation || '').trim(),
        }))
        .filter((m) => m.zh)
    : [];

  const collocations = Array.isArray(item.phrases)
    ? item.phrases
        .slice(0, 4)
        .map((p) => `${p.phrase || ''}${p.translation ? ` (${p.translation})` : ''}`.trim())
        .filter(Boolean)
    : [];

  return {
    word,
    meanings: meanings.length > 0 ? meanings : [{ pos: '', zh: '待补充释义' }],
    examples: [],
    collocations,
  };
}

async function main() {
  const manifestPath = path.join(OUT_DIR, 'manifest.json');
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  const manifestMap = new Map(manifest.map((m) => [m.id, m]));

  for (const src of SOURCES) {
    console.log(`[LexiFlow] 正在拉取 ${src.name} ...`);
    try {
      const res = await fetch(src.url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const raw = await res.json();
      if (!Array.isArray(raw)) throw new Error('Unexpected JSON format');

      const existingFile = path.join(OUT_DIR, `${src.id}.json`);
      let curated = [];
      try {
        curated = JSON.parse(await fs.readFile(existingFile, 'utf8'));
      } catch {
        curated = [];
      }

      // 优先保留已精修的精选词条（带音标、例句、词根助记），再追加开源全量词条
      const seen = new Set(curated.map((w) => String(w.word).toLowerCase()));
      const merged = [...curated];

      for (const item of raw) {
        const norm = normalizeRecord(item);
        if (!norm) continue;
        const key = norm.word.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        merged.push(norm);
      }

      await fs.writeFile(existingFile, JSON.stringify(merged, null, 2), 'utf8');
      manifestMap.set(src.id, {
        id: src.id,
        name: src.name,
        subtitle: src.subtitle,
        category: src.category,
        cefrLevel: src.cefrLevel,
        wordCount: merged.length,
        file: `/wordbooks/${src.id}.json`,
      });
      console.log(`  ✓ ${src.id}.json 已更新，共 ${merged.length} 词`);
    } catch (err) {
      console.warn(`  ! 拉取 ${src.id} 失败（已保留原有精选词库）:`, err.message);
    }
  }

  await fs.writeFile(
    manifestPath,
    JSON.stringify(Array.from(manifestMap.values()), null, 2),
    'utf8'
  );
  console.log('[LexiFlow] manifest.json 更新完成。');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
