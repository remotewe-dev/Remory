import { describe, expect, it } from 'vitest';
import { extractJsonFromLlm } from '../jsonParser';
import { validateProxyTargetUrl } from '../proxySecurity';

describe('extractJsonFromLlm', () => {
  it('parses fenced JSON preceded by thinking tags and commentary', () => {
    const raw = `<think>Let me carefully format this JSON.</think>
Here is your result:
\`\`\`json
{
  "status": "ok",
  "items": [1, 2, 3,]
}
\`\`\`
Hope this helps!`;

    const parsed = extractJsonFromLlm<{ status: string; items: number[] }>(raw);
    expect(parsed.status).toBe('ok');
    expect(parsed.items).toEqual([1, 2, 3]);
  });

  it('extracts JSON array with nested braces in strings', () => {
    const raw = 'Output: [{"word":"adapt","note":"use {braces} safely"}]';
    const parsed = extractJsonFromLlm<Array<{ word: string; note: string }>>(raw);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].word).toBe('adapt');
    expect(parsed[0].note).toContain('{braces}');
  });

  it('throws readable error when no JSON exists', () => {
    expect(() => extractJsonFromLlm('Sorry, no JSON here')).toThrow();
  });
});

describe('validateProxyTargetUrl SSRF guard', () => {
  it('allows valid public HTTPS LLM endpoints', () => {
    expect(
      validateProxyTargetUrl('https://api.deepseek.com/v1/chat/completions').hostname
    ).toBe('api.deepseek.com');
    expect(
      validateProxyTargetUrl('https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions')
        .hostname
    ).toBe('dashscope.aliyuncs.com');
  });

  it('rejects non-HTTPS schemes and internal/private addresses', () => {
    expect(() => validateProxyTargetUrl('http://api.deepseek.com/v1/chat/completions')).toThrow();
    expect(() => validateProxyTargetUrl('https://localhost:8080/v1/chat/completions')).toThrow();
    expect(() => validateProxyTargetUrl('https://127.0.0.1/v1')).toThrow();
    expect(() => validateProxyTargetUrl('https://192.168.1.10/v1')).toThrow();
    expect(() => validateProxyTargetUrl('https://10.0.0.5/v1')).toThrow();
    expect(() => validateProxyTargetUrl('https://169.254.169.254/latest/meta-data')).toThrow();
    expect(() => validateProxyTargetUrl('https://service.internal/v1')).toThrow();
  });
});
