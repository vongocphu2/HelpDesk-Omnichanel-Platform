import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity('tenants')
export class Tenant {
    @PrimaryGeneratedColumn('uuid')
    tenant_id!: string;

    @Column({ type: 'varchar', length: 150 })
    name!: string;

    @Column({ type: 'varchar', length: 80, unique: true })
    slug!: string;

    @Column({ type: 'varchar', length: 100, unique: true })
    site_key!: string;

    @Column({ type: 'text', nullable: true, select: false })
    api_key_hash!: string | null;

    @Column({ type: 'varchar', length: 20, default: 'active' })
    status!: string;

    @Column({ type: 'double precision', default: 0.65 })
    rag_similarity_threshold!: number;

    @Column({ type: 'varchar', length: 20, default: 'free' })
    plan_tier!: string;

    @Column({ type: 'varchar', length: 20, default: 'monthly' })
    plan_billing_cycle!: string;

    @Column({ type: 'varchar', length: 20, nullable: true })
    requested_plan_tier!: string | null;

    @Column({ type: 'varchar', length: 20, nullable: true })
    requested_billing_cycle!: string | null;

    @Column({ type: 'timestamp', nullable: true })
    upgrade_requested_at!: Date | null;
}