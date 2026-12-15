import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateInitialSchema1793000000000 implements MigrationInterface {
  name = 'CreateInitialSchema1793000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE public.roles (
        role_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        role_name varchar(50) NOT NULL UNIQUE
      );

      CREATE TABLE public.users (
        user_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        full_name varchar(255) NOT NULL,
        email varchar(255) NOT NULL UNIQUE,
        phone varchar(20),
        password_hash varchar(255),
        role_id uuid NOT NULL REFERENCES public.roles(role_id) ON DELETE RESTRICT,
        team_id uuid,
        status varchar(20) NOT NULL DEFAULT 'active',
        created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE public.teams (
        team_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        team_name varchar(100) NOT NULL,
        manager_id uuid
      );

      ALTER TABLE public.users
        ADD CONSTRAINT fk_users_team
        FOREIGN KEY (team_id) REFERENCES public.teams(team_id) ON DELETE SET NULL;

      ALTER TABLE public.teams
        ADD CONSTRAINT fk_teams_manager
        FOREIGN KEY (manager_id) REFERENCES public.users(user_id) ON DELETE SET NULL;

      CREATE TABLE public.channels (
        channel_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        channel_name varchar(50) NOT NULL,
        channel_type varchar(20) NOT NULL,
        config_json text
      );

      CREATE TABLE public.sla_policies (
        sla_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        priority varchar(20) NOT NULL,
        response_minutes integer NOT NULL DEFAULT 0,
        resolution_minutes integer NOT NULL DEFAULT 0
      );

      CREATE TABLE public.tickets (
        ticket_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        ticket_code varchar(20) NOT NULL UNIQUE,
        customer_id uuid NOT NULL REFERENCES public.users(user_id) ON DELETE RESTRICT,
        assigned_agent_id uuid REFERENCES public.users(user_id) ON DELETE SET NULL,
        team_id uuid REFERENCES public.teams(team_id) ON DELETE SET NULL,
        channel_id uuid NOT NULL REFERENCES public.channels(channel_id) ON DELETE RESTRICT,
        sla_id uuid REFERENCES public.sla_policies(sla_id) ON DELETE SET NULL,
        subject varchar(255) NOT NULL,
        status varchar(20) NOT NULL DEFAULT 'new',
        priority varchar(20) NOT NULL DEFAULT 'medium',
        sentiment_label varchar(20),
        sentiment_score numeric(4, 3),
        is_urgent_bumped boolean NOT NULL DEFAULT false,
        created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
        closed_at timestamp
      );

      CREATE TABLE public.ticket_messages (
        message_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        ticket_id uuid NOT NULL REFERENCES public.tickets(ticket_id) ON DELETE CASCADE,
        sender_id uuid REFERENCES public.users(user_id) ON DELETE SET NULL,
        sender_type varchar(20) NOT NULL,
        content text NOT NULL,
        attachments text,
        is_ai_draft boolean NOT NULL DEFAULT false,
        created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE public.ticket_status_history (
        history_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        ticket_id uuid NOT NULL REFERENCES public.tickets(ticket_id) ON DELETE CASCADE,
        old_status varchar(20),
        new_status varchar(20) NOT NULL,
        changed_by uuid REFERENCES public.users(user_id) ON DELETE SET NULL,
        changed_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE public.audit_logs (
        log_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid REFERENCES public.users(user_id) ON DELETE SET NULL,
        action varchar(100) NOT NULL,
        target_table varchar(100),
        target_id uuid,
        created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE public.email_processed_messages (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        mailbox varchar(255) NOT NULL,
        uid_validity varchar(100) NOT NULL,
        imap_uid integer NOT NULL,
        message_id varchar(500),
        ticket_id uuid REFERENCES public.tickets(ticket_id) ON DELETE SET NULL,
        status varchar(20) NOT NULL DEFAULT 'processing',
        created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP
      );

      CREATE UNIQUE INDEX "UQ_email_mailbox_uid"
        ON public.email_processed_messages (mailbox, uid_validity, imap_uid);
    `);
  }

  async down(): Promise<void> {
    throw new Error(
      'Không tự động xóa schema nền để tránh mất dữ liệu; cần sao lưu và xử lý rollback thủ công.',
    );
  }
}
