\set ON_ERROR_STOP on
\pset pager off
BEGIN;
DO $$
BEGIN
  IF current_database() <> 'helpdesk_task63_20261129_122710' THEN
    RAISE EXCEPTION 'Unexpected test database: %', current_database();
  END IF;
  IF NOT EXISTS (SELECT FROM public.typeorm_migrations
                 WHERE name = 'AddMultiTenantRls1796000000000') THEN
    RAISE EXCEPTION 'Task 6.3 migration missing';
  END IF;
END $$;

-- The role, shops and all test records disappear at ROLLBACK.
CREATE ROLE task63_rls_probe NOLOGIN NOSUPERUSER NOBYPASSRLS;
GRANT USAGE ON SCHEMA public TO task63_rls_probe;
GRANT SELECT ON public.roles TO task63_rls_probe;
GRANT SELECT, INSERT, UPDATE ON public.users, public.channels,
  public.tickets, public.ticket_messages TO task63_rls_probe;

SELECT gen_random_uuid() AS shop_a, gen_random_uuid() AS shop_b \gset
INSERT INTO public.tenants (tenant_id, name, slug, site_key)
VALUES (:'shop_a', 'Test A', 'test-' || :'shop_a', 'pk_' || :'shop_a'),
       (:'shop_b', 'Test B', 'test-' || :'shop_b', 'pk_' || :'shop_b');
SELECT set_config('task63.shop_a', :'shop_a', true),
       set_config('task63.shop_b', :'shop_b', true);

SET LOCAL ROLE task63_rls_probe;
SELECT current_database(), current_user, rolsuper, rolbypassrls
FROM pg_roles WHERE rolname = current_user;

DO $$
DECLARE
  a uuid := current_setting('task63.shop_a')::uuid;
  b uuid := current_setting('task63.shop_b')::uuid;
  shop uuid;
  customer_role uuid;
  customer uuid;
  channel uuid;
  ticket uuid;
  a_ticket uuid;
  b_ticket uuid;
  b_channel uuid;
  changed integer;
  violated text;
BEGIN
  IF current_user <> 'task63_rls_probe' OR EXISTS (
    SELECT FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)
  ) THEN RAISE EXCEPTION 'Unexpected test role'; END IF;

  SELECT role_id INTO STRICT customer_role FROM public.roles WHERE lower(role_name) = 'customer';
  FOREACH shop IN ARRAY ARRAY[a,b] LOOP
    PERFORM set_config('app.current_tenant_id', shop::text, true);
    INSERT INTO public.users (full_name, role_id, external_customer_id)
      VALUES ('Task 6.3 customer', customer_role, 'CUST-63') RETURNING user_id INTO customer;
    INSERT INTO public.channels (channel_name, channel_type)
      VALUES ('Task 6.3 Web', 'web') RETURNING channel_id INTO channel;
    INSERT INTO public.tickets (ticket_code, customer_id, channel_id, subject)
      VALUES ('T63-' || left(shop::text, 12), customer, channel, 'Task 6.3') RETURNING ticket_id INTO ticket;
    INSERT INTO public.ticket_messages (ticket_id, sender_type, content)
      VALUES (ticket, 'customer', 'Task 6.3');
    IF shop = a THEN a_ticket := ticket;
    ELSE b_ticket := ticket; b_channel := channel; END IF;
  END LOOP;
  RAISE NOTICE 'PASS 1 - both shops can write and reuse external customer ID';

  FOREACH shop IN ARRAY ARRAY[a,b] LOOP
    PERFORM set_config('app.current_tenant_id', shop::text, true);
    ticket := CASE WHEN shop = a THEN a_ticket ELSE b_ticket END;
    IF (SELECT count(*) FROM public.tickets) <> 1
       OR NOT EXISTS (SELECT FROM public.tickets WHERE ticket_id = ticket AND tenant_id = shop)
       OR (SELECT count(*) FROM public.ticket_messages) <> 1
       OR NOT EXISTS (SELECT FROM public.ticket_messages WHERE ticket_id = ticket AND tenant_id = shop)
       OR (SELECT count(*) FROM public.users WHERE external_customer_id = 'CUST-63') <> 1
    THEN RAISE EXCEPTION 'Read isolation failed for %', shop; END IF;
  END LOOP;
  RAISE NOTICE 'PASS 2 - Shop A and B each see only their own ticket, message and customer';

  PERFORM set_config('app.current_tenant_id', a::text, true);
  UPDATE public.tickets SET subject = 'Updated by A' WHERE ticket_id = a_ticket;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 1 THEN RAISE EXCEPTION 'Own update failed'; END IF;
  RAISE NOTICE 'PASS 3 - own update affected one ticket';

  UPDATE public.tickets SET subject = 'Wrong shop' WHERE ticket_id = b_ticket;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN RAISE EXCEPTION 'Cross-shop update succeeded'; END IF;
  PERFORM set_config('app.current_tenant_id', b::text, true);
  IF NOT EXISTS (SELECT FROM public.tickets WHERE ticket_id = b_ticket AND subject = 'Task 6.3')
  THEN RAISE EXCEPTION 'Shop B ticket changed'; END IF;
  PERFORM set_config('app.current_tenant_id', a::text, true);
  RAISE NOTICE 'PASS 4 - cross-shop update affected zero tickets; B unchanged';

  BEGIN
    INSERT INTO public.channels (tenant_id, channel_name, channel_type) VALUES (b, 'Denied', 'web');
    RAISE EXCEPTION 'Cross-shop insert succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RAISE NOTICE 'PASS 5 - cross-shop insert denied';

  BEGIN
    UPDATE public.tickets SET tenant_id = b WHERE ticket_id = a_ticket;
    RAISE EXCEPTION 'Tenant reassignment succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RAISE NOTICE 'PASS 6 - tenant reassignment denied';

  BEGIN
    UPDATE public.tickets SET channel_id = b_channel WHERE ticket_id = a_ticket;
    RAISE EXCEPTION 'Cross-shop channel link succeeded';
  EXCEPTION WHEN foreign_key_violation THEN
    GET STACKED DIAGNOSTICS violated = CONSTRAINT_NAME;
    IF violated <> 'fk_tickets_channel_id_shop' THEN RAISE; END IF;
  END;
  RAISE NOTICE 'PASS 7 - cross-shop channel rejected by tenant foreign key';

  PERFORM set_config('app.current_tenant_id', '', true);
  IF EXISTS (SELECT FROM public.tickets) OR EXISTS (SELECT FROM public.ticket_messages)
  THEN RAISE EXCEPTION 'Rows visible without tenant'; END IF;
  BEGIN
    INSERT INTO public.channels (tenant_id, channel_name, channel_type) VALUES (a, 'Denied', 'web');
    RAISE EXCEPTION 'Write without tenant succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RAISE NOTICE 'PASS 8 - missing tenant denied reads and writes';
  -- Leave B active so the next transaction tests a genuine context reset.
  PERFORM set_config('app.current_tenant_id', b::text, true);
END $$;
ROLLBACK;

BEGIN;
DO $$
BEGIN
  IF nullif(current_setting('app.current_tenant_id', true), '') IS NOT NULL THEN
    RAISE EXCEPTION 'Tenant context leaked into the next transaction';
  END IF;
  RAISE NOTICE 'PASS 9 - tenant context cleared on the same connection';
END $$;
ROLLBACK;
\echo TASK 6.3 RLS: PASS
