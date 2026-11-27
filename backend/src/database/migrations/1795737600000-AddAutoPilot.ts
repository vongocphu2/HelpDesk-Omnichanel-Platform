import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddAutoPilot1795737600000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      ALTER TABLE tickets
        ADD COLUMN IF NOT EXISTS is_auto_resolved boolean NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS auto_pilot_action varchar(20),
        ADD COLUMN IF NOT EXISTS ai_draft_reply text,
        ADD COLUMN IF NOT EXISTS ai_input_message_id uuid;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS telegram_chat_id varchar(50);
      CREATE TABLE IF NOT EXISTS knowledge_base (
        kb_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        title varchar(255) NOT NULL, category varchar(50) NOT NULL, content text NOT NULL,
        keywords jsonb NOT NULL DEFAULT '[]', is_active boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
      );
    `);
  }

  async down(): Promise<void> {
    throw new Error('Back up stored drafts and knowledge base articles before rolling back.');
  }
}
