// Runtime platform detection & Capacitor native HTTP adapter (zero compile-time native dependency)

interface CapacitorHttpRequestOptions {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  data?: unknown;
  responseType?: 'text' | 'json' | 'blob' | 'arraybuffer';
}

interface CapacitorHttpPluginResponse {
  status: number;
  data: unknown;
  headers?: Record<string, string>;
}

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  Plugins?: {
    CapacitorHttp?: {
      request: (options: CapacitorHttpRequestOptions) => Promise<CapacitorHttpPluginResponse>;
    };
  };
}

function getCapacitorGlobal(): CapacitorGlobal | null {
  if (typeof window === 'undefined') return null;
  const cap = (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
  return cap ?? null;
}

export function isNativeApp(): boolean {
  return Boolean(getCapacitorGlobal()?.isNativePlatform?.());
}

export interface SimpleFetchResponse {
  ok: boolean;
  status: number;
  text: () => Promise<string>;
  json: <T = unknown>() => Promise<T>;
}

/**
 * Uses CapacitorHttp natively when running inside the Android/iOS APK (completely bypassing
 * WebView CORS while leaving local WebView asset fetches untouched), and standard fetch on Web.
 */
export async function nativeAwareFetch(
  url: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  }
): Promise<SimpleFetchResponse> {
  const cap = getCapacitorGlobal();
  const httpPlugin = cap?.isNativePlatform?.() ? cap.Plugins?.CapacitorHttp : undefined;

  if (httpPlugin && /^https?:\/\//i.test(url)) {
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers = init?.headers ?? {};
    let data: unknown = undefined;

    if (init?.body !== undefined) {
      const ct = Object.entries(headers).find(([k]) => k.toLowerCase() === 'content-type')?.[1] ?? '';
      if (ct.toLowerCase().includes('application/json')) {
        try {
          data = JSON.parse(init.body);
        } catch {
          data = init.body;
        }
      } else {
        data = init.body;
      }
    }

    const res = await httpPlugin.request({
      url,
      method,
      headers,
      data,
    });

    const ok = res.status >= 200 && res.status < 300;
    return {
      ok,
      status: res.status,
      text: async () => {
        if (typeof res.data === 'string') return res.data;
        if (res.data === undefined || res.data === null) return '';
        return JSON.stringify(res.data);
      },
      json: async <T = unknown>() => {
        if (typeof res.data === 'string') {
          return JSON.parse(res.data) as T;
        }
        return res.data as T;
      },
    };
  }

  const res = await fetch(url, init);
  return {
    ok: res.ok,
    status: res.status,
    text: () => res.text(),
    json: <T = unknown>() => res.json() as Promise<T>,
  };
}
