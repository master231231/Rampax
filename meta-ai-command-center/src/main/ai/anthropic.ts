// Claude through the official Anthropic SDK. Runs only in the main process; the API key is
// read from encrypted storage and never reaches the renderer.
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import type { z } from 'zod/v4';
import { AiRefusalError, type TextAI } from './provider';

export class AnthropicTextAI implements TextAI {
  readonly name = 'Anthropic Claude';
  private client: Anthropic;

  constructor(apiKey: string, private model = 'claude-opus-5-5') {
    this.client = new Anthropic({ apiKey });
  }

  async generateJson<T>(opts: { system: string; prompt: string; schema: z.ZodType<T>; effort?: 'low' | 'medium' | 'high' }): Promise<T> {
    const response = await this.client.beta.messages.parse({
      model: this.model,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      // On a safety decline the API retries on a suitable fallback model inside the same call.
      fallbacks: 'default',
      system: opts.system,
      output_config: { effort: opts.effort ?? 'medium', format: betaZodOutputFormat(opts.schema) },
      messages: [{ role: 'user', content: opts.prompt }],
    });
    if (response.stop_reason === 'refusal') throw new AiRefusalError('מודל ה-AI סירב לבקשה. נסח את הרעיון מחדש.');
    if (response.stop_reason === 'max_tokens') throw new Error('תשובת ה-AI נקטעה (אורך מקסימלי). נסה בקשה קצרה יותר.');
    if (!response.parsed_output) throw new Error('ה-AI החזיר תשובה שאינה תואמת את המבנה הנדרש');
    return response.parsed_output as T;
  }
}
