import {
    Injectable,
    UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { compare } from 'bcryptjs';
import { SignJWT, jwtVerify } from 'jose';
import { Tenant } from '../../database/entities/tenant.entity.js';
import { User } from '../../database/entities/user.entity.js';
import { withTenant } from '../../database/with-tenant.js';
import { LoginDto } from './dto/login.dto.js';

const STAFF_ROLES = ['admin', 'manager', 'agent', 'platform_admin'];
const JWT_ISSUER = 'helpdesk-api';
const JWT_AUDIENCE = 'helpdesk-staff';
const DEFAULT_SHOP_SLUG = 'shop-a';
const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Existing databases may store role names in uppercase; RBAC uses lowercase.
function normalizeRole(roleName: string | undefined): string {
    return roleName?.toLowerCase() ?? '';
}

export interface AuthUser {
    user_id: string;
    tenant_id: string;
    full_name: string;
    email: string | null;
    role: string;
}

@Injectable()
export class AuthService {
    private readonly key: Uint8Array;
    private readonly lifetimeSeconds: number;

    constructor(
        private readonly dataSource: DataSource,
        @InjectRepository(Tenant)
        private readonly tenants: Repository<Tenant>,
        config: ConfigService,
    ) {
        const secret = config.get<string>('jwt.secret') ?? '';
        const expiresIn = config.get<string>('jwt.expiresIn') ?? '1h';

        if (!/^[0-9a-f]{64}$/i.test(secret)) {
            throw new Error(
                'JWT_SECRET phải là chuỗi hex 64 ký tự được tạo ngẫu nhiên',
            );
        }

        const duration = /^([1-9]\d*)(s|m|h|d)$/.exec(expiresIn);

        if (!duration) {
            throw new Error(
                'JWT_EXPIRES_IN không hợp lệ, ví dụ hợp lệ: 30m hoặc 1h',
            );
        }

        const units: Record<string, number> = {
            s: 1,
            m: 60,
            h: 3600,
            d: 86400,
        };

        this.lifetimeSeconds = Number(duration[1]) * units[duration[2]];

        if (
            !Number.isSafeInteger(this.lifetimeSeconds) ||
            this.lifetimeSeconds > 7 * 86400
        ) {
            throw new Error('Thời hạn JWT phải từ 1 giây đến 7 ngày');
        }

        this.key = Buffer.from(secret, 'hex');
    }

    private toAuthUser(user: User): AuthUser {
        return {
            user_id: user.user_id,
            tenant_id: user.tenant_id,
            full_name: user.full_name,
            email: user.email,
            role: normalizeRole(user.role?.role_name),
        };
    }

    async login(dto: LoginDto) {
        if (Buffer.byteLength(dto.password, 'utf8') > 72) {
            throw new UnauthorizedException(
                'Email hoặc mật khẩu không đúng',
            );
        }

        const explicitSlug = dto.shop_slug?.trim().toLowerCase();
        let tenant: Pick<Tenant, 'tenant_id'> | null = null;

        if (explicitSlug) {
            tenant = await this.tenants.findOne({
                where: { slug: explicitSlug, status: 'active' },
                select: { tenant_id: true },
            });
        } else {
            if (typeof this.dataSource?.query === 'function') {
                let matchedTenantId: string | null = null;
                try {
                    const fnRows: Array<{ tenant_id: string | null }> =
                        await this.dataSource.query(
                            `SELECT public.find_active_tenant_by_email($1) AS tenant_id`,
                            [dto.email],
                        );
                    matchedTenantId = fnRows[0]?.tenant_id ?? null;
                } catch {
                    const matched: Array<{ tenant_id: string }> =
                        await this.dataSource.query(
                            `SELECT t.tenant_id
                             FROM public.users u
                             JOIN public.tenants t ON t.tenant_id = u.tenant_id
                             WHERE LOWER(u.email) = LOWER($1)
                               AND t.status = 'active'
                             LIMIT 1`,
                            [dto.email],
                        );
                    matchedTenantId = matched[0]?.tenant_id ?? null;
                }
                if (matchedTenantId) {
                    tenant = { tenant_id: matchedTenantId };
                }
            }
            if (!tenant) {
                tenant = await this.tenants.findOne({
                    where: { slug: DEFAULT_SHOP_SLUG, status: 'active' },
                    select: { tenant_id: true },
                });
            }
        }

        if (!tenant) {
            throw new UnauthorizedException(
                'Email hoặc mật khẩu không đúng',
            );
        }

        const user = await withTenant(
            this.dataSource,
            tenant.tenant_id,
            async (manager) =>
                manager
                    .getRepository(User)
                    .createQueryBuilder('user')
                    .addSelect('user.password_hash')
                    .leftJoinAndSelect('user.role', 'role')
                    .where('user.email = :email', { email: dto.email })
                    .andWhere('user.tenant_id = :tenantId', {
                        tenantId: tenant.tenant_id,
                    })
                    .getOne(),
        );

        const passwordMatches = user?.password_hash
            ? await compare(dto.password, user.password_hash)
            : false;

        if (
            !user ||
            !passwordMatches ||
            user.status !== 'active' ||
            !STAFF_ROLES.includes(normalizeRole(user.role?.role_name))
        ) {
            throw new UnauthorizedException(
                'Email hoặc mật khẩu không đúng',
            );
        }

        const now = Math.floor(Date.now() / 1000);

        const accessToken = await new SignJWT({ tenant_id: user.tenant_id })
            .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
            .setSubject(user.user_id)
            .setIssuer(JWT_ISSUER)
            .setAudience(JWT_AUDIENCE)
            .setIssuedAt(now)
            .setExpirationTime(now + this.lifetimeSeconds)
            .sign(this.key);

        return {
            access_token: accessToken,
            token_type: 'Bearer',
            expires_in: this.lifetimeSeconds,
            user: this.toAuthUser(user),
        };
    }

    async authenticate(token: string): Promise<AuthUser> {
        let userId: string;
        let tenantId: string;

        try {
            const { payload } = await jwtVerify(token, this.key, {
                algorithms: ['HS256'],
                issuer: JWT_ISSUER,
                audience: JWT_AUDIENCE,
                requiredClaims: ['sub', 'iat', 'exp'],
            });

            if (
                typeof payload.sub !== 'string' ||
                !UUID_PATTERN.test(payload.sub) ||
                typeof payload.tenant_id !== 'string' ||
                !UUID_PATTERN.test(payload.tenant_id)
            ) {
                throw new Error('Invalid token subject or tenant_id');
            }

            userId = payload.sub;
            tenantId = payload.tenant_id;
        } catch {
            throw new UnauthorizedException(
                'Token không hợp lệ hoặc đã hết hạn',
            );
        }

        const tenant = await this.tenants.findOne({
            where: { tenant_id: tenantId, status: 'active' },
            select: { tenant_id: true },
        });

        if (!tenant) {
            throw new UnauthorizedException(
                'Tài khoản không còn quyền truy cập',
            );
        }

        const user = await withTenant(
            this.dataSource,
            tenantId,
            async (manager) =>
                manager.getRepository(User).findOne({
                    where: { user_id: userId, tenant_id: tenantId },
                    relations: { role: true },
                }),
        );

        if (
            !user ||
            user.status !== 'active' ||
            !STAFF_ROLES.includes(normalizeRole(user.role?.role_name))
        ) {
            throw new UnauthorizedException(
                'Tài khoản không còn quyền truy cập',
            );
        }

        return this.toAuthUser(user);
    }
}
