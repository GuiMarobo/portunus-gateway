export const LAST_USED_RECORDER = Symbol('LastUsedRecorder');

export interface LastUsedRecorder {
  record(tenantId: string, apiKeyId: string): Promise<void>;
}
