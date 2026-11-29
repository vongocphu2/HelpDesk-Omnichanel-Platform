// src/modules/ai/draft.service.ts
import { Injectable } from '@nestjs/common';

@Injectable()
export class AiDraftService {
  static async generateDraft(message: string, tenantId: string): Promise<string> {
    // Placeholder: trả về một chuỗi mẫu
    return `Draft reply for tenant ${tenantId}: Cảm ơn bạn đã liên hệ. Chúng tôi sẽ xử lý sớm.`;
  }
}