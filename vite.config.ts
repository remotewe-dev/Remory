import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import type { IncomingMessage, ServerResponse } from 'node:http';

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

function validateTargetUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS target URLs are allowed.');
  }
  const hostname = parsed.hostname.toLowerCase();
  if (PRIVATE_HOST_PATTERNS.some((re) => re.test(hostname))) {
    throw new Error('Target host is not permitted.');
  }
  return parsed;
}

function readRequestBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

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

function devAiProxyPlugin(): Plugin {
  return {
    name: 'lexiflow-dev-ai-proxy',
    configureServer(server) {
      server.middlewares.use('/api/dict-lookup', async (req: IncomingMessage, res: ServerResponse) => {
        const parsed = new URL(req.url || '/', 'http://localhost');
        const word = (parsed.searchParams.get('word') || '')
          .replace(/[^a-zA-Z'\-\s]/g, '')
          .trim()
          .slice(0, 60);
        if (!word) {
          res.statusCode = 400;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'Invalid word' }));
          return;
        }
        let explain = '';
        let matchedWord = word;
        let phoneticUs = '';
        let phoneticUk = '';
        let enDef = '';

        await Promise.all([
          fetch(
            `https://dict.youdao.com/suggest?num=3&ver=3.0&doctype=json&cache=false&le=en&q=${encodeURIComponent(word)}`
          )
            .then(async (r) => {
              if (!r.ok) return;
              const d = (await r.json()) as {
                data?: { entries?: Array<{ entry?: string; explain?: string }> };
              };
              const entries = d.data?.entries ?? [];
              const exact =
                entries.find((e) => (e.entry || '').toLowerCase() === word.toLowerCase()) ??
                entries[0];
              if (exact?.explain) {
                explain = exact.explain.trim();
                matchedWord = exact.entry || word;
              }
            })
            .catch(() => {}),
          fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word.toLowerCase())}`)
            .then(async (r) => {
              if (!r.ok) return;
              const arr = (await r.json()) as Array<{
                phonetic?: string;
                phonetics?: Array<{ text?: string }>;
                meanings?: Array<{ definitions?: Array<{ definition?: string }> }>;
              }>;
              const first = arr[0];
              if (!first) return;
              const ph = first.phonetic || first.phonetics?.find((p) => p.text)?.text || '';
              phoneticUs = ph;
              phoneticUk = ph;
              enDef = first.meanings?.[0]?.definitions?.[0]?.definition || '';
            })
            .catch(() => {}),
        ]);

        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ word: matchedWord, explain, phoneticUs, phoneticUk, enDef }));
      });

      server.middlewares.use('/api/wordbook-download', async (req: IncomingMessage, res: ServerResponse) => {
        const parsed = new URL(req.url || '/', 'http://localhost');
        const id = (parsed.searchParams.get('id') || '').trim().toLowerCase();
        const candidates = WORDBOOK_FILE_ALLOWLIST[id];
        if (!candidates) {
          res.statusCode = 400;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'Unknown wordbook id' }));
          return;
        }
        for (const file of candidates) {
          const mirrors = [
            `https://cdn.jsdelivr.net/gh/RealKai42/qwerty-learner@master/public/dicts/${file}`,
            `https://raw.githubusercontent.com/RealKai42/qwerty-learner/master/public/dicts/${file}`,
          ];
          for (const mirror of mirrors) {
            try {
              const upstream = await fetch(mirror);
              if (!upstream.ok) continue;
              const text = await upstream.text();
              if (text.trim().startsWith('[') && text.length > 500) {
                res.statusCode = 200;
                res.setHeader('Content-Type', 'application/json; charset=utf-8');
                res.end(text);
                return;
              }
            } catch {
              // Try next mirror
            }
          }
        }
        res.statusCode = 502;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ error: 'All wordbook mirrors failed' }));
      });

      server.middlewares.use('/api/ai-proxy', async (req: IncomingMessage, res: ServerResponse) => {
        if (req.method === 'OPTIONS') {
          res.statusCode = 204;
          res.end();
          return;
        }
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'Method Not Allowed' }));
          return;
        }

        try {
          const raw = await readRequestBody(req);
          const body = JSON.parse(raw) as {
            targetUrl?: string;
            headers?: Record<string, string>;
            payload?: unknown;
          };

          if (!body.targetUrl) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'Missing targetUrl' }));
            return;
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

          const contentType = upstream.headers.get('content-type') || 'application/json';
          const text = await upstream.text();
          res.statusCode = upstream.status;
          res.setHeader('Content-Type', contentType);
          res.end(text);
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Proxy request failed';
          res.statusCode = 502;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: message }));
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    devAiProxyPlugin(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icons/icon.svg', 'wordbooks/*.json'],
      manifest: {
        name: 'Remory 遥记',
        short_name: 'Remory',
        description: '基于 FSRS 记忆曲线与语境短文练习的极简英语学习应用',
        theme_color: '#F5F5F7',
        background_color: '#F5F5F7',
        display: 'standalone',
        start_url: '/',
        icons: [
          {
            src: '/icons/icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,json}'],
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [
          {
            urlPattern: /\/wordbooks\/.*\.json$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'lexiflow-wordbooks',
              expiration: {
                maxEntries: 20,
                maxAgeSeconds: 60 * 60 * 24 * 30,
              },
            },
          },
        ],
      },
    }),
  ],
});
