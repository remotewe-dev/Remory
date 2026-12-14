import type { IncomingMessage, ServerResponse } from 'node:http';

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const parsed = new URL(req.url || '/', 'https://remory.local');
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
          entries.find((e) => (e.entry || '').toLowerCase() === word.toLowerCase()) ?? entries[0];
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
  res.setHeader('Cache-Control', 'public, max-age=604800');
  res.end(JSON.stringify({ word: matchedWord, explain, phoneticUs, phoneticUk, enDef }));
}
