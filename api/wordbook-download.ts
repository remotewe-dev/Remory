import type { IncomingMessage, ServerResponse } from 'node:http';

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

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const parsed = new URL(req.url || '/', 'https://lexiflow.local');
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
      `https://raw.githubusercontent.com/RealKai42/qwerty-learner/master/public/dicts/${file}`,
      `https://cdn.jsdelivr.net/gh/RealKai42/qwerty-learner@master/public/dicts/${file}`,
    ];
    for (const mirror of mirrors) {
      try {
        const upstream = await fetch(mirror);
        if (!upstream.ok) continue;
        const text = await upstream.text();
        if (text.trim().startsWith('[') && text.length > 500) {
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Cache-Control', 'public, max-age=86400');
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
}
