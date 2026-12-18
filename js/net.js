import { DEFAULT_FETCH_TIMEOUT_MS } from "./state.js";
export async function fetchJson(url, options = {}) {
  const configuredTimeout = options.timeoutMs;
  const timeoutMs = configuredTimeout === undefined
    ? DEFAULT_FETCH_TIMEOUT_MS
    : Math.max(0, Number(configuredTimeout) || 0);
  const externalSignal = options.signal || null;
  const canAbort = typeof AbortController !== "undefined";
  const controller = canAbort && (timeoutMs > 0 || externalSignal)
    ? new AbortController()
    : null;
  let timedOut = false;
  const relayAbort = () => controller?.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      relayAbort();
    } else if (controller) {
      externalSignal.addEventListener("abort", relayAbort, { once: true });
    }
  }
  const timer = controller && timeoutMs > 0
    ? globalThis.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs)
    : null;
  const fetchOptions = { ...options };
  delete fetchOptions.timeoutMs;
  delete fetchOptions.signal;
  if (controller) {
    fetchOptions.signal = controller.signal;
  } else if (externalSignal) {
    fetchOptions.signal = externalSignal;
  }

  try {
    const response = await fetch(url, fetchOptions);
    if (!response.ok) {
      throw new Error(`请求失败 ${response.status}: ${url}`);
    }
    return await response.json();
  } catch (error) {
    if (timedOut) {
      const timeoutError = new Error(`请求超时: ${url}`);
      timeoutError.name = "TimeoutError";
      throw timeoutError;
    }
    if (error?.name === "AbortError") {
      const abortError = new Error(`请求已取消: ${url}`);
      abortError.name = "AbortError";
      throw abortError;
    }
    throw error;
  } finally {
    if (timer) {
      globalThis.clearTimeout(timer);
    }
    if (externalSignal && controller) {
      externalSignal.removeEventListener("abort", relayAbort);
    }
  }
}

// Static data is versioned and can take longer than API responses on a cold visit.
export async function fetchStaticData(url, validate) {
  for (const cache of ["force-cache", "reload"]) {
    try {
      const data = await fetchJson(url, { cache, timeoutMs: 90000 });
      if (validate(data)) return data;
      throw new Error("静态资料内容不完整");
    } catch (error) {
      if (cache === "reload") throw error;
    }
  }
}

export async function runWithConcurrency(items, concurrency, worker) {
  const limit = Math.max(1, Number(concurrency) || 1);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const item = items[cursor];
      cursor += 1;
      await worker(item);
    }
  });
  await Promise.all(workers);
}
