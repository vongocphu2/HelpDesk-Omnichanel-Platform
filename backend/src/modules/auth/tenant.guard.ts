import { createHash } from 'node:crypto';
import {
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { InjectRepository } from '@nestjs/typeorm';
import type { Request } from 'express';
import { Repository } from 'typeorm';
import { Tenant } from '../../database/entities/tenant.entity.js';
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
}
