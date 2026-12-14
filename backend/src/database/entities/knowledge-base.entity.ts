import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('knowledge_base')
export class KnowledgeBase {
  @Column({ type: 'uuid' })
  tenant_id!: string;

  @PrimaryGeneratedColumn('uuid')
  kb_id: string;

  @Column({ type: 'varchar', length: 255 })
  title: string;

  // faq | policy | technical | billing | account
  @Column({ type: 'varchar', length: 50 })
  category: string;

  @Column({ type: 'text' })
  content: string;

  @Column({ type: 'jsonb', default: [] })
  keywords: string[];

  @Column({ type: 'boolean', default: true })
  is_active: boolean;

  @Column({ type: 'varchar', length: 500, nullable: true })
  source_url: string | null;

  @Column({ type: 'varchar', length: 20, default: 'published' })
  status: 'draft' | 'published';

  @Column({ type: 'varchar', length: 20, default: 'pending' })
  embedding_status!: 'pending' | 'processing' | 'completed' | 'failed';

  @Column({ type: 'text', nullable: true })
  embedding_error!: string | null;

  @Column({ type: 'int', default: 0 })
  chunk_count!: number;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}
