import { createHash, randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ModuleRef } from '@nestjs/core';
import { InjectRepository } from '@nestjs/typeorm';
import { hash } from 'bcryptjs';
import { DataSource, QueryFailedError, Repository } from 'typeorm';
import { Tenant } from '../../database/entities/tenant.entity.js';
import { withTenant } from '../../database/with-tenant.js';
import type { AuthUser } from '../auth/auth.service.js';
import { TicketsGateway } from '../tickets/tickets.gateway.js';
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
    @Optional() private readonly dataSource?: DataSource,
    @Optional() private readonly configService?: ConfigService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  private disconnectTenantSockets(tenantId: string): void {
    try {
      const gateway = this.moduleRef?.get(TicketsGateway, { strict: false });
      gateway?.disconnectTenant(tenantId);
    } catch {
      // Gateway may not be loaded in isolated unit tests
    }
  }

  private async emailExistsAnywhere(email: string): Promise<boolean> {
    if (!this.dataSource) return false;
    try {
      const rows: Array<{ exists: boolean }> = await this.dataSource.query(
        `SELECT public.email_exists_any_tenant($1) AS exists`,
        [email],
      );
      return Boolean(rows[0]?.exists);
    } catch {
      const fallback: Array<{ user_id: string }> = await this.dataSource.query(
        `SELECT user_id FROM public.users WHERE LOWER(email) = LOWER($1) LIMIT 1`,
        [email],
      );
      return fallback.length > 0;
    }
  }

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
    admin_user?: {
      user_id: string;
      full_name: string;
      email: string;
      role: string;
    };
  }> {
    const wantsAdmin = Boolean(dto.admin_email || dto.admin_password);
    if (wantsAdmin && (!dto.admin_email || !dto.admin_password)) {
      throw new BadRequestException(
        'Cần cung cấp đầy đủ email và mật khẩu để tạo tài khoản Admin ban đầu',
      );
    }

    if (wantsAdmin && this.dataSource && dto.admin_email) {
      if (await this.emailExistsAnywhere(dto.admin_email)) {
        throw new ConflictException(
          'Email quản trị viên đã được sử dụng trong hệ thống',
        );
      }
    }

    const apiKey = this.generateApiKey();
    const tenant = this.tenants.create({
      name: dto.name,
      slug: dto.slug,
      site_key: this.generateSiteKey(),
      api_key_hash: this.hashApiKey(apiKey),
      status: 'active',
    });

    let savedTenant: Tenant;
    try {
      savedTenant = await this.tenants.save(tenant);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException('Slug cửa hàng đã được sử dụng');
      }
      throw error;
    }

    let adminUser:
      | { user_id: string; full_name: string; email: string; role: string }
      | undefined;

    if (this.dataSource) {
      try {
        adminUser = await withTenant(
          this.dataSource,
          savedTenant.tenant_id,
          async (manager) => {
            await manager.query(
              `INSERT INTO public.channels (tenant_id, channel_name, channel_type)
               VALUES
                 ($1, 'Web Form', 'web'),
                 ($1, 'Email Support', 'email'),
                 ($1, 'Telegram Bot', 'telegram')`,
              [savedTenant.tenant_id],
            );

            if (!wantsAdmin || !dto.admin_email || !dto.admin_password) {
              return undefined;
            }

            const roleRows: Array<{ role_id: string }> = await manager.query(
              `SELECT role_id FROM public.roles WHERE role_name = 'admin' LIMIT 1`,
            );
            if (!roleRows[0]) {
              throw new BadRequestException(
                'Thiếu vai trò admin trong cơ sở dữ liệu',
              );
            }

            const fullName = dto.admin_full_name || `Admin ${savedTenant.name}`;
            const passwordHash = await hash(dto.admin_password, 10);
            const inserted: Array<{
              user_id: string;
              full_name: string;
              email: string;
            }> = await manager.query(
              `INSERT INTO public.users (
                 tenant_id, full_name, email, password_hash, role_id, status
               )
               VALUES ($1, $2, $3, $4, $5, 'active')
               RETURNING user_id, full_name, email`,
              [
                savedTenant.tenant_id,
                fullName,
                dto.admin_email,
                passwordHash,
                roleRows[0].role_id,
              ],
            );

            return {
              user_id: inserted[0].user_id,
              full_name: inserted[0].full_name,
              email: inserted[0].email,
              role: 'admin',
            };
          },
        );
      } catch (error) {
        await this.tenants.delete({ tenant_id: savedTenant.tenant_id }).catch(() => undefined);
        if (isUniqueViolation(error)) {
          throw new ConflictException(
            'Email quản trị viên đã được sử dụng trong hệ thống',
          );
        }
        throw error;
      }
    }

    return {
      tenant: this.toView(savedTenant),
      api_key: apiKey,
      ...(adminUser ? { admin_user: adminUser } : {}),
    };
  }

  async getPlatformOverview() {
    let dbStatus = 'disconnected';
    let dbLatencyMs = -1;
    let tenantStats: Array<{
      tenant_id: string;
      name: string;
      slug: string;
      site_key: string;
      status: string;
      api_key_configured: boolean;
      staff_count: number;
      channel_count: number;
      ticket_count: number;
      unresolved_count: number;
      urgent_count: number;
    }> = [];

    if (this.dataSource) {
      const started = Date.now();
      await this.dataSource.query('SELECT 1');
      dbLatencyMs = Date.now() - started;
      dbStatus = 'connected';

      let rows: Array<{
        tenant_id: string;
        name: string;
        slug: string;
        site_key: string;
        status: string;
        api_key_configured: boolean;
        staff_count: string;
        channel_count: string;
        ticket_count: string;
        unresolved_count: string;
        urgent_count: string;
      }>;
      try {
        // Ưu tiên hàm SECURITY DEFINER để chạy được với DB role NOBYPASSRLS (chỉ trả số đếm tổng hợp)
        rows = await this.dataSource.query(
          `SELECT * FROM public.get_platform_tenant_stats()`,
        );
      } catch {
        rows = await this.dataSource.query(`
        SELECT
          t.tenant_id,
          t.name,
          t.slug,
          t.site_key,
          t.status,
          (t.api_key_hash IS NOT NULL) AS api_key_configured,
          (
            SELECT COUNT(*)
            FROM public.users u
            JOIN public.roles r ON r.role_id = u.role_id
            WHERE u.tenant_id = t.tenant_id
              AND r.role_name IN ('admin', 'manager', 'agent')
          ) AS staff_count,
          (
            SELECT COUNT(*)
            FROM public.channels c
            WHERE c.tenant_id = t.tenant_id
          ) AS channel_count,
          (
            SELECT COUNT(*)
            FROM public.tickets tk
            WHERE tk.tenant_id = t.tenant_id
          ) AS ticket_count,
          (
            SELECT COUNT(*)
            FROM public.tickets tk
            WHERE tk.tenant_id = t.tenant_id
              AND tk.status NOT IN ('resolved', 'closed')
          ) AS unresolved_count,
          (
            SELECT COUNT(*)
            FROM public.tickets tk
            WHERE tk.tenant_id = t.tenant_id
              AND tk.status NOT IN ('resolved', 'closed')
              AND (tk.priority = 'urgent' OR tk.is_urgent_bumped = true)
          ) AS urgent_count
        FROM public.tenants t
        ORDER BY t.name ASC
      `);
      }

      tenantStats = rows.map((row) => ({
        tenant_id: row.tenant_id,
        name: row.name,
        slug: row.slug,
        site_key: row.site_key,
        status: row.status,
        api_key_configured: Boolean(row.api_key_configured),
        staff_count: Number(row.staff_count ?? 0),
        channel_count: Number(row.channel_count ?? 0),
        ticket_count: Number(row.ticket_count ?? 0),
        unresolved_count: Number(row.unresolved_count ?? 0),
        urgent_count: Number(row.urgent_count ?? 0),
      }));
    }

    const summary = {
      total_tenants: tenantStats.length,
      active_tenants: tenantStats.filter((t) => t.status === 'active').length,
      inactive_tenants: tenantStats.filter((t) => t.status !== 'active').length,
      total_staff: tenantStats.reduce((sum, t) => sum + t.staff_count, 0),
      total_tickets: tenantStats.reduce((sum, t) => sum + t.ticket_count, 0),
      unresolved_tickets: tenantStats.reduce(
        (sum, t) => sum + t.unresolved_count,
        0,
      ),
      urgent_tickets: tenantStats.reduce((sum, t) => sum + t.urgent_count, 0),
    };

    return {
      summary,
      tenants: tenantStats,
      infrastructure: {
        database: { status: dbStatus, latency_ms: dbLatencyMs },
        redis_configured: Boolean(
          this.configService?.get<string>('redis.host') ||
            process.env.REDIS_HOST,
        ),
        ai_model:
          this.configService?.get<string>('GEMINI_MODEL') ||
          process.env.GEMINI_MODEL ||
          'gemini-2.5-flash-lite',
        uptime_seconds: Math.floor(process.uptime()),
      },
    };
  }

  async listStaff(tenantId: string) {
    if (!this.dataSource) return [];
    return withTenant(this.dataSource, tenantId, async (manager) => {
      const rows: Array<{
        user_id: string;
        full_name: string;
        email: string;
        role: string;
        status: string;
        created_at: Date;
      }> = await manager.query(
        `SELECT u.user_id, u.full_name, u.email, r.role_name AS role, u.status, u.created_at
         FROM public.users u
         JOIN public.roles r ON r.role_id = u.role_id
         WHERE u.tenant_id = $1
           AND r.role_name IN ('admin', 'manager', 'agent')
         ORDER BY
           CASE r.role_name WHEN 'admin' THEN 1 WHEN 'manager' THEN 2 ELSE 3 END,
           u.created_at ASC`,
        [tenantId],
      );
      return rows;
    });
  }

  async createStaff(
    tenantId: string,
    dto: { full_name: string; email: string; password: string; role: 'admin' | 'manager' | 'agent' },
  ) {
    if (!this.dataSource) {
      throw new BadRequestException('DataSource chưa sẵn sàng');
    }

    if (await this.emailExistsAnywhere(dto.email)) {
      throw new ConflictException('Email này đã được sử dụng trong hệ thống');
    }

    const passwordHash = await hash(dto.password, 10);

    try {
      return await withTenant(this.dataSource, tenantId, async (manager) => {
        const roles: Array<{ role_id: string }> = await manager.query(
          `SELECT role_id FROM public.roles WHERE role_name = $1 LIMIT 1`,
          [dto.role],
        );
        if (!roles[0]) {
          throw new BadRequestException(`Không tìm thấy vai trò ${dto.role}`);
        }

        const inserted: Array<{
          user_id: string;
          full_name: string;
          email: string;
          status: string;
          created_at: Date;
        }> = await manager.query(
          `INSERT INTO public.users (
             tenant_id, full_name, email, password_hash, role_id, status
           )
           VALUES ($1, $2, $3, $4, $5, 'active')
           RETURNING user_id, full_name, email, status, created_at`,
          [tenantId, dto.full_name, dto.email, passwordHash, roles[0].role_id],
        );

        return {
          ...inserted[0],
          role: dto.role,
        };
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException('Email này đã được sử dụng trong hệ thống');
      }
      throw error;
    }
  }

  async updateStaff(
    actor: AuthUser,
    targetUserId: string,
    dto: { role?: 'admin' | 'manager' | 'agent'; status?: 'active' | 'inactive' },
  ) {
    if (!dto.role && !dto.status) {
      throw new BadRequestException('Cần chọn vai trò hoặc trạng thái cần cập nhật');
    }
    if (
      targetUserId === actor.user_id &&
      (dto.status === 'inactive' || (dto.role && dto.role !== 'admin'))
    ) {
      throw new BadRequestException(
        'Không thể tự khóa hoặc hạ quyền tài khoản Admin đang đăng nhập',
      );
    }
    if (!this.dataSource) {
      throw new BadRequestException('DataSource chưa sẵn sàng');
    }

    return withTenant(this.dataSource, actor.tenant_id, async (manager) => {
      const existing: Array<{ user_id: string; role_name: string }> =
        await manager.query(
          `SELECT u.user_id, r.role_name
           FROM public.users u
           JOIN public.roles r ON r.role_id = u.role_id
           WHERE u.tenant_id = $1 AND u.user_id = $2
             AND r.role_name IN ('admin', 'manager', 'agent')
           LIMIT 1`,
          [actor.tenant_id, targetUserId],
        );
      if (!existing[0]) {
        throw new NotFoundException('Không tìm thấy nhân viên trong doanh nghiệp này');
      }

      let nextRoleId: string | null = null;
      if (dto.role) {
        const roles: Array<{ role_id: string }> = await manager.query(
          `SELECT role_id FROM public.roles WHERE role_name = $1 LIMIT 1`,
          [dto.role],
        );
        if (!roles[0]) {
          throw new BadRequestException(`Không tìm thấy vai trò ${dto.role}`);
        }
        nextRoleId = roles[0].role_id;
      }

      const updatedRaw = await manager.query(
        `UPDATE public.users
         SET role_id = COALESCE($3::uuid, role_id),
             status = COALESCE($4, status)
         WHERE tenant_id = $1 AND user_id = $2
         RETURNING user_id, full_name, email, status`,
        [actor.tenant_id, targetUserId, nextRoleId, dto.status ?? null],
      );
      const updatedRow = (
        Array.isArray(updatedRaw[0]) ? updatedRaw[0][0] : updatedRaw[0]
      ) as {
        user_id: string;
        full_name: string;
        email: string;
        status: string;
      };

      return {
        ...updatedRow,
        role: dto.role ?? existing[0].role_name,
      };
    });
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
      const saved = await this.tenants.save(tenant);
      if (dto.status === 'inactive') {
        this.disconnectTenantSockets(tenantId);
      }
      return this.toView(saved);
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
    const saved = await this.tenants.save(tenant);
    this.disconnectTenantSockets(tenantId);
    return this.toView(saved);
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
