// Aísla las pruebas de contrato del Redis del servidor y de sus cachés reales.
export default class RedisEnMemoria {
  constructor() { this.values = new Map(); }
  on() { return this; }
  async get(key) { return this.values.get(key) ?? null; }
  async set(key, value) { this.values.set(key, value); return 'OK'; }
  async keys(pattern) {
    const prefix = pattern.endsWith('*') ? pattern.slice(0, -1) : pattern;
    return [...this.values.keys()].filter((key) => pattern.endsWith('*') ? key.startsWith(prefix) : key === prefix);
  }
  async del(...keys) { let count = 0; for (const key of keys) if (this.values.delete(key)) count++; return count; }
}
