// Type-only declarations for browser globals referenced inside guarded
// (`typeof window === 'undefined'`) helpers in shared lib/ziwei/school-config.ts.
declare var window: Record<string, unknown>;
declare var localStorage: {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};
