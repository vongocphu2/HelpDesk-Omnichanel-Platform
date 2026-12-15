import type { MigrationInterface, QueryRunner } from 'typeorm';

export class MultiTenantTelegramConstraints1796200000000
  implements MigrationInterface
{
  name = 'MultiTenantTelegramConstraints1796200000000';

  async up(runner: QueryRunner): Promise<void> {
    // 1. Khách Telegram phân biệt theo tenant_id (cùng 1 khách nhắn nhiều Shop khác nhau)
    await runner.query(`
      ALTER TABLE public.users
      DROP CONSTRAINT IF EXISTS uq_users_telegram_user_id;

      DROP INDEX IF EXISTS public.uq_users_telegram_user_id;

      CREATE UNIQUE INDEX IF NOT EXISTS uq_users_tenant_telegram_user_id
        ON public.users (tenant_id, telegram_user_id)
        WHERE telegram_user_id IS NOT NULL;
    `);

    // 2. Chống trùng update Telegram phân biệt theo tenant_id và channel_id (hỗ trợ nhiều bot/kênh)
    await runner.query(`
      ALTER TABLE public.telegram_processed_updates
      ADD COLUMN IF NOT EXISTS channel_id uuid;

      ALTER TABLE public.telegram_processed_updates
      DROP CONSTRAINT IF EXISTS fk_telegram_processed_updates_channel_shop;

      ALTER TABLE public.telegram_processed_updates
      ADD CONSTRAINT fk_telegram_processed_updates_channel_shop
      FOREIGN KEY (tenant_id, channel_id)
      REFERENCES public.channels (tenant_id, channel_id);

      DROP INDEX IF EXISTS public.uq_telegram_processed_update_id;

      CREATE UNIQUE INDEX IF NOT EXISTS uq_telegram_processed_tenant_channel_update
        ON public.telegram_processed_updates (tenant_id, channel_id, update_id)
        WHERE channel_id IS NOT NULL;

      CREATE UNIQUE INDEX IF NOT EXISTS uq_telegram_processed_tenant_legacy_update
        ON public.telegram_processed_updates (tenant_id, update_id)
        WHERE channel_id IS NULL;
    `);
  }

  async down(_runner: QueryRunner): Promise<void> {
    throw new Error(
      'Không tự động rollback ràng buộc multi-tenant Telegram để tránh mất dữ liệu trùng giữa các Shop.',
    );
  }
}
