import type { DataSource, EntityManager } from 'typeorm';

export async function withTenant<T>(
  dataSource: DataSource,
  tenantId: string,
  work: (manager: EntityManager) => Promise<T>,
): Promise<T> {
  return dataSource.transaction(async (manager) => {
    await manager.query(
      "SELECT set_config('app.current_tenant_id', $1, true)",
      [tenantId],
    );
    return work(manager);
  });
}
