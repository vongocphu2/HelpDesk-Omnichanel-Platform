// src/modules/ai/sentiment.service.ts
import { Injectable } from '@nestjs/common';

/**
 * Placeholder SentimentService.
 * Replace with real implementation that calls Gemini AI or another model.
 */
@Injectable()
export class SentimentService {
  /**
   * Analyze a message and return a simple sentiment/urgency result.
   * For now it always returns non‑urgent and no reply needed.
   */
  static async analyze(message: string): Promise<{ isUrgent: boolean; needsReply: boolean }> {
    // Simple heuristic – you can improve later.
    const urgentKeywords = [/\burgent\b/i, /\bngay lập tức\b/i, /\bgấp\b/i];
    const isUrgent = urgentKeywords.some((re) => re.test(message));
    const needsReply = true; // assume we always want a draft for demo
    return { isUrgent, needsReply };
  }
}
