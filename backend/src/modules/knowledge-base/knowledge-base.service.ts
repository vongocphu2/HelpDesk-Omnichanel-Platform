import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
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
   * Dùng PostgreSQL ILIKE để tìm kiếm theo từ khóa.
   * Trả về tối đa 3 bài viết liên quan nhất.
   */
  async findRelevant(
    subject: string,
    content: string,
  ): Promise<KbSearchResult[]> {
    // Tách từ khóa từ câu hỏi (lấy tối đa 5 từ dài nhất)
    const words = `${subject} ${content}`
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length >= 3)
      .slice(0, 10);

    if (words.length === 0) return [];

    // Tìm bài viết có từ khóa khớp
    const articles = await this.kbRepo
      .createQueryBuilder('kb')
      .where('kb.is_active = true')
      .andWhere(
        words
          .map((_, i) => `(
            kb.title ILIKE :word${i} OR
            kb.content ILIKE :word${i} OR
            kb.keywords::text ILIKE :word${i}
          )`)
          .join(' OR '),
        Object.fromEntries(
          words.map((w, i) => [`word${i}`, `%${w}%`]),
        ),
      )
      .orderBy('kb.created_at', 'ASC')
      .take(3)
      .getMany();

    return articles.map((a) => ({
      kb_id: a.kb_id,
      title: a.title,
      category: a.category,
      content: a.content,
      keywords: a.keywords,
    }));
  }
}
