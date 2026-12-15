import {
  IsBoolean,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export const ALLOWED_CHANNEL_TYPES = ['telegram', 'email', 'web'] as const;
export type SupportedChannelType = (typeof ALLOWED_CHANNEL_TYPES)[number];

export class UpsertChannelDto {
  @ApiProperty({ enum: ALLOWED_CHANNEL_TYPES })
  @IsIn(ALLOWED_CHANNEL_TYPES)
  channel_type!: SupportedChannelType;

  @ApiPropertyOptional({ maxLength: 50 })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  channel_name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  is_active?: boolean;

  @ApiPropertyOptional({ type: 'object', additionalProperties: true })
  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;
}
