import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateRoundRobinState1661508456000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS public.round_robin_state (
        scope_key   TEXT PRIMARY KEY,
        last_agent_id UUID NULL,
        updated_at  TIMESTAMP WITH TIME ZONE DEFAULT now()
      );
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS public.round_robin_state;`);
  }
}
