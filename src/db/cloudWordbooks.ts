import { db } from './schema';
import {
  CLOUD_WORDBOOK_CATALOG,
  parseQwertyDictEntries,
  type CloudWordbookCatalogItem,
  type RawQwertyDictEntry,
} from './cloudPure';
import type { Wordbook } from '../types';
import { isNativeApp, nativeAwareFetch } from '../utils/platform';

export { CLOUD_WORDBOOK_CATALOG, parseQwertyDictEntries };
export type { CloudWordbookCatalogItem, RawQwertyDictEntry };

async function fetchRemoteDictJson(book: CloudWordbookCatalogItem): Promise<RawQwertyDictEntry[]> {
  // 1. Web primary path: same-origin Worker / serverless proxy (/api/wordbook-download)
  if (!isNativeApp()) {
    try {
      const proxyRes = await fetch(`/api/wordbook-download?id=${encodeURIComponent(book.id)}`);
      if (proxyRes.ok) {
        const data = (await proxyRes.json()) as RawQwertyDictEntry[];
        if (Array.isArray(data) && data.length > 50) {
          return data;
        }
      }
    } catch {
      // Fall through to direct jsDelivr CDN fallback
    }
  }

  // 2. Direct CDN path (works natively in Android APK via CapacitorHttp & browser CORS)
  for (const file of book.candidateFiles) {
    const urls = [
      `https://cdn.jsdelivr.net/gh/RealKai42/qwerty-learner@master/public/dicts/${file}`,
      `https://fastly.jsdelivr.net/gh/RealKai42/qwerty-learner@master/public/dicts/${file}`,
      `https://raw.githubusercontent.com/RealKai42/qwerty-learner/master/public/dicts/${file}`,
    ];
    for (const url of urls) {
      try {
        const res = await nativeAwareFetch(url);
        if (!res.ok) continue;
        const data = await res.json<RawQwertyDictEntry[]>();
        if (Array.isArray(data) && data.length > 50) {
          return data;
        }
      } catch {
        // Try next mirror
      }
    }
  }

  throw new Error(`词书「${book.name}」下载失败，请检查网络连接后重试。`);
}

export async function downloadAndInstallCloudWordbook(
  bookId: string,
  onProgress?: (stage: string) => void
): Promise<{ book: Wordbook; count: number }> {
  const catalogItem = CLOUD_WORDBOOK_CATALOG.find((item) => item.id === bookId);
  if (!catalogItem) {
    throw new Error(`未找到词书配置：${bookId}`);
  }

  onProgress?.('正在从云端节点拉取完整词库…');
  const rawEntries = await fetchRemoteDictJson(catalogItem);

  onProgress?.(`已拉取 ${rawEntries.length} 条词目，正在解析并合并本地助记…`);
  const existingWords = await db.words.where('wordbookId').equals(bookId).toArray();
  const curatedMap = new Map(existingWords.map((w) => [w.wordKey, w]));

  const normalizedWords = parseQwertyDictEntries(bookId, rawEntries, curatedMap);
  if (normalizedWords.length === 0) {
    throw new Error('词库数据解析为空，请重试。');
  }

  const existingBook = await db.wordbooks.get(bookId);
  const wordbookRecord: Wordbook = {
    id: bookId,
    name: catalogItem.name,
    subtitle: catalogItem.subtitle,
    category: catalogItem.category,
    cefrLevel: catalogItem.cefrLevel,
    totalWords: normalizedWords.length,
    isBuiltin: existingBook?.isBuiltin ?? false,
    sourceFile: existingBook?.sourceFile,
    createdAt: existingBook?.createdAt ?? Date.now(),
  };

  await db.words.where('wordbookId').equals(bookId).delete();
  const CHUNK_SIZE = 600;
  for (let i = 0; i < normalizedWords.length; i += CHUNK_SIZE) {
    const slice = normalizedWords.slice(i, i + CHUNK_SIZE);
    await db.words.bulkPut(slice);
    onProgress?.(
      `正在写入本地离线库：${Math.min(i + CHUNK_SIZE, normalizedWords.length)} / ${normalizedWords.length} 词…`
    );
  }
  await db.wordbooks.put(wordbookRecord);

  return { book: wordbookRecord, count: normalizedWords.length };
}
