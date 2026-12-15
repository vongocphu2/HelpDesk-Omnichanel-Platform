import {
    Body,
    Controller,
    Get,
    Header,
    HttpCode,
    HttpStatus,
    Patch,
    Post,
    Req,
    UseGuards,
    ValidationPipe,
} from '@nestjs/common';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import {
    ApiBearerAuth,
    ApiOperation,
    ApiResponse,
    ApiTags,
} from '@nestjs/swagger';
import { AuthService } from './auth.service.js';
import { AuthGuard } from './auth.guard.js';
import type { AuthenticatedRequest } from './auth.guard.js';
import { LoginDto } from './dto/login.dto.js';
import { ThrottlerGuard } from '@nestjs/throttler';

class UpdateProfileDto {
    @IsOptional()
    @IsString()
    @MinLength(2)
    @MaxLength(150)
    full_name?: string;

    @IsOptional()
    @IsString()
    @MaxLength(500000)
    avatar_url?: string;

    @IsOptional()
    @IsString()
    @MaxLength(72)
    current_password?: string;

    @IsOptional()
    @IsString()
    @MinLength(8)
    @MaxLength(72)
    new_password?: string;
}

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
    constructor(private readonly authService: AuthService) { }

    @Post('login')
    @UseGuards(ThrottlerGuard)
    @HttpCode(HttpStatus.OK)
    @Header('Cache-Control', 'no-store')
    @ApiOperation({ summary: 'Đăng nhập tài khoản nhân viên' })
    @ApiResponse({ status: 200, description: 'Đăng nhập thành công.' })
    @ApiResponse({ status: 400, description: 'Dữ liệu không hợp lệ.' })
    @ApiResponse({ status: 401, description: 'Đăng nhập bị từ chối.' })
    async login(@Body() dto: LoginDto) {
        const result = await this.authService.login(dto);

        return {
            statusCode: HttpStatus.OK,
            message: 'Đăng nhập thành công',
            data: result,
        };
    }

    @Get('me')
    @UseGuards(AuthGuard)
    @ApiBearerAuth()
    @Header('Cache-Control', 'no-store')
    @ApiOperation({ summary: 'Xem tài khoản đang đăng nhập' })
    @ApiResponse({ status: 200, description: 'Token hợp lệ.' })
    @ApiResponse({ status: 401, description: 'Thiếu hoặc sai token.' })
    me(@Req() request: AuthenticatedRequest) {
        return {
            statusCode: HttpStatus.OK,
            data: request.user,
        };
    }

    @Patch('me')
    @UseGuards(AuthGuard)
    @ApiBearerAuth()
    @Header('Cache-Control', 'no-store')
    @ApiOperation({ summary: 'Cập nhật hồ sơ cá nhân (họ tên, avatar, mật khẩu)' })
    async updateMe(
        @Req() request: AuthenticatedRequest,
        @Body(new ValidationPipe({ whitelist: true, transform: true }))
        dto: UpdateProfileDto,
    ) {
        const updated = await this.authService.updateProfile(request.user, dto);
        return {
            statusCode: HttpStatus.OK,
            message: 'Đã lưu thông tin hồ sơ cá nhân.',
            data: updated,
        };
    }
}