import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsNotEmpty, IsString, Matches, MinLength } from 'class-validator';
import { AuthGuard } from '../auth/auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { TenantsService } from './tenants.service.js';

class CreateTenantBodyDto {
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  name!: string;

  @IsString()
  @IsNotEmpty()
  @Matches(/^[a-z0-9-]+$/, {
    message: 'slug chỉ được chứa chữ thường, số và dấu gạch ngang',
  })
  slug!: string;
}

@ApiTags('Tenants (Quản lý Shop Multi-Tenant)')
@ApiBearerAuth()
@UseGuards(AuthGuard, RolesGuard)
@Roles('admin', 'manager')
@Controller('tenants')
export class TenantsController {
  constructor(private readonly tenantsService: TenantsService) {}

  @Get()
  @ApiOperation({ summary: 'Lấy danh sách tất cả Shop (Tenants)' })
  async findAll() {
    const data = await this.tenantsService.findAll();
    return {
      statusCode: HttpStatus.OK,
      data,
    };
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Tạo Shop mới và sinh Site Key / API Key' })
  async create(@Body() body: CreateTenantBodyDto) {
    const data = await this.tenantsService.createTenant(body);
    return {
      statusCode: HttpStatus.CREATED,
      message: 'Tạo Shop thành công',
      data,
    };
  }

  @Post(':id/rotate-keys')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Xoay vòng Site Key & API Key cho Shop' })
  async rotateKeys(@Param('id') id: string) {
    const data = await this.tenantsService.rotateKeys(id);
    return {
      statusCode: HttpStatus.OK,
      message: 'Đã xoay vòng khóa thành công',
      data,
    };
  }
}
