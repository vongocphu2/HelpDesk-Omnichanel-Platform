import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { KnowledgeBase } from '../../database/entities/index.js';

export interface KbSearchResult {
  kb_id: string;
  title: string;
  category: string;
  content: string;
  keywords: string[];
}

@Injectable()
export class KnowledgeBaseService {
  constructor(
    @InjectRepository(KnowledgeBase)
    private readonly kbRepo: Repository<KnowledgeBase>,
  ) {}

  /**
   * Tra cứu bài viết phù hợp nhất dựa trên nội dung câu hỏi.
   * Xếp hạng bài đang hoạt động theo số cụm từ khóa khớp.
   * Trả về tối đa 3 bài viết liên quan nhất.
   * Khi truyền manager (trong withTenant), truy vấn chạy đúng tenant context + RLS.
   */
  async findRelevant(
    subject: string,
    content: string,
    manager?: EntityManager,
  ): Promise<KbSearchResult[]> {
    const runner = manager ?? this.kbRepo;
    return runner.query(
      `
      SELECT kb.kb_id, kb.title, kb.category, kb.content, kb.keywords
      FROM knowledge_base kb
      CROSS JOIN LATERAL (
        SELECT count(*) AS matches
        FROM jsonb_array_elements_text(kb.keywords) AS k(term)
        WHERE length(trim(term)) > 0 AND strpos(lower($1), lower(term)) > 0
      ) hits
      WHERE kb.is_active AND hits.matches > 0
      ORDER BY hits.matches DESC, kb.title ASC
      LIMIT 3
    `,
      [`${subject} ${content}`],
    );
  }
}
