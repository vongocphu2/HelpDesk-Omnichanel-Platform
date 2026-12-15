import {
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsString,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class SyncOrderDto {
  @ApiProperty({ example: 'CUST-001' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  external_customer_id!: string;

  @ApiProperty({ example: 'DH-901' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  external_order_id!: string;

  @ApiProperty({ example: 'Khách demo' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  customer_name!: string;

  @ApiProperty({ example: 'Áo Blazer đen XL' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  product_name!: string;

  @ApiProperty({ example: 1 })
  @IsInt()
  @Min(1)
  quantity!: number;

  @ApiProperty({ example: 450000 })
  @IsNumber()
  @Min(0)
  total_amount!: number;

  @ApiProperty({ example: 'VND' })
  @IsString()
  @Matches(/^[A-Z]{3}$/, {
    message: 'currency phải gồm đúng 3 chữ cái viết hoa (ví dụ: VND, USD)',
  })
  currency!: string;

  @ApiProperty({ example: 'PENDING' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  order_status!: string;
}
