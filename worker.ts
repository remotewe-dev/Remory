// Cloudflare Worker entry:
// 1. /api/ai-proxy          -> stateless CORS proxy for LLM APIs with SSRF guard
// 2. /api/wordbook-download -> allowlisted open-source full exam wordbook downloader (multi-CDN)
// 3. /api/dict-lookup       -> fast free English-Chinese word lookup with phonetics
// 4. /api/tts               -> reliable multi-source MP3 pronunciation stream (EN/ZH, Range-aware)
// 5. /api/sync              -> E2E-encrypted cross-device sync backed by Cloudflare KV (SYNC_KV)
// 6. /api/ai-free           -> Built-in free AI (optional Secret key -> Cloudflare Workers AI env.AI)
// 7. All other routes       -> static SPA assets in ./dist

interface KvNamespaceLike {
  get(key: string, type?: 'text'): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
}

interface WorkersAiLike {
  run(model: string, inputs: Record<string, unknown>): Promise<unknown>;
}

interface WorkerEnv {
  ASSETS: {
    fetch(request: Request): Promise<Response>;
  };
  SYNC_KV?: KvNamespaceLike;
  AI?: WorkersAiLike;
  DEFAULT_AI_API_KEY?: string;
  DEFAULT_AI_BASE_URL?: string;
  DEFAULT_AI_MODEL?: string;
}

const PRIVATE_HOST_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^0\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^\[?::1\]?$/i,
  /^\[?fc/i,
  /^\[?fd/i,
  /^\[?fe80/i,
  /\.local$/i,
  /\.internal$/i,
];

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Sync-Vault, X-Sync-Auth',
};

const WORDBOOK_FILE_ALLOWLIST: Record<string, string[]> = {
  cet4: ['CET4_T.json', 'CET4_3_T.json'],
  cet6: ['CET6_T.json', 'CET6_3_T.json'],
  kaoyan: ['KaoYan_3_T.json', 'KaoYan_2_T.json', 'KaoYan_2024.json'],
  ielts: ['IELTS_3_T.json', 'IELTS_2_T.json'],
  toefl: ['TOEFL_3_T.json', 'TOEFL_2_T.json'],
  gaokao: ['GaoKao_3500.json', 'GaoKaoZhenTiHeXinGaoPin.json'],
  tem4: ['Level4luan_2_T.json', 'Level4_3_T.json'],
  tem8: ['Level8luan_2_T.json', 'Level8_3_T.json'],
  'oxford-3000': ['Oxford3000.json', 'CET4_T.json'],
  'oxford-5000': ['Oxford5000.json'],
  bec: ['BEC_2_T.json', 'BEC_3_T.json'],
  sat: ['SAT_3_T.json', 'SAT_2_T.json'],
  gre: ['GRE_3_T.json', 'GRE_2_T.json'],
};

function validateTargetUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS target URLs are permitted.');
  }
  const hostname = parsed.hostname.toLowerCase();
  if (PRIVATE_HOST_PATTERNS.some((re) => re.test(hostname))) {
    throw new Error('Target host is blocked by SSRF policy.');
  }
  return parsed;
}

async function handleWordbookDownload(request: Request): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (request.method !== 'GET') {
    return new Response(JSON.stringify({ error: 'Method Not Allowed' }), {
      status: 405,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  const url = new URL(request.url);
  const id = (url.searchParams.get('id') || '').trim().toLowerCase();
  const candidates = WORDBOOK_FILE_ALLOWLIST[id];
  if (!candidates) {
    return new Response(JSON.stringify({ error: 'Unknown wordbook id' }), {
      status: 400,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  for (const file of candidates) {
    const mirrors = [
      `https://raw.githubusercontent.com/RealKai42/qwerty-learner/master/public/dicts/${file}`,
      `https://cdn.jsdelivr.net/gh/RealKai42/qwerty-learner@master/public/dicts/${file}`,
      `https://fastly.jsdelivr.net/gh/RealKai42/qwerty-learner@master/public/dicts/${file}`,
    ];
    for (const mirror of mirrors) {
      try {
        const upstream = await fetch(mirror, {
          headers: { 'User-Agent': 'LexiFlow-Wordbook-Fetcher/1.0' },
        });
        if (!upstream.ok) continue;
        const text = await upstream.text();
        if (text.trim().startsWith('[') && text.length > 500) {
          return new Response(text, {
            status: 200,
            headers: {
              ...CORS_HEADERS,
              'Content-Type': 'application/json; charset=utf-8',
              'Cache-Control': 'public, max-age=86400',
            },
          });
        }
      } catch {
        // Try next mirror
      }
    }
  }

  return new Response(JSON.stringify({ error: 'All wordbook mirrors failed' }), {
    status: 502,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

async function handleAiProxy(request: Request): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (request.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method Not Allowed' }), {
      status: 405,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  try {
    const body = (await request.json()) as {
      targetUrl?: string;
      headers?: Record<string, string>;
      payload?: unknown;
    };

    if (!body.targetUrl) {
      return new Response(JSON.stringify({ error: 'Missing targetUrl' }), {
        status: 400,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    const safeUrl = validateTargetUrl(body.targetUrl);
    const forwardHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
    };

    if (body.headers) {
      for (const [key, value] of Object.entries(body.headers)) {
        const lower = key.toLowerCase();
        if (
          lower === 'authorization' ||
          lower === 'x-api-key' ||
          lower === 'http-referer' ||
          lower === 'x-title'
        ) {
          forwardHeaders[key] = value;
        }
      }
    }

    const upstream = await fetch(safeUrl.toString(), {
      method: 'POST',
      headers: forwardHeaders,
      body: JSON.stringify(body.payload ?? {}),
    });

    const text = await upstream.text();
    const contentType = upstream.headers.get('content-type') || 'application/json';
    return new Response(text, {
      status: upstream.status,
      headers: { ...CORS_HEADERS, 'Content-Type': contentType },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Proxy request failed';
    return new Response(JSON.stringify({ error: message }), {
      status: 502,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }
}

async function handleDictLookup(request: Request): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  const url = new URL(request.url);
  const rawWord = (url.searchParams.get('word') || '').trim();
  const word = rawWord.replace(/[^a-zA-Z'\-\s]/g, '').trim().slice(0, 60);
  if (!word) {
    return new Response(JSON.stringify({ error: 'Invalid word' }), {
      status: 400,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  let zhExplain = '';
  let matchedWord = word;
  let phoneticUs = '';
  let phoneticUk = '';
  let enDef = '';
  let freeDictPos = '';

  const POS_ABBR_MAP: Record<string, string> = {
    noun: 'n.',
    verb: 'v.',
    adjective: 'adj.',
    adverb: 'adv.',
    preposition: 'prep.',
    conjunction: 'conj.',
    pronoun: 'pron.',
    interjection: 'int.',
    determiner: 'det.',
    article: 'art.',
    numeral: 'num.',
  };

  const youdaoPromise = fetch(
    `https://dict.youdao.com/suggest?num=3&ver=3.0&doctype=json&cache=false&le=en&q=${encodeURIComponent(word)}`,
    { headers: { 'User-Agent': 'Remory-Dict/1.0' } }
  )
    .then(async (r) => {
      if (!r.ok) return;
      const data = (await r.json()) as {
        data?: { entries?: Array<{ entry?: string; explain?: string }> };
      };
      const entries = data.data?.entries ?? [];
      const exact =
        entries.find((e) => (e.entry || '').toLowerCase() === word.toLowerCase()) ?? entries[0];
      if (exact?.explain) {
        zhExplain = exact.explain.trim();
        matchedWord = exact.entry || word;
      }
    })
    .catch(() => {});

  const freeDictPromise = fetch(
    `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word.toLowerCase())}`
  )
    .then(async (r) => {
      if (!r.ok) return;
      const arr = (await r.json()) as Array<{
        phonetic?: string;
        phonetics?: Array<{ text?: string; audio?: string }>;
        meanings?: Array<{
          partOfSpeech?: string;
          definitions?: Array<{ definition?: string }>;
        }>;
      }>;
      const first = arr[0];
      if (!first) return;
      const phList = first.phonetics ?? [];
      const us = phList.find((p) => p.text && p.audio?.includes('-us'))?.text;
      const uk = phList.find((p) => p.text && p.audio?.includes('-uk'))?.text;
      const fallbackPh = first.phonetic || phList.find((p) => p.text)?.text || '';
      phoneticUs = us || fallbackPh;
      phoneticUk = uk || fallbackPh;
      enDef = first.meanings?.[0]?.definitions?.[0]?.definition || '';
      const posSet = Array.from(
        new Set(
          (first.meanings ?? [])
            .map((m) => POS_ABBR_MAP[(m.partOfSpeech || '').toLowerCase()] || '')
            .filter(Boolean)
        )
      ).slice(0, 2);
      freeDictPos = posSet.join('/');
    })
    .catch(() => {});

  await Promise.all([youdaoPromise, freeDictPromise]);

  // Extract POS tags from Youdao explain if present (e.g. "n. 打字机" or "n. 广告；v. 登广告")
  const youdaoPosMatches = Array.from(
    zhExplain.matchAll(/(?:^|[;\s；])(n|v|vt|vi|adj|adv|prep|conj|pron|art|int|num|aux)\./gi)
  ).map((m) => `${m[1].toLowerCase()}.`);
  const youdaoPos = Array.from(new Set(youdaoPosMatches)).slice(0, 2).join('/');
  const resolvedPos = youdaoPos || freeDictPos;

  // Fallback to MyMemory free EN->ZH translation if Youdao missed
  if (!zhExplain) {
    try {
      const mmRes = await fetch(
        `https://api.mymemory.translated.net/get?q=${encodeURIComponent(word)}&langpair=en|zh-CN`
      );
      if (mmRes.ok) {
        const mm = (await mmRes.json()) as {
          responseData?: { translatedText?: string };
        };
        const translated = (mm.responseData?.translatedText || '').trim();
        if (translated && translated.toLowerCase() !== word.toLowerCase()) {
          zhExplain = translated;
        }
      }
    } catch {
      // Ignore fallback error
    }
  }

  return new Response(
    JSON.stringify({
      word: matchedWord,
      pos: resolvedPos,
      explain: zhExplain,
      phoneticUs,
      phoneticUk,
      enDef,
    }),
    {
      status: 200,
      headers: {
        ...CORS_HEADERS,
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=604800',
      },
    }
  );
}

const TTS_BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function buildAudioRangeResponse(request: Request, buf: ArrayBuffer): Response {
  const total = buf.byteLength;
  const rangeHeader = request.headers.get('range');
  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
    if (match) {
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
      if (start >= 0 && start <= end && end < total) {
        const slice = buf.slice(start, end + 1);
        return new Response(slice, {
          status: 206,
          headers: {
            ...CORS_HEADERS,
            'Content-Type': 'audio/mpeg',
            'Accept-Ranges': 'bytes',
            'Content-Range': `bytes ${start}-${end}/${total}`,
            'Content-Length': String(slice.byteLength),
            'Cache-Control': 'public, max-age=86400',
          },
        });
      }
    }
  }
  return new Response(buf, {
    status: 200,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': 'audio/mpeg',
      'Accept-Ranges': 'bytes',
      'Content-Length': String(total),
      'Cache-Control': 'public, max-age=86400',
    },
  });
}

async function fetchValidAudioBuffer(targetUrl: string): Promise<ArrayBuffer | null> {
  try {
    const res = await fetch(targetUrl, {
      headers: {
        'User-Agent': TTS_BROWSER_UA,
        Accept: 'audio/mpeg, audio/*;q=0.9, */*;q=0.5',
      },
    });
    if (!res.ok) return null;
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('text/html') || ct.includes('application/json')) return null;
    const buf = await res.arrayBuffer();
    return buf.byteLength > 250 ? buf : null;
  } catch {
    return null;
  }
}

async function handleTts(request: Request): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(JSON.stringify({ error: 'Method Not Allowed' }), {
      status: 405,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  const url = new URL(request.url);
  const rawText = (url.searchParams.get('text') || '').replace(/\s+/g, ' ').trim();
  const text = rawText.slice(0, 260);
  if (!text) {
    return new Response(JSON.stringify({ error: 'Missing text' }), {
      status: 400,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  const accent = url.searchParams.get('accent') === 'uk' ? 'uk' : 'us';
  const lang = url.searchParams.get('lang') === 'zh' ? 'zh' : 'en';

  const candidates: string[] = [];
  if (lang === 'zh') {
    candidates.push(
      `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=zh-CN&q=${encodeURIComponent(text.slice(0, 180))}`,
      `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(text.slice(0, 180))}&le=zh`
    );
  } else {
    const youdaoType = accent === 'uk' ? '1' : '2';
    const googleLang = accent === 'uk' ? 'en-GB' : 'en-US';
    candidates.push(
      `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(text)}&type=${youdaoType}&le=eng`,
      `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${googleLang}&q=${encodeURIComponent(text.slice(0, 190))}`
    );
  }

  for (const candidate of candidates) {
    const buf = await fetchValidAudioBuffer(candidate);
    if (buf) {
      return buildAudioRangeResponse(request, buf);
    }
  }

  // Last resort for single English words: Free Dictionary human MP3
  if (lang === 'en' && !text.includes(' ')) {
    try {
      const dictRes = await fetch(
        `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(text.toLowerCase())}`
      );
      if (dictRes.ok) {
        const entries = (await dictRes.json()) as Array<{
          phonetics?: Array<{ audio?: string }>;
        }>;
        const urls: string[] = [];
        for (const e of entries) {
          for (const p of e.phonetics ?? []) {
            if (p.audio && p.audio.startsWith('http')) urls.push(p.audio);
          }
        }
        const preferred = accent === 'uk' ? '-uk' : '-us';
        const picked = urls.find((u) => u.toLowerCase().includes(preferred)) ?? urls[0];
        if (picked) {
          const buf = await fetchValidAudioBuffer(picked);
          if (buf) return buildAudioRangeResponse(request, buf);
        }
      }
    } catch {
      // Fall through to 502
    }
  }

  return new Response(JSON.stringify({ error: 'TTS upstream unavailable' }), {
    status: 502,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

const HEX_64_RE = /^[a-f0-9]{64}$/;
const MAX_SYNC_BODY_BYTES = 4 * 1024 * 1024; // 4 MB safety ceiling

interface StoredSyncEnvelope {
  version: 1;
  authHash: string;
  updatedAt: number;
  revision: number;
  deviceId: string;
  iv: string;
  ciphertext: string;
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function handleCloudSync(request: Request, env: WorkerEnv): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const jsonHeaders = {
    ...CORS_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  };

  if (!env.SYNC_KV) {
    return new Response(
      JSON.stringify({
        configured: false,
        error: '云端 KV 尚未绑定：请在 Cloudflare 创建 KV 并在 wrangler.jsonc 绑定 SYNC_KV。',
      }),
      { status: 503, headers: jsonHeaders }
    );
  }

  const url = new URL(request.url);
  if (request.method === 'GET' && url.searchParams.get('ping') === '1') {
    return new Response(JSON.stringify({ configured: true, ok: true }), {
      status: 200,
      headers: jsonHeaders,
    });
  }

  const vaultId = (request.headers.get('X-Sync-Vault') || '').trim().toLowerCase();
  const authHash = (request.headers.get('X-Sync-Auth') || '').trim().toLowerCase();
  if (!HEX_64_RE.test(vaultId) || !HEX_64_RE.test(authHash)) {
    return new Response(JSON.stringify({ error: '无效的同步凭证格式' }), {
      status: 400,
      headers: jsonHeaders,
    });
  }

  const kvKey = `sync:v1:${vaultId}`;

  if (request.method === 'GET') {
    const raw = await env.SYNC_KV.get(kvKey, 'text');
    if (!raw) {
      return new Response(JSON.stringify({ configured: true, exists: false }), {
        status: 200,
        headers: jsonHeaders,
      });
    }
    try {
      const stored = JSON.parse(raw) as StoredSyncEnvelope;
      if (!stored.authHash || !timingSafeEqual(stored.authHash, authHash)) {
        return new Response(JSON.stringify({ error: '同步口令校验失败，请检查各端是否一致' }), {
          status: 403,
          headers: jsonHeaders,
        });
      }
      return new Response(
        JSON.stringify({
          configured: true,
          exists: true,
          updatedAt: stored.updatedAt,
          revision: stored.revision,
          deviceId: stored.deviceId,
          iv: stored.iv,
          ciphertext: stored.ciphertext,
        }),
        { status: 200, headers: jsonHeaders }
      );
    } catch {
      return new Response(JSON.stringify({ error: '云端密文格式异常' }), {
        status: 500,
        headers: jsonHeaders,
      });
    }
  }

  if (request.method === 'PUT') {
    const rawBody = await request.text();
    if (rawBody.length > MAX_SYNC_BODY_BYTES) {
      return new Response(JSON.stringify({ error: '同步数据包超过 4MB 上限' }), {
        status: 413,
        headers: jsonHeaders,
      });
    }

    let body: { iv?: string; ciphertext?: string; deviceId?: string };
    try {
      body = JSON.parse(rawBody) as { iv?: string; ciphertext?: string; deviceId?: string };
    } catch {
      return new Response(JSON.stringify({ error: 'Invalid JSON body' }), {
        status: 400,
        headers: jsonHeaders,
      });
    }

    if (
      typeof body.iv !== 'string' ||
      body.iv.length < 8 ||
      body.iv.length > 64 ||
      typeof body.ciphertext !== 'string' ||
      body.ciphertext.length < 16
    ) {
      return new Response(JSON.stringify({ error: '缺少有效的加密数据' }), {
        status: 400,
        headers: jsonHeaders,
      });
    }

    let prevRevision = 0;
    const existingRaw = await env.SYNC_KV.get(kvKey, 'text');
    if (existingRaw) {
      try {
        const existing = JSON.parse(existingRaw) as StoredSyncEnvelope;
        if (existing.authHash && !timingSafeEqual(existing.authHash, authHash)) {
          return new Response(JSON.stringify({ error: '同步口令校验失败，拒绝写入' }), {
            status: 403,
            headers: jsonHeaders,
          });
        }
        prevRevision = typeof existing.revision === 'number' ? existing.revision : 0;
      } catch {
        // Allow overwriting corrupted envelope
      }
    }

    const updatedAt = Date.now();
    const revision = prevRevision + 1;
    const envelope: StoredSyncEnvelope = {
      version: 1,
      authHash,
      updatedAt,
      revision,
      deviceId: typeof body.deviceId === 'string' ? body.deviceId.slice(0, 48) : 'unknown',
      iv: body.iv,
      ciphertext: body.ciphertext,
    };

    await env.SYNC_KV.put(kvKey, JSON.stringify(envelope));
    return new Response(
      JSON.stringify({
        ok: true,
        updatedAt,
        revision,
      }),
      { status: 200, headers: jsonHeaders }
    );
  }

  if (request.method === 'DELETE') {
    const existingRaw = await env.SYNC_KV.get(kvKey, 'text');
    if (existingRaw) {
      try {
        const existing = JSON.parse(existingRaw) as StoredSyncEnvelope;
        if (existing.authHash && !timingSafeEqual(existing.authHash, authHash)) {
          return new Response(JSON.stringify({ error: '同步口令校验失败' }), {
            status: 403,
            headers: jsonHeaders,
          });
        }
      } catch {
        // Ignore parse failure on delete
      }
    }
    await env.SYNC_KV.delete(kvKey);
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: jsonHeaders });
  }

  return new Response(JSON.stringify({ error: 'Method Not Allowed' }), {
    status: 405,
    headers: jsonHeaders,
  });
}

const WORKERS_AI_ALLOWED_MODELS = [
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  '@cf/google/gemma-3-12b-it',
  '@cf/google/gemma-4-26b-a4b-it',
  '@cf/meta/llama-4-scout-17b-16e-instruct',
  '@cf/meta/llama-3.1-8b-instruct-fp8',
  '@cf/meta/llama-3.1-8b-instruct',
  '@cf/qwen/qwen3.8-27b',
] as const;

// Fast, high-quality non-reasoning models first so single-word & interactive requests finish in 1-3s
const WORKERS_AI_FAST_CASCADE = [
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  '@cf/google/gemma-3-12b-it',
  '@cf/meta/llama-3.1-8b-instruct-fp8',
  '@cf/meta/llama-3.1-8b-instruct',
] as const;

const WORKERS_AI_RICH_CASCADE = [
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  '@cf/google/gemma-4-26b-a4b-it',
  '@cf/google/gemma-3-12b-it',
  '@cf/meta/llama-3.1-8b-instruct-fp8',
] as const;

function extractTextFromContentField(field: unknown): string {
  if (typeof field === 'string') return field;
  if (Array.isArray(field)) {
    return field
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string') {
          return (part as { text: string }).text;
        }
        return '';
      })
      .join('');
  }
  if (field && typeof field === 'object') {
    try {
      return JSON.stringify(field);
    } catch {
      return '';
    }
  }
  return '';
}

function extractWorkersAiText(result: unknown): string {
  if (typeof result === 'string') {
    return result.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  }
  if (!result || typeof result !== 'object') return '';
  const obj = result as {
    response?: unknown;
    message?: { content?: unknown };
    choices?: Array<{ message?: { content?: unknown } }>;
  };

  let text = '';
  if (obj.response !== undefined && obj.response !== null) {
    text = extractTextFromContentField(obj.response);
  }
  if (!text && obj.message?.content !== undefined) {
    text = extractTextFromContentField(obj.message.content);
  }
  if (!text && Array.isArray(obj.choices) && obj.choices[0]?.message?.content !== undefined) {
    text = extractTextFromContentField(obj.choices[0].message.content);
  }
  return text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

function runWithTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`模型响应超时 (${Math.round(timeoutMs / 1000)}s)`));
    }, timeoutMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function handleBuiltInFreeAi(request: Request, env: WorkerEnv): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const jsonHeaders = {
    ...CORS_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  };

  if (request.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method Not Allowed' }), {
      status: 405,
      headers: jsonHeaders,
    });
  }

  let body: {
    model?: string;
    messages?: Array<{ role?: string; content?: string }>;
    temperature?: number;
    max_tokens?: number;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON request body' }), {
      status: 400,
      headers: jsonHeaders,
    });
  }

  if (!Array.isArray(body.messages) || body.messages.length === 0 || body.messages.length > 40) {
    return new Response(JSON.stringify({ error: 'Invalid messages array' }), {
      status: 400,
      headers: jsonHeaders,
    });
  }

  const sanitizedMessages = body.messages
    .filter((m) => m && typeof m.content === 'string' && typeof m.role === 'string')
    .map((m) => ({
      role: m.role === 'system' || m.role === 'assistant' ? m.role : 'user',
      content: (m.content ?? '').slice(0, 14000),
    }));

  if (sanitizedMessages.length === 0) {
    return new Response(JSON.stringify({ error: 'Empty messages' }), {
      status: 400,
      headers: jsonHeaders,
    });
  }

  const temperature =
    typeof body.temperature === 'number'
      ? Math.min(1.5, Math.max(0, body.temperature))
      : 0.7;
  const maxTokens =
    typeof body.max_tokens === 'number'
      ? Math.min(4096, Math.max(64, Math.round(body.max_tokens)))
      : 2200;

  // Tier 1 (optional): if owner configured a private Cloudflare Worker Secret DEFAULT_AI_API_KEY
  if (env.DEFAULT_AI_API_KEY && env.DEFAULT_AI_API_KEY.trim()) {
    try {
      const base = (
        env.DEFAULT_AI_BASE_URL ||
        'https://generativelanguage.googleapis.com/v1beta/openai'
      )
        .trim()
        .replace(/\/+$/, '');
      const endpoint = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
      validateTargetUrl(endpoint);
      const secretModel = (env.DEFAULT_AI_MODEL || 'gemini-3.5-flash-lite').trim();
      const upstream = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${env.DEFAULT_AI_API_KEY.trim()}`,
        },
        body: JSON.stringify({
          model: secretModel,
          messages: sanitizedMessages,
          temperature,
          max_tokens: maxTokens,
        }),
      });
      if (upstream.ok) {
        const text = await upstream.text();
        return new Response(text, { status: 200, headers: jsonHeaders });
      }
    } catch {
      // Fall through cleanly to zero-config Cloudflare Workers AI below
    }
  }

  // Tier 2 (zero-config built-in): Cloudflare Workers AI free daily 10,000 Neurons
  if (!env.AI) {
    return new Response(
      JSON.stringify({
        error:
          '当前环境未绑定 Cloudflare Workers AI（env.AI）。请部署到 Cloudflare Workers 或在设置中切换为自定义 API Key。',
      }),
      { status: 503, headers: jsonHeaders }
    );
  }

  const requested = (body.model || 'auto').trim();
  const isFastRequest = maxTokens <= 800;
  const defaultCascade = isFastRequest ? WORKERS_AI_FAST_CASCADE : WORKERS_AI_RICH_CASCADE;
  const perModelTimeoutMs = isFastRequest ? 10000 : 22000;

  const candidates: string[] = [];
  if (
    requested !== 'auto' &&
    (WORKERS_AI_ALLOWED_MODELS as readonly string[]).includes(requested)
  ) {
    candidates.push(requested);
  }
  for (const fallback of defaultCascade) {
    if (!candidates.includes(fallback)) {
      candidates.push(fallback);
    }
  }

  let lastErr = 'Workers AI 暂不可用';
  for (const modelId of candidates) {
    try {
      const aiInputs: Record<string, unknown> = {
        messages: sanitizedMessages,
        temperature,
        max_tokens: maxTokens,
      };
      if (modelId.includes('gemma-4') || modelId.includes('qwen3')) {
        aiInputs.chat_template_kwargs = { enable_thinking: false };
      }
      const aiRes = await runWithTimeout(env.AI.run(modelId, aiInputs), perModelTimeoutMs);
      const content = extractWorkersAiText(aiRes);
      if (content) {
        return new Response(
          JSON.stringify({
            id: `cf-ai-${Date.now()}`,
            model: modelId,
            provider: 'cloudflare-workers-ai',
            choices: [
              {
                index: 0,
                message: {
                  role: 'assistant',
                  content,
                },
                finish_reason: 'stop',
              },
            ],
          }),
          { status: 200, headers: jsonHeaders }
        );
      }
      lastErr = `${modelId} 返回空内容`;
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
    }
  }

  return new Response(
    JSON.stringify({
      error: `内置免费 AI 暂不可用（可能是今日免费额度已用完或节点繁忙）：${lastErr}`,
    }),
    { status: 502, headers: jsonHeaders }
  );
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/api/ai-proxy') {
      return handleAiProxy(request);
    }
    if (url.pathname === '/api/ai-free') {
      return handleBuiltInFreeAi(request, env);
    }
    if (url.pathname === '/api/wordbook-download') {
      return handleWordbookDownload(request);
    }
    if (url.pathname === '/api/dict-lookup') {
      return handleDictLookup(request);
    }
    if (url.pathname === '/api/tts') {
      return handleTts(request);
    }
    if (url.pathname === '/api/sync') {
      return handleCloudSync(request, env);
    }
    return env.ASSETS.fetch(request);
  },
};
