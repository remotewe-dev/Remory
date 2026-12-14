export const onRequestGet = async (context: { request: Request }): Promise<Response> => {
  const url = new URL(context.request.url);
  const word = (url.searchParams.get('word') || '')
    .replace(/[^a-zA-Z'\-\s]/g, '')
    .trim()
    .slice(0, 60);

  if (!word) {
    return new Response(JSON.stringify({ error: 'Invalid word' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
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

  return new Response(
    JSON.stringify({ word: matchedWord, explain, phoneticUs, phoneticUk, enDef }),
    {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=604800',
      },
    }
  );
};
