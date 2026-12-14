// Cloudflare Worker entry:
// 1. /api/ai-proxy          -> stateless CORS proxy for LLM APIs with SSRF guard
// 2. /api/wordbook-download -> allowlisted open-source full exam wordbook downloader (multi-CDN)
// 3. /api/dict-lookup       -> fast free English-Chinese word lookup with phonetics
// 4. All other routes       -> static SPA assets in ./dist

interface WorkerEnv {
  ASSETS: {
    fetch(request: Request): Promise<Response>;
  };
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
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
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
        meanings?: Array<{ definitions?: Array<{ definition?: string }> }>;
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
    })
    .catch(() => {});

  await Promise.all([youdaoPromise, freeDictPromise]);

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

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/api/ai-proxy') {
      return handleAiProxy(request);
    }
    if (url.pathname === '/api/wordbook-download') {
      return handleWordbookDownload(request);
    }
    if (url.pathname === '/api/dict-lookup') {
      return handleDictLookup(request);
    }
    return env.ASSETS.fetch(request);
  },
};
