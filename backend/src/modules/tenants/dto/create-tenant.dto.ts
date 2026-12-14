import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { BILLING_CYCLES, PLAN_TIERS } from '../../../common/plans/plan-entitlements.js';

export class CreateTenantDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  name!: string;

  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  slug!: string;

  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' && value.trim() ? value.trim() : undefined,
  )
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  admin_full_name?: string;

  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' && value.trim()
      ? value.trim().toLowerCase()
      : undefined,
  )
  @IsEmail()
  @MaxLength(255)
  admin_email?: string;

  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' && value.length > 0 ? value : undefined,
  )
  @IsString()
  @MinLength(8)
  @MaxLength(72)
  admin_password?: string;

  @IsOptional()
  @IsIn(PLAN_TIERS)
  requested_plan_tier?: (typeof PLAN_TIERS)[number];

  @IsOptional()
  @IsIn(BILLING_CYCLES)
  requested_billing_cycle?: (typeof BILLING_CYCLES)[number];
}
