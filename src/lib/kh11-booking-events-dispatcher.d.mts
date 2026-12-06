export declare function signBookingEventRequest(input: {
  secret: string;
  method?: string;
  pathAndQuery?: string;
  rawBody: string;
}): { timestamp: string; signature: string };

export declare function dispatchPendingBookingEvents(options?: {
  reservations?: Array<Record<string, any>>;
  formacionApiUrl?: string;
  hmacSecret?: string;
  markEventStatusFn?: (args: {
    codigo: string;
    eventId: string;
    deliveryStatus: 'delivered' | 'failed';
    lastError?: string;
  }) => Promise<unknown>;
  fetchFn?: typeof globalThis.fetch;
}): Promise<{
  ok: boolean;
  code?: string;
  dispatched: number;
  failed: number;
  error?: string;
  results: Array<Record<string, any>>;
}>;
