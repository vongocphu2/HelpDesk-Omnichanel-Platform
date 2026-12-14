import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ConfigModule } from '@nestjs/config';
import { hash, compare } from 'bcryptjs';
import pg from 'pg';

await ConfigModule.forRoot({
    envFilePath: ['.env', '../.env'],
});

const password = process.env.AUTH_TEST_PASSWORD || 'Password123456!';

if (
    !password ||
    password.length < 12 ||
    Buffer.byteLength(password, 'utf8') > 72
) {
    throw new Error('Mat khau test can it nhat 12 ky tu va toi da 72 byte');
}

if (process.env.NODE_ENV === 'production') {
    throw new Error('Khong tao tai khoan test trong production');
}

if (!process.env.DB_PASSWORD) {
    throw new Error('Thieu DB_PASSWORD');
}

const client = new pg.Client({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 5432),
    user: process.env.DB_USERNAME || 'postgres',
    password: process.env.DB_PASSWORD,
    database: process.env.DB_DATABASE || 'helpdesk_db',
});

// Đội ngũ 4 thành viên chuẩn của đồ án C1SE.92 (Phú, Lộc, Phúc, Đoan) + Chủ hệ thống B2B SaaS
const STAFF_ACCOUNTS = [
    { email: 'platform@helpdesk.local', role: 'platform_admin', fullName: 'Chủ hệ thống HelpDesk+' },
    { email: 'admin@example.com', role: 'admin', fullName: 'Võ Ngọc Phú' },
    { email: 'manager@example.com', role: 'manager', fullName: 'Võ Thị Thu Lộc' },
    { email: 'agent@example.com', role: 'agent', fullName: 'Võ Hồng Phúc' },
    { email: 'doan.agent@example.com', role: 'agent', fullName: 'Trương Đình Thảo Đoan' },
];

const results = [];

await client.connect();

try {
    await client.query('BEGIN');

    let tenantResult = await client.query(
        `SELECT tenant_id
         FROM tenants
         ORDER BY (slug = 'shop-a') DESC, name ASC
         LIMIT 1`,
    );

    if (tenantResult.rowCount === 0) {
        tenantResult = await client.query(
            `INSERT INTO tenants (name, slug, site_key)
             VALUES ('Shop A', 'shop-a', $1)
             RETURNING tenant_id`,
            [`pk_${randomUUID()}`],
        );
    }

    const tenantId = tenantResult.rows[0].tenant_id;
    await client.query(
        `SELECT set_config('app.current_tenant_id', $1, true)`,
        [tenantId],
    );

    for (const account of STAFF_ACCOUNTS) {
        const { email, role, fullName } = account;

        await client.query(
            `INSERT INTO roles (role_id, role_name)
             VALUES ($1, $2)
             ON CONFLICT (role_name) DO NOTHING`,
            [randomUUID(), role],
        );

        const roleResult = await client.query(
            'SELECT role_id FROM roles WHERE role_name = $1',
            [role],
        );

        assert.equal(roleResult.rowCount, 1);

        const existing = await client.query(
            `SELECT u.user_id, u.full_name, u.password_hash, u.status, r.role_name
             FROM users u
             JOIN roles r ON r.role_id = u.role_id
             WHERE u.email = $1 AND u.tenant_id = $2`,
            [email, tenantId],
        );

        if (existing.rowCount > 0) {
            const user = existing.rows[0];

            const matches =
                user.password_hash &&
                await compare(password, user.password_hash);

            if (
                matches &&
                user.status === 'active' &&
                user.role_name === role &&
                user.full_name === fullName
            ) {
                results.push({ email, fullName, role, result: 'EXISTS_OK' });
                continue;
            }

            const updatedHash = await hash(password, 12);
            await client.query(
                `UPDATE users
                 SET full_name = $1,
                     password_hash = $2,
                     role_id = $3,
                     status = 'active'
                 WHERE user_id = $4`,
                [fullName, updatedHash, roleResult.rows[0].role_id, user.user_id],
            );
            results.push({ email, fullName, role, result: 'UPDATED_OK' });
            continue;
        }

        const passwordHash = await hash(password, 12);

        const inserted = await client.query(
            `INSERT INTO users (
                tenant_id, user_id, full_name, email,
                password_hash, role_id, status
             )
             VALUES ($1, $2, $3, $4, $5, $6, 'active')
             RETURNING user_id, status`,
            [
                tenantId,
                randomUUID(),
                fullName,
                email,
                passwordHash,
                roleResult.rows[0].role_id,
            ],
        );

        assert.equal(inserted.rowCount, 1);
        assert.equal(inserted.rows[0].status, 'active');

        results.push({ email, fullName, role, result: 'CREATED' });
    }

    assert.equal(results.length, STAFF_ACCOUNTS.length);

    await client.query('COMMIT');
    console.table(results);
    console.log(`PASS: ${results.length} tai khoan (4 thanh vien C1SE.92 + platform_admin) da san sang`);
} catch (error) {
    await client.query('ROLLBACK');
    throw error;
} finally {
    await client.end();
}
