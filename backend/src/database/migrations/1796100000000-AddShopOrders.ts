import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddShopOrders1796100000000 implements MigrationInterface {
  name = 'AddShopOrders1796100000000';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      CREATE TABLE public.shop_orders (
        tenant_id uuid NOT NULL REFERENCES public.tenants(tenant_id),
        external_order_id varchar(150) NOT NULL,
        external_customer_id varchar(150) NOT NULL,
        customer_name varchar(255) NOT NULL,
        product_name varchar(255) NOT NULL,
        quantity integer NOT NULL CHECK (quantity > 0),
        total_amount numeric(14, 2) NOT NULL CHECK (total_amount >= 0),
        currency varchar(3) NOT NULL,
        order_status varchar(40) NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (tenant_id, external_order_id)
      );

      CREATE INDEX ix_shop_orders_customer
        ON public.shop_orders (tenant_id, external_customer_id);

      ALTER TABLE public.shop_orders ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.shop_orders FORCE ROW LEVEL SECURITY;

      CREATE POLICY shop_orders_tenant_policy ON public.shop_orders
        USING (
          tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
        )
        WITH CHECK (
          tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
        );
    `);
  }

  async down(): Promise<void> {
    throw new Error('Back up synchronized orders before rolling back.');
  }
}
