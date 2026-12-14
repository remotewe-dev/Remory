/**
 * Robustly extracts a JSON object or array from an LLM text response.
 * Handles reasoning `<think>...</think>` blocks, markdown code fences,
 * leading/trailing prose, and trailing commas.
 */
export function extractJsonFromLlm<T>(rawText: string): T {
  let cleaned = rawText.trim();

  // Strip reasoning traces emitted by thinking models (e.g. DeepSeek-R1 / Qwen-Thinking)
  cleaned = cleaned.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

  // Unwrap markdown ```json ... ``` or ``` ... ``` fences if present
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    cleaned = fenceMatch[1].trim();
  }

  // Locate outermost JSON object or array
  const firstObj = cleaned.indexOf('{');
  const firstArr = cleaned.indexOf('[');
  let start = -1;
  let openChar = '{';
  let closeChar = '}';

  if (firstObj !== -1 && (firstArr === -1 || firstObj < firstArr)) {
    start = firstObj;
    openChar = '{';
    closeChar = '}';
  } else if (firstArr !== -1) {
    start = firstArr;
    openChar = '[';
    closeChar = ']';
  }

  if (start === -1) {
    throw new Error('模型返回内容中未找到合法 JSON 结构');
  }

  // Balanced bracket extraction ignoring strings
  let depth = 0;
  let inString = false;
  let escaped = false;
  let end = -1;

  for (let i = start; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === openChar) {
      depth += 1;
    } else if (ch === closeChar) {
      depth -= 1;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }

  const candidate = (end !== -1 ? cleaned.slice(start, end + 1) : cleaned.slice(start)).trim();

  try {
    return JSON.parse(candidate) as T;
  } catch {
    // Fallback repair: remove trailing commas before } or ]
    const repaired = candidate.replace(/,\s*([}\]])/g, '$1');
    try {
      return JSON.parse(repaired) as T;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'JSON parse error';
      throw new Error(`AI 返回 JSON 解析失败：${msg}`);
    }
  }
}
