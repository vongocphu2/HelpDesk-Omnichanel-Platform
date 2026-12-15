import {
    IsEmail,
    IsOptional,
    IsString,
    MaxLength,
    MinLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class LoginDto {
    @ApiProperty({
        example: 'admin@example.com',
    })
    @IsEmail()
    @MaxLength(255)
    email: string;

    @ApiProperty({
        format: 'password',
        description: 'Mật khẩu tài khoản',
    })
    @IsString()
    @MinLength(1)
    @MaxLength(72)
    password: string;

    @ApiPropertyOptional({
        example: 'shop-a',
        description: 'Slug của cửa hàng (mặc định shop-a nếu chưa truyền)',
    })
    @IsOptional()
    @IsString()
    @MinLength(1)
    @MaxLength(80)
    shop_slug?: string;
}
