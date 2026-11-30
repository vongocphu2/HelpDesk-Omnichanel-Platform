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

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}
