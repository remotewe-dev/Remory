import type { IncomingMessage, ServerResponse } from 'node:http';

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const parsed = new URL(req.url || '/', 'https://remory.local');
  const text = (parsed.searchParams.get('text') || '').replace(/\s+/g, ' ').trim().slice(0, 260);
  if (!text) {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'Missing text' }));
    return;
  }

  const accent = parsed.searchParams.get('accent') === 'uk' ? 'uk' : 'us';
  const lang = parsed.searchParams.get('lang') === 'zh' ? 'zh' : 'en';

  const candidates =
    lang === 'zh'
      ? [
          `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=zh-CN&q=${encodeURIComponent(text.slice(0, 180))}`,
          `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(text.slice(0, 180))}&le=zh`,
        ]
      : [
          `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(text)}&type=${accent === 'uk' ? '1' : '2'}&le=eng`,
          `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${accent === 'uk' ? 'en-GB' : 'en-US'}&q=${encodeURIComponent(text.slice(0, 190))}`,
        ];

  for (const target of candidates) {
    try {
      const upstream = await fetch(target, { headers: { 'User-Agent': BROWSER_UA } });
      if (!upstream.ok) continue;
      const ct = (upstream.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('text/html') || ct.includes('application/json')) continue;
      const buf = Buffer.from(await upstream.arrayBuffer());
      if (buf.byteLength > 250) {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'audio/mpeg');
        res.setHeader('Content-Length', String(buf.byteLength));
        res.setHeader('Cache-Control', 'public, max-age=86400');
        res.end(buf);
        return;
      }
    } catch {
      // Try next
    }
  }

  res.statusCode = 502;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ error: 'TTS upstream unavailable' }));
}
