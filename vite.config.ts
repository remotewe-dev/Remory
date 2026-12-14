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

function devAiProxyPlugin(): Plugin {
  return {
    name: 'lexiflow-dev-ai-proxy',
    configureServer(server) {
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
        name: 'LexiFlow 语流记词',
        short_name: 'LexiFlow',
        description: '基于 FSRS 遗忘曲线与 AI 语境工坊的科学英语学习应用',
        theme_color: '#4F46E5',
        background_color: '#FAF9F6',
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
