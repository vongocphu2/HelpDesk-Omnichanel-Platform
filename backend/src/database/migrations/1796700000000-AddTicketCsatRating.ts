import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddTicketCsatRating1796700000000 implements MigrationInterface {
  name = 'AddTicketCsatRating1796700000000';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      ALTER TABLE public.tickets
        ADD COLUMN IF NOT EXISTS csat_rating smallint,
        ADD COLUMN IF NOT EXISTS csat_feedback text,
        ADD COLUMN IF NOT EXISTS csat_rated_at timestamptz;

      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'chk_tickets_csat_rating_range'
        ) THEN
          ALTER TABLE public.tickets
            ADD CONSTRAINT chk_tickets_csat_rating_range
            CHECK (csat_rating IS NULL OR (csat_rating >= 1 AND csat_rating <= 5));
        END IF;
      END
      $$;
    `);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`
      ALTER TABLE public.tickets
        DROP CONSTRAINT IF EXISTS chk_tickets_csat_rating_range,
        DROP COLUMN IF EXISTS csat_rated_at,
        DROP COLUMN IF EXISTS csat_feedback,
        DROP COLUMN IF EXISTS csat_rating;
    `);
  }
}
