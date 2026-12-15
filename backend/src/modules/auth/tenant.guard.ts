import { createHash } from 'node:crypto';
import {
  ForbiddenException,
  Injectable,
  Optional,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { InjectRepository } from '@nestjs/typeorm';
import type { Request } from 'express';
import { DataSource, Repository } from 'typeorm';
import { Tenant } from '../../database/entities/tenant.entity.js';
import { withTenant } from '../../database/with-tenant.js';
import {
  isOriginAllowed,
  parseAllowedDomains,
} from '../integrations/widget-security.util.js';
import {
  TENANT_ACCESS,
  type TenantAccessMode,
} from './tenant-access.decorator.js';

export interface TenantRequest extends Request {
  tenantId: string;
}

@Injectable()
export class TenantGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @InjectRepository(Tenant)
    private readonly tenants: Repository<Tenant>,
    @Optional() private readonly dataSource?: DataSource,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const mode = this.reflector.getAllAndOverride<TenantAccessMode>(
      TENANT_ACCESS,
      [context.getHandler(), context.getClass()],
    );

    if (!mode) {
      throw new UnauthorizedException('Thiếu cấu hình xác thực cửa hàng');
    }

    const request = context.switchToHttp().getRequest<TenantRequest>();

    if (mode === 'site-key') {
      const siteKey = request.get('X-Site-Key')?.trim();
      if (!siteKey) {
        throw new UnauthorizedException('Cần cung cấp X-Site-Key hợp lệ');
      }

      const tenant = await this.tenants.findOne({
        where: { site_key: siteKey, status: 'active' },
        select: { tenant_id: true },
      });

      if (!tenant) {
        throw new UnauthorizedException('X-Site-Key không hợp lệ hoặc cửa hàng đã bị vô hiệu hóa');
      }

      // Kiểm tra Origin theo Allowed Domains của kênh Web Widget
      if (this.dataSource) {
        const origin = request.get('origin') ?? request.get('referer');
        const allowedDomains = await this.loadAllowedDomains(tenant.tenant_id);
        const trustedOrigins = process.env.FRONTEND_URL
          ? [process.env.FRONTEND_URL]
          : [];
        if (
          !isOriginAllowed(origin, allowedDomains, {
            requireAllowedDomains: process.env.REQUIRE_ALLOWED_DOMAINS === 'true',
            trustedOrigins,
          })
        ) {
          throw new ForbiddenException(
            'Domain hiện tại không nằm trong danh sách Allowed Domains của doanh nghiệp.',
          );
        }
      }

      request.tenantId = tenant.tenant_id;
      return true;
    }

    if (mode === 'api-key') {
      const apiKey = request.get('X-API-Key')?.trim();
      if (!apiKey) {
        throw new UnauthorizedException('Cần cung cấp X-API-Key hợp lệ');
      }

      const apiKeyHash = createHash('sha256')
        .update(apiKey, 'utf8')
        .digest('hex');

      const tenant = await this.tenants.findOne({
        where: { api_key_hash: apiKeyHash, status: 'active' },
        select: { tenant_id: true },
      });

      if (!tenant) {
        throw new UnauthorizedException('X-API-Key không hợp lệ hoặc cửa hàng đã bị vô hiệu hóa');
      }

      request.tenantId = tenant.tenant_id;
      return true;
    }

    throw new UnauthorizedException('Chế độ xác thực cửa hàng không được hỗ trợ');
  }

  private async loadAllowedDomains(tenantId: string): Promise<string[]> {
    if (!this.dataSource) return [];
    try {
      const rows: Array<{ config_json: string | null }> = await withTenant(
        this.dataSource,
        tenantId,
        (manager) =>
          manager.query(
            `SELECT config_json FROM public.channels WHERE tenant_id = $1 AND channel_type = 'web' LIMIT 1`,
            [tenantId],
          ),
      );
      if (!rows[0]?.config_json) return [];
      const parsed = JSON.parse(rows[0].config_json) as Record<string, unknown>;
      return parseAllowedDomains(parsed.allowed_domains);
    } catch {
      return [];
    }
  }
}
