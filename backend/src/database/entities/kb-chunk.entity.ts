import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
  Unique,
} from 'typeorm';
import type { Relation } from 'typeorm';
import { KnowledgeBase } from './knowledge-base.entity.js';

@Entity('kb_chunks')
@Unique('uq_kb_chunks_kb_index', ['kb_id', 'chunk_index'])
export class KbChunk {
  @PrimaryGeneratedColumn('uuid')
  chunk_id!: string;

  @Column({ type: 'uuid' })
  tenant_id!: string;

  @Column({ type: 'uuid' })
  kb_id!: string;

  @Column({ type: 'int' })
  chunk_index!: number;

  @Column({ type: 'varchar', length: 255 })
  title!: string;

  @Column({ type: 'text' })
  content!: string;

  @Column({ type: 'varchar', length: 64 })
  content_hash!: string;

  @Column({ type: 'double precision', array: true })
  embedding!: number[];

  @Column({ type: 'varchar', length: 80 })
  embedding_model!: string;

  @Column({ type: 'int' })
  embedding_dim!: number;

  @CreateDateColumn({ type: 'timestamptz', default: () => 'CURRENT_TIMESTAMP' })
  created_at!: Date;

  @ManyToOne(() => KnowledgeBase, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'kb_id' })
  article?: Relation<KnowledgeBase>;
}
