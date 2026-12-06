import { createHash, randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository } from 'typeorm';
import { Tenant } from '../../database/entities/tenant.entity.js';
import type { AuthUser } from '../auth/auth.service.js';
import type { CreateTenantDto } from './dto/create-tenant.dto.js';
import type { UpdateTenantDto } from './dto/update-tenant.dto.js';

type TenantView = Pick<
  Tenant,
  'tenant_id' | 'name' | 'slug' | 'site_key' | 'status'
> & {
  api_key_configured: boolean;
};

function isUniqueViolation(error: unknown): boolean {
  if (!(error instanceof QueryFailedError)) return false;
  const driverError: unknown = error.driverError;
  return (
    typeof driverError === 'object' &&
    driverError !== null &&
    'code' in driverError &&
    driverError.code === '23505'
  );
}

@Injectable()
export class TenantsService {
  constructor(
    @InjectRepository(Tenant)
    private readonly tenants: Repository<Tenant>,
  ) {}

  async list(user: AuthUser): Promise<TenantView[]> {
    const tenants = await this.tenants.find({
      where:
        user.role === 'platform_admin' ? {} : { tenant_id: user.tenant_id },
      select: {
        tenant_id: true,
        name: true,
        slug: true,
        site_key: true,
        api_key_hash: true,
        status: true,
      },
      order: { name: 'ASC' },
    });

    return tenants.map((tenant) => this.toView(tenant));
  }

  async get(tenantId: string, user: AuthUser): Promise<TenantView> {
    return this.toView(await this.findTenant(tenantId, user));
  }

  async create(dto: CreateTenantDto): Promise<{
    tenant: TenantView;
    api_key: string;
  }> {
    const apiKey = this.generateApiKey();
    const tenant = this.tenants.create({
      name: dto.name,
      slug: dto.slug,
      site_key: this.generateSiteKey(),
      api_key_hash: this.hashApiKey(apiKey),
      status: 'active',
    });

    try {
      const savedTenant = await this.tenants.save(tenant);
      return { tenant: this.toView(savedTenant), api_key: apiKey };
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException('Slug cửa hàng đã được sử dụng');
      }
      throw error;
    }
  }

  async update(
    tenantId: string,
    dto: UpdateTenantDto,
    user: AuthUser,
  ): Promise<TenantView> {
    if (!dto.name && !dto.slug && !dto.status) {
      throw new BadRequestException(
        'Cần cung cấp ít nhất một trường để cập nhật',
      );
    }
    if (dto.status && user.role !== 'platform_admin') {
      throw new ForbiddenException(
        'Chỉ platform admin mới được thay đổi trạng thái cửa hàng',
      );
    }
    if (dto.status === 'inactive' && this.isCurrentTenant(tenantId, user)) {
      throw new BadRequestException(
        'Không thể vô hiệu hóa Shop đang gắn với tài khoản platform admin',
      );
    }

    const tenant = await this.findTenant(tenantId, user);
    if (dto.name !== undefined) tenant.name = dto.name;
    if (dto.slug !== undefined) tenant.slug = dto.slug;
    if (dto.status !== undefined) tenant.status = dto.status;

    try {
      return this.toView(await this.tenants.save(tenant));
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException('Slug cửa hàng đã được sử dụng');
      }
      throw error;
    }
  }

  async deactivate(tenantId: string, user: AuthUser): Promise<TenantView> {
    if (this.isCurrentTenant(tenantId, user)) {
      throw new BadRequestException(
        'Không thể vô hiệu hóa Shop đang gắn với tài khoản platform admin',
      );
    }

    const tenant = await this.findTenant(tenantId, user);
    tenant.status = 'inactive';
    return this.toView(await this.tenants.save(tenant));
  }

  async rotateSiteKey(
    tenantId: string,
    user: AuthUser,
  ): Promise<{ tenant: TenantView; site_key: string }> {
    const tenant = await this.findTenant(tenantId, user);
    tenant.site_key = this.generateSiteKey();
    const savedTenant = await this.tenants.save(tenant);
    return {
      tenant: this.toView(savedTenant),
      site_key: savedTenant.site_key,
    };
  }

  async rotateApiKey(
    tenantId: string,
    user: AuthUser,
  ): Promise<{ tenant: TenantView; api_key: string }> {
    const tenant = await this.findTenant(tenantId, user);
    const apiKey = this.generateApiKey();
    tenant.api_key_hash = this.hashApiKey(apiKey);
    const savedTenant = await this.tenants.save(tenant);
    return { tenant: this.toView(savedTenant), api_key: apiKey };
  }

  private async findTenant(tenantId: string, user: AuthUser): Promise<Tenant> {
    if (user.role !== 'platform_admin' && user.tenant_id !== tenantId) {
      throw new NotFoundException('Không tìm thấy cửa hàng');
    }

    const tenant = await this.tenants.findOne({
      where: { tenant_id: tenantId },
      select: {
        tenant_id: true,
        name: true,
        slug: true,
        site_key: true,
        api_key_hash: true,
        status: true,
      },
    });

    if (!tenant) throw new NotFoundException('Không tìm thấy cửa hàng');
    return tenant;
  }

  private toView(tenant: Tenant): TenantView {
    return {
      tenant_id: tenant.tenant_id,
      name: tenant.name,
      slug: tenant.slug,
      site_key: tenant.site_key,
      status: tenant.status,
      api_key_configured: Boolean(tenant.api_key_hash),
    };
  }

  private isCurrentTenant(tenantId: string, user: AuthUser): boolean {
    return tenantId.toLowerCase() === user.tenant_id.toLowerCase();
  }

  private generateSiteKey(): string {
    return `pk_${randomBytes(32).toString('base64url')}`;
  }

  private generateApiKey(): string {
    return `hd_live_${randomBytes(32).toString('base64url')}`;
  }

  private hashApiKey(apiKey: string): string {
    return createHash('sha256').update(apiKey, 'utf8').digest('hex');
  }
}
