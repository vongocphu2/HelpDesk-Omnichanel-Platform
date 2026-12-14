import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export const KB_CATEGORIES = [
  'faq',
  'policy',
  'product',
  'technical',
  'billing',
  'account',
] as const;

export const KB_STATUSES = ['draft', 'published'] as const;

export class CreateKnowledgeBaseDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().normalize('NFC') : value))
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  @MaxLength(255)
  title!: string;

  @IsOptional()
  @IsIn(KB_CATEGORIES)
  category?: (typeof KB_CATEGORIES)[number];

  @Transform(({ value }) => (typeof value === 'string' ? value.trim().normalize('NFC') : value))
  @IsString()
  @IsNotEmpty()
  @MinLength(10)
  @MaxLength(10000)
  content!: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  keywords?: string[];

  @IsOptional()
  @IsIn(KB_STATUSES)
  status?: (typeof KB_STATUSES)[number];

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}

export class UpdateKnowledgeBaseDto {
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().normalize('NFC') : value))
  @IsString()
  @MinLength(2)
  @MaxLength(255)
  title?: string;

  @IsOptional()
  @IsIn(KB_CATEGORIES)
  category?: (typeof KB_CATEGORIES)[number];

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().normalize('NFC') : value))
  @IsString()
  @MinLength(10)
  @MaxLength(10000)
  content?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  keywords?: string[];

  @IsOptional()
  @IsIn(KB_STATUSES)
  status?: (typeof KB_STATUSES)[number];

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}

export class ImportKnowledgeUrlDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  url!: string;
}

export class UpdateRagSettingsDto {
  @IsNumber()
  @Min(0.3)
  @Max(0.95)
  rag_similarity_threshold!: number;
}

export class UploadKnowledgeFileDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  file_name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  mime_type?: string;

  @IsString()
  @IsNotEmpty()
  content_base64!: string;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().normalize('NFC') : value))
  @IsString()
  @MaxLength(255)
  title?: string;

  @IsOptional()
  @IsIn(KB_CATEGORIES)
  category?: (typeof KB_CATEGORIES)[number];

  @IsOptional()
  @IsBoolean()
  auto_publish?: boolean;
}
