const FORM_HANDLER_URL = process.env.FORM_HANDLER_URL || 'http://form_handler:3005';
const FORM_HANDLER_API_SECRET = process.env.FORM_HANDLER_API_SECRET || '';

export async function formHandlerJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!FORM_HANDLER_API_SECRET) throw new Error('La conexión privada con el CRM no está configurada.');
  const headers = new Headers(init.headers);
  headers.set('Content-Type', 'application/json');
  headers.set('X-Api-Key', FORM_HANDLER_API_SECRET);
  const response = await fetch(FORM_HANDLER_URL + path, {
    ...init,
    headers,
    signal: AbortSignal.timeout(10000),
  });
  const text = await response.text();
  let data: any = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = {}; }
  if (!response.ok) throw new Error(data.error || 'El CRM no respondió correctamente.');
  return data as T;
}
