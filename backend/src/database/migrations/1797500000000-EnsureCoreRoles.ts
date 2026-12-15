import type { MigrationInterface, QueryRunner } from 'typeorm';

export class EnsureCoreRoles1797500000000 implements MigrationInterface {
  name = 'EnsureCoreRoles1797500000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      INSERT INTO public.roles (role_id, role_name)
      VALUES
        (gen_random_uuid(), 'platform_admin'),
        (gen_random_uuid(), 'admin'),
        (gen_random_uuid(), 'manager'),
        (gen_random_uuid(), 'agent'),
        (gen_random_uuid(), 'customer')
      ON CONFLICT (role_name) DO NOTHING
    `);
  }

  async down(): Promise<void> {
    // Không xóa các vai trò nền tảng vì users đang tham chiếu ON DELETE RESTRICT.
  }
}
