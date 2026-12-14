import {
  BadRequestException,
  Body,
  Controller,
  Header,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { CreateTenantDto } from './dto/create-tenant.dto.js';
import { TenantsService } from './tenants.service.js';

@ApiTags('Tenants')
@Controller('tenants')
export class TenantsPublicController {
  constructor(private readonly tenants: TenantsService) {}

  @Post('register')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Doanh nghiệp B2B tự đăng ký Workspace mới trên nền tảng HelpDesk+' })
  @ApiResponse({ status: HttpStatus.CREATED, description: 'Tạo Workspace và tài khoản Admin doanh nghiệp thành công.' })
  async registerB2b(@Body() dto: CreateTenantDto) {
    if (!dto.admin_email || !dto.admin_password) {
      throw new BadRequestException(
        'Vui lòng nhập đầy đủ email và mật khẩu quản trị viên doanh nghiệp.',
      );
    }
    const created = await this.tenants.create(dto);
    return {
      statusCode: HttpStatus.CREATED,
      message: 'Đăng ký Workspace doanh nghiệp thành công!',
      data: created,
    };
  }
}
