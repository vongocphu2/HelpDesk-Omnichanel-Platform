import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, OneToMany } from 'typeorm';
import type { Relation } from 'typeorm';
import { Ticket } from '../database/entities/ticket.entity.js';

/**
 * Company (Shop) entity for multi‑tenant B2B mode.
 * Each shop has its own API key and isolates data via Row‑Level Security.
 */
@Entity('companies')
export class Company {
  @PrimaryGeneratedColumn('uuid')
  company_id: string;

  @Column({ type: 'varchar', length: 255 })
  name: string;

  @Column({ type: 'varchar', length: 255, unique: true })
  api_key: string;

  @CreateDateColumn({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  updated_at: Date;

  // Relation to tickets (one company can have many tickets)
  @OneToMany(() => Ticket, (ticket) => ticket.company)
  tickets: Relation<Ticket[]>;
}
