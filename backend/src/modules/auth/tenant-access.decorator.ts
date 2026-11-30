import { SetMetadata } from '@nestjs/common';

export type TenantAccessMode = 'site-key' | 'api-key';

export const TENANT_ACCESS = 'tenant-access';

export const TenantAccess = (mode: TenantAccessMode) =>
  SetMetadata(TENANT_ACCESS, mode);
