// Provider-neutral interface for text generation. The app depends on this, not on a vendor SDK.
import type { z } from 'zod/v4';

export interface TextAI {
  readonly name: string;
  generateJson<T>(opts: { system: string; prompt: string; schema: z.ZodType<T>; effort?: 'low' | 'medium' | 'high' }): Promise<T>;
}

export class AiNotConfiguredError extends Error {
  constructor() { super('לא הוגדר ספק AI. יש להזין מפתח API בהגדרות ← ספקי AI.'); }
}

export class AiRefusalError extends Error {}
