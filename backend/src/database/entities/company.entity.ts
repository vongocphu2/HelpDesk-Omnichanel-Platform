import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, OneToMany } from 'typeorm';
import type { Relation } from 'typeorm';
import { Ticket } from './ticket.entity.js';

/**
 * Company entity – đại diện cho doanh nghiệp / cửa hàng mà hệ thống HelpDesk hỗ trợ.
 * Mỗi công ty có thể có nhiều Ticket (qua trường `company_id`).
 */
@Entity('companies')
export class Company {
  @PrimaryGeneratedColumn('uuid')
  company_id: string;

  @Column({ type: 'varchar', length: 255, unique: true })
  name: string;

  // API key dùng cho client gọi API của công ty
  @Column({ type: 'varchar', length: 255, unique: true })
  api_key: string;

  @CreateDateColumn({ type: 'timestamp', name: 'created_at', default: () => 'CURRENT_TIMESTAMP' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamp', name: 'updated_at', default: () => 'CURRENT_TIMESTAMP' })
  updated_at: Date;

  // Quan hệ OneToMany tới Ticket
  @OneToMany(() => Ticket, (ticket) => ticket.company, { cascade: false })
  tickets: Relation<Ticket>[];
}
