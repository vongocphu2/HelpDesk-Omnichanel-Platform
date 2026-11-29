import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomBytes } from 'node:crypto';
import { Repository } from 'typeorm';
import { Tenant } from '../../database/entities/index.js';

export interface CreateTenantInput {
  name: string;
  slug: string;
}

@Injectable()
export class TenantsService {
  constructor(
    @InjectRepository(Tenant)
    private readonly tenantRepo: Repository<Tenant>,
  ) {}

  private generateKey(prefix: string): string {
    return `${prefix}_${randomBytes(16).toString('hex')}`;
  }

  async findAll(): Promise<Tenant[]> {
    return this.tenantRepo.find({ order: { created_at: 'DESC' } });
  }

  async findById(tenantId: string): Promise<Tenant> {
    const tenant = await this.tenantRepo.findOne({
      where: { tenant_id: tenantId },
    });
    if (!tenant) {
      throw new NotFoundException(`Không tìm thấy Shop: ${tenantId}`);
    }
    return tenant;
  }

  async createTenant(input: CreateTenantInput): Promise<Tenant> {
    const normalizedSlug = input.slug.trim().toLowerCase();
    const existing = await this.tenantRepo.findOne({
      where: { slug: normalizedSlug },
    });
    if (existing) {
      throw new ConflictException(`Slug "${normalizedSlug}" đã tồn tại`);
    }

    const tenant = this.tenantRepo.create({
      name: input.name.trim(),
      slug: normalizedSlug,
      site_key: this.generateKey('sk'),
      api_key: this.generateKey('ak'),
      status: 'active',
    });
    return this.tenantRepo.save(tenant);
  }

  async rotateKeys(tenantId: string): Promise<Tenant> {
    const tenant = await this.findById(tenantId);
    tenant.site_key = this.generateKey('sk');
    tenant.api_key = this.generateKey('ak');
    return this.tenantRepo.save(tenant);
  }
}
