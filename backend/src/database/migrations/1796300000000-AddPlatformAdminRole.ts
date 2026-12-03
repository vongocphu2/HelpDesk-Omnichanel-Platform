import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddPlatformAdminRole1796300000000 implements MigrationInterface {
  name = 'AddPlatformAdminRole1796300000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      INSERT INTO public.roles (role_id, role_name)
      VALUES (gen_random_uuid(), 'platform_admin')
      ON CONFLICT (role_name) DO NOTHING
    `);
  }

  async down(): Promise<void> {
    throw new Error(
      'Không tự động xóa vai trò platform_admin để tránh khóa tài khoản quản trị hệ thống.',
    );
  }
}
