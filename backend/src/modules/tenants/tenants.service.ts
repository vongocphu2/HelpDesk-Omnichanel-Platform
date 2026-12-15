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
import {
  buildTransferReference,
  computePlanAmountVnd,
  getPlanEntitlements,
  normalizePlanTier,
  type BillingCycle,
  type PlanEntitlements,
  type PlanTier,
} from '../../common/plans/plan-entitlements.js';
import { seedDefaultSlaPoliciesForTenant } from '../../common/sla/sla.util.js';
import type { CreateTenantDto } from './dto/create-tenant.dto.js';
import type { UpdateTenantDto } from './dto/update-tenant.dto.js';

type TenantView = Pick<
  Tenant,
  'tenant_id' | 'name' | 'slug' | 'site_key' | 'status'
> & {
  api_key_configured: boolean;
  plan_tier: PlanTier;
  plan_billing_cycle: BillingCycle;
  requested_plan_tier: PlanTier | null;
  requested_billing_cycle: BillingCycle | null;
  upgrade_requested_at: Date | null;
  entitlements: PlanEntitlements;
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
        plan_tier: true,
        plan_billing_cycle: true,
        requested_plan_tier: true,
        requested_billing_cycle: true,
        upgrade_requested_at: true,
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
    const wantsUpgrade =
      dto.requested_plan_tier === 'plus' || dto.requested_plan_tier === 'pro';
    const requestedCycle: BillingCycle =
      dto.requested_billing_cycle === 'yearly' ? 'yearly' : 'monthly';
    const tenant = this.tenants.create({
      name: dto.name,
      slug: dto.slug,
      site_key: this.generateSiteKey(),
      api_key_hash: this.hashApiKey(apiKey),
      status: 'active',
      plan_tier: 'free',
      plan_billing_cycle: 'monthly',
      requested_plan_tier: wantsUpgrade ? dto.requested_plan_tier : null,
      requested_billing_cycle: wantsUpgrade ? requestedCycle : null,
      upgrade_requested_at: wantsUpgrade ? new Date() : null,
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

            await seedDefaultSlaPoliciesForTenant(manager, savedTenant.tenant_id);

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
      plan_tier: PlanTier;
      plan_billing_cycle: BillingCycle;
      requested_plan_tier: PlanTier | null;
      requested_billing_cycle: BillingCycle | null;
      upgrade_requested_at: Date | null;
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
        plan_tier?: string;
        plan_billing_cycle?: string;
        requested_plan_tier?: string | null;
        requested_billing_cycle?: string | null;
        upgrade_requested_at?: Date | null;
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
          t.plan_tier,
          t.plan_billing_cycle,
          t.requested_plan_tier,
          t.requested_billing_cycle,
          t.upgrade_requested_at,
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
        ORDER BY (t.requested_plan_tier IS NOT NULL) DESC, t.name ASC
      `);
      }

      tenantStats = rows.map((row) => ({
        tenant_id: row.tenant_id,
        name: row.name,
        slug: row.slug,
        site_key: row.site_key,
        status: row.status,
        plan_tier: normalizePlanTier(row.plan_tier),
        plan_billing_cycle:
          row.plan_billing_cycle === 'yearly' ? 'yearly' : 'monthly',
        requested_plan_tier: row.requested_plan_tier
          ? normalizePlanTier(row.requested_plan_tier)
          : null,
        requested_billing_cycle:
          row.requested_billing_cycle === 'yearly'
            ? 'yearly'
            : row.requested_billing_cycle === 'monthly'
              ? 'monthly'
              : null,
        upgrade_requested_at: row.upgrade_requested_at ?? null,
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
      pending_upgrades: tenantStats.filter((t) => Boolean(t.requested_plan_tier)).length,
      total_staff: tenantStats.reduce((sum, t) => sum + t.staff_count, 0),
      total_tickets: tenantStats.reduce((sum, t) => sum + t.ticket_count, 0),
      unresolved_tickets: tenantStats.reduce(
        (sum, t) => sum + t.unresolved_count,
        0,
      ),
      urgent_tickets: tenantStats.reduce((sum, t) => sum + t.urgent_count, 0),
    };

    let incidents: Array<{
      incident_id: string;
      tenant_id: string | null;
      tenant_name: string | null;
      tenant_slug: string | null;
      source: string;
      severity: string;
      category: string;
      error_code: string | null;
      title: string;
      details: string;
      reporter_email: string | null;
      status: string;
      resolution_note: string | null;
      resolved_at: Date | null;
      occurrences: number;
      last_occurred_at: Date;
      created_at: Date;
    }> = [];

    if (this.dataSource) {
      try {
        incidents = await this.dataSource.query(`
          SELECT
            i.incident_id,
            i.tenant_id,
            t.name AS tenant_name,
            t.slug AS tenant_slug,
            i.source,
            i.severity,
            i.category,
            i.error_code,
            i.title,
            i.details,
            i.reporter_email,
            i.status,
            i.resolution_note,
            i.resolved_at,
            i.occurrences,
            i.last_occurred_at,
            i.created_at
          FROM public.platform_incidents i
          LEFT JOIN public.tenants t ON t.tenant_id = i.tenant_id
          ORDER BY (i.status = 'open') DESC, i.last_occurred_at DESC
          LIMIT 30
        `);
      } catch {
        incidents = [];
      }
    }

    const openIncidents = incidents.filter((i) => i.status === 'open').length;

    return {
      summary: {
        ...summary,
        open_incidents: openIncidents,
      },
      tenants: tenantStats,
      incidents,
      infrastructure: {
        database: { status: dbStatus, latency_ms: dbLatencyMs },
        redis_configured: Boolean(
          this.configService?.get<string>('redis.host') ||
            process.env.REDIS_HOST,
        ),
        ai_model:
          this.configService?.get<string>('ai.model') ||
          process.env.LLM_MODEL ||
          'gemini-3.5-flash-lite',
        ai_fallback_models:
          this.configService?.get<string[]>('ai.fallbackModels') ?? [
            'gemini-3.1-flash-lite',
            'gemini-flash-lite-latest',
          ],
        uptime_seconds: Math.floor(process.uptime()),
      },
    };
  }

  async reportTenantIncident(
    user: AuthUser,
    dto: { category: string; title: string; details: string },
  ) {
    if (!this.dataSource) {
      throw new BadRequestException('Cơ sở dữ liệu chưa sẵn sàng');
    }
    const rows: Array<Record<string, unknown>> = await this.dataSource.query(
      `INSERT INTO public.platform_incidents (
         tenant_id, source, severity, category, title, details,
         reporter_user_id, reporter_email, status
       )
       VALUES ($1::uuid, 'tenant_report', 'warning', $2, $3, $4, $5::uuid, $6, 'open')
       RETURNING incident_id, tenant_id, source, severity, category, title, details,
                 reporter_email, status, resolution_note, resolved_at, occurrences,
                 last_occurred_at, created_at`,
      [
        user.tenant_id,
        dto.category,
        dto.title.trim(),
        dto.details.trim(),
        user.user_id,
        user.email,
      ],
    );
    return rows[0];
  }

  async listTenantIncidents(user: AuthUser) {
    if (!this.dataSource) return [];
    return this.dataSource.query(
      `SELECT
         incident_id, source, severity, category, title, details,
         reporter_email, status, resolution_note, resolved_at, created_at
       FROM public.platform_incidents
       WHERE tenant_id = $1::uuid
         AND source = 'tenant_report'
       ORDER BY created_at DESC
       LIMIT 20`,
      [user.tenant_id],
    );
  }

  async resolvePlatformIncident(
    incidentId: string,
    user: AuthUser,
    resolutionNote?: string,
  ) {
    if (user.role !== 'platform_admin') {
      throw new ForbiddenException('Chỉ Chủ nền tảng mới có quyền xử lý sự cố');
    }
    if (!this.dataSource) {
      throw new BadRequestException('Cơ sở dữ liệu chưa sẵn sàng');
    }
    const rows: Array<Record<string, unknown>> = await this.dataSource.query(
      `UPDATE public.platform_incidents
       SET status = 'resolved',
           resolution_note = $2,
           resolved_by = $3::uuid,
           resolved_at = NOW()
       WHERE incident_id = $1::uuid
       RETURNING incident_id, status, resolution_note, resolved_at`,
      [incidentId, resolutionNote?.trim() || null, user.user_id],
    );
    if (!rows[0]) {
      throw new NotFoundException('Không tìm thấy cảnh báo sự cố');
    }
    return rows[0];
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

    const tenantRows: Array<{ plan_tier?: string | null }> = await this.dataSource
      .query(`SELECT plan_tier FROM public.tenants WHERE tenant_id = $1 LIMIT 1`, [tenantId])
      .catch(() => []);
    const entitlements = getPlanEntitlements(tenantRows[0]?.plan_tier ?? 'pro');
    if (entitlements.maxStaff !== null) {
      const currentStaff = await this.listStaff(tenantId);
      if (currentStaff.length >= entitlements.maxStaff) {
        throw new ForbiddenException(
          `Gói ${entitlements.label} giới hạn tối đa ${entitlements.maxStaff} tài khoản nhân sự. Vui lòng nâng cấp gói trong Cài đặt Doanh nghiệp để thêm nhân viên.`,
        );
      }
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

  async requestUpgrade(
    tenantId: string,
    user: AuthUser,
    dto: { plan_tier: 'plus' | 'pro'; billing_cycle?: BillingCycle },
  ) {
    const tenant = await this.findTenant(tenantId, user);
    const currentTier = normalizePlanTier(tenant.plan_tier);
    const targetTier = dto.plan_tier;
    const rank: Record<PlanTier, number> = { free: 0, plus: 1, pro: 2 };
    if (rank[targetTier] <= rank[currentTier]) {
      throw new BadRequestException(
        `Doanh nghiệp hiện đã ở gói ${getPlanEntitlements(currentTier).label}, chỉ có thể gửi yêu cầu nâng lên gói cao hơn.`,
      );
    }

    const cycle: BillingCycle = dto.billing_cycle === 'yearly' ? 'yearly' : 'monthly';
    tenant.requested_plan_tier = targetTier;
    tenant.requested_billing_cycle = cycle;
    tenant.upgrade_requested_at = new Date();
    const saved = await this.tenants.save(tenant);

    return {
      tenant: this.toView(saved),
      transfer_info: {
        reference_code: buildTransferReference(saved.slug, targetTier),
        amount_vnd: computePlanAmountVnd(targetTier, cycle),
        billing_cycle: cycle,
        plan_tier: targetTier,
      },
    };
  }

  // .shortcut: Platform Admin activates plans manually after transfer verification; future PayOS/SePay/VNPay webhook calls this exact method.
  async updateTenantPlan(
    tenantId: string,
    user: AuthUser,
    dto: {
      action?: 'approve' | 'reject';
      plan_tier?: PlanTier;
      billing_cycle?: BillingCycle;
    },
  ): Promise<TenantView> {
    if (user.role !== 'platform_admin') {
      throw new ForbiddenException('Chỉ Chủ nền tảng mới có quyền kích hoạt hoặc thay đổi gói dịch vụ.');
    }

    const tenant = await this.findTenant(tenantId, user);
    if (dto.action === 'reject') {
      tenant.requested_plan_tier = null;
      tenant.requested_billing_cycle = null;
      tenant.upgrade_requested_at = null;
    } else if (dto.action === 'approve') {
      const targetTier = dto.plan_tier
        ? normalizePlanTier(dto.plan_tier)
        : tenant.requested_plan_tier
          ? normalizePlanTier(tenant.requested_plan_tier)
          : null;
      if (!targetTier) {
        throw new BadRequestException('Doanh nghiệp này chưa có yêu cầu nâng gói đang chờ duyệt.');
      }
      tenant.plan_tier = targetTier;
      tenant.plan_billing_cycle =
        dto.billing_cycle ??
        (tenant.requested_billing_cycle === 'yearly' ? 'yearly' : 'monthly');
      tenant.requested_plan_tier = null;
      tenant.requested_billing_cycle = null;
      tenant.upgrade_requested_at = null;
    } else if (dto.plan_tier) {
      tenant.plan_tier = normalizePlanTier(dto.plan_tier);
      if (dto.billing_cycle) {
        tenant.plan_billing_cycle = dto.billing_cycle;
      }
      tenant.requested_plan_tier = null;
      tenant.requested_billing_cycle = null;
      tenant.upgrade_requested_at = null;
    } else {
      throw new BadRequestException('Cần truyền action (approve/reject) hoặc plan_tier (free/plus/pro).');
    }

    const saved = await this.tenants.save(tenant);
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
        plan_tier: true,
        plan_billing_cycle: true,
        requested_plan_tier: true,
        requested_billing_cycle: true,
        upgrade_requested_at: true,
      },
    });

    if (!tenant) throw new NotFoundException('Không tìm thấy cửa hàng');
    return tenant;
  }

  private toView(tenant: Tenant): TenantView {
    const planTier = normalizePlanTier(tenant.plan_tier);
    return {
      tenant_id: tenant.tenant_id,
      name: tenant.name,
      slug: tenant.slug,
      site_key: tenant.site_key,
      status: tenant.status,
      api_key_configured: Boolean(tenant.api_key_hash),
      plan_tier: planTier,
      plan_billing_cycle:
        tenant.plan_billing_cycle === 'yearly' ? 'yearly' : 'monthly',
      requested_plan_tier: tenant.requested_plan_tier
        ? normalizePlanTier(tenant.requested_plan_tier)
        : null,
      requested_billing_cycle:
        tenant.requested_billing_cycle === 'yearly'
          ? 'yearly'
          : tenant.requested_billing_cycle === 'monthly'
            ? 'monthly'
            : null,
      upgrade_requested_at: tenant.upgrade_requested_at ?? null,
      entitlements: getPlanEntitlements(planTier),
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
