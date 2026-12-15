const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export const onRequestGet = async (context: { request: Request }): Promise<Response> => {
  const url = new URL(context.request.url);
  const text = (url.searchParams.get('text') || '').replace(/\s+/g, ' ').trim().slice(0, 260);
  if (!text) {
    return new Response(JSON.stringify({ error: 'Missing text' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const accent = url.searchParams.get('accent') === 'uk' ? 'uk' : 'us';
  const lang = url.searchParams.get('lang') === 'zh' ? 'zh' : 'en';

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
      const buf = await upstream.arrayBuffer();
      if (buf.byteLength > 250) {
        return new Response(buf, {
          status: 200,
          headers: {
            'Content-Type': 'audio/mpeg',
            'Content-Length': String(buf.byteLength),
            'Cache-Control': 'public, max-age=86400',
          },
        });
      }
    } catch {
      // Try next
    }
  }

  return new Response(JSON.stringify({ error: 'TTS upstream unavailable' }), {
    status: 502,
    headers: { 'Content-Type': 'application/json' },
  });
};
