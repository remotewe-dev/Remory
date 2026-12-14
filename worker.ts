// Cloudflare Worker entry: serves /api/ai-proxy (stateless CORS proxy with SSRF guard)
// and delegates all other routes to static SPA assets in ./dist.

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
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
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

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/api/ai-proxy') {
      return handleAiProxy(request);
    }
    return env.ASSETS.fetch(request);
  },
};
