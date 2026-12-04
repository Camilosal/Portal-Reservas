import { pathToFileURL } from 'node:url';

const DEFAULT_RETRY_URL = 'http://reservas_app:4326/api/pagos/reintentar-resultados';
const REQUEST_TIMEOUT_MS = 25_000;
const DEFAULT_INTERVAL_MS = 60_000;

export function resolveRetryEndpoint(value, runtimeEnvironment = process.env.NODE_ENV || 'development') {
  let endpoint;
  try {
    endpoint = new URL(String(value || '').trim());
  } catch {
    return null;
  }

  const internalDockerHttp = endpoint.protocol === 'http:' && endpoint.hostname === 'reservas_app' && endpoint.port === '4326';
  const localDevelopmentHttp = endpoint.protocol === 'http:' && runtimeEnvironment !== 'production' &&
    ['localhost', '127.0.0.1'].includes(endpoint.hostname);
  if (
    endpoint.username || endpoint.password || endpoint.search || endpoint.hash ||
    endpoint.pathname !== '/api/pagos/reintentar-resultados' ||
    (endpoint.protocol !== 'https:' && !internalDockerHttp && !localDevelopmentHttp)
  ) {
    return null;
  }
  return endpoint;
}

function isNonNegativeInteger(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

export function isPaymentRetryReport(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const report = value;
  if (
    !isNonNegativeInteger(report.inspected) ||
    !isNonNegativeInteger(report.delivered) ||
    !isNonNegativeInteger(report.failed) ||
    !isNonNegativeInteger(report.skipped)
  ) return false;
  if (report.reviewed !== undefined && !isNonNegativeInteger(report.reviewed)) return false;
  if (report.exhausted !== undefined && !isNonNegativeInteger(report.exhausted)) return false;
  return report.alreadyRunning === undefined || typeof report.alreadyRunning === 'boolean';
}

export async function triggerPaymentResultRetry({
  endpoint = process.env.RESERVAS_PAYMENT_RETRY_URL || DEFAULT_RETRY_URL,
  secret = process.env.IWAGRANJA_PAYMENT_OUTBOX_SECRET || '',
  runtimeEnvironment = process.env.NODE_ENV || 'development',
  fetcher = fetch,
  signal,
} = {}) {
  if (!secret.trim()) return { ok: false, status: 503, reason: 'secret_missing', payload: null };
  const destination = resolveRetryEndpoint(endpoint, runtimeEnvironment);
  if (!destination) return { ok: false, status: 503, reason: 'endpoint_invalid', payload: null };

  try {
    const response = await fetcher(destination, {
      method: 'POST',
      headers: { Authorization: `Bearer ${secret.trim()}` },
      cache: 'no-store',
      redirect: 'error',
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)])
        : AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const contentType = response.headers.get('content-type') || '';
    const payload = /^application\/(?:[a-z0-9.+-]+\+)?json(?:\s*;|$)/i.test(contentType)
      ? await response.json().catch(() => null)
      : null;
    if (response.ok && !isPaymentRetryReport(payload)) {
      return {
        ok: false,
        status: response.status,
        reason: 'retry_endpoint_unexpected_response',
        payload: null,
      };
    }
    return {
      ok: response.ok,
      status: response.status,
      reason: response.ok ? null : 'retry_endpoint_rejected',
      payload,
    };
  } catch {
    return { ok: false, status: 503, reason: 'retry_endpoint_unreachable', payload: null };
  }
}

function waitForNextRun(intervalMs, signal) {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, intervalMs);
    signal.addEventListener('abort', finish, { once: true });
  });
}

export async function runPaymentResultRetryScheduler({
  signal,
  intervalMs = DEFAULT_INTERVAL_MS,
  runOnce = triggerPaymentResultRetry,
  logger = console,
} = {}) {
  if (!signal) throw new TypeError('Se requiere una señal de cierre para ejecutar el scheduler.');
  while (!signal.aborted) {
    const result = await runOnce({ signal });
    if (result.ok) {
      const stats = result.payload || {};
      const report = `[Pago reintentos] inspeccionados=${Number(stats.inspected || 0)} entregados=${Number(stats.delivered || 0)} fallidos=${Number(stats.failed || 0)} en_revision=${Number(stats.reviewed || 0)} agotados=${Number(stats.exhausted || 0)} omitidos=${Number(stats.skipped || 0)}`;
      if (Number(stats.failed || 0) > 0 || Number(stats.reviewed || 0) > 0 || Number(stats.exhausted || 0) > 0) logger.warn(report);
      else logger.info(report);
    } else {
      logger.warn(`[Pago reintentos] ciclo fallido: ${result.reason || 'unknown'} (HTTP ${result.status})`);
    }
    await waitForNextRun(intervalMs, signal);
  }
}

async function main() {
  const signal = new AbortController();
  process.once('SIGTERM', () => signal.abort());
  process.once('SIGINT', () => signal.abort());
  const configuredInterval = Number(process.env.RESERVAS_PAYMENT_RETRY_INTERVAL_MS);
  const intervalMs = Number.isSafeInteger(configuredInterval) && configuredInterval >= 10_000
    ? Math.min(configuredInterval, 86_400_000)
    : DEFAULT_INTERVAL_MS;
  await runPaymentResultRetryScheduler({ signal: signal.signal, intervalMs });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
