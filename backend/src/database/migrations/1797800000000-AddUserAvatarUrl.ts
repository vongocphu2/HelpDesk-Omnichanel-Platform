import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddUserAvatarUrl1797800000000 implements MigrationInterface {
  name = 'AddUserAvatarUrl1797800000000';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      ALTER TABLE public.users
        ADD COLUMN IF NOT EXISTS avatar_url text NULL;
    `);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`
      ALTER TABLE public.users
        DROP COLUMN IF EXISTS avatar_url;
    `);
  }
}
