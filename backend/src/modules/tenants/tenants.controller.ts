import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { AuthGuard, type AuthenticatedRequest } from '../auth/auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { CreateTenantDto } from './dto/create-tenant.dto.js';
import { UpdateTenantDto } from './dto/update-tenant.dto.js';
import { TenantsService } from './tenants.service.js';

@ApiTags('Tenants')
@ApiBearerAuth()
@Controller('tenants')
@UseGuards(AuthGuard, RolesGuard)
@Roles('admin', 'platform_admin')
export class TenantsController {
  constructor(private readonly tenants: TenantsService) {}

  @Get()
  @ApiOperation({ summary: 'Liệt kê Shop được phép quản lý' })
  list(@Req() req: AuthenticatedRequest) {
    return this.tenants.list(req.user).then((data) => ({
      statusCode: HttpStatus.OK,
      data,
    }));
  }

  @Post()
  @Roles('platform_admin')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Tạo Shop mới và cấp API key' })
  @ApiResponse({
    status: HttpStatus.CREATED,
    description: 'API key chỉ được trả về một lần.',
  })
  async create(@Body() dto: CreateTenantDto) {
    return {
      statusCode: HttpStatus.CREATED,
      data: await this.tenants.create(dto),
    };
  }

  @Get(':tenantId')
  get(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.tenants.get(tenantId, req.user).then((data) => ({
      statusCode: HttpStatus.OK,
      data,
    }));
  }

  @Patch(':tenantId')
  async update(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Body() dto: UpdateTenantDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return {
      statusCode: HttpStatus.OK,
      data: await this.tenants.update(tenantId, dto, req.user),
    };
  }

  @Delete(':tenantId')
  @Roles('platform_admin')
  @HttpCode(HttpStatus.OK)
  async deactivate(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return {
      statusCode: HttpStatus.OK,
      data: await this.tenants.deactivate(tenantId, req.user),
    };
  }

  @Post(':tenantId/rotate-site-key')
  @Header('Cache-Control', 'no-store')
  async rotateSiteKey(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return {
      statusCode: HttpStatus.OK,
      data: await this.tenants.rotateSiteKey(tenantId, req.user),
    };
  }

  @Post(':tenantId/rotate-api-key')
  @Header('Cache-Control', 'no-store')
  async rotateApiKey(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return {
      statusCode: HttpStatus.OK,
      data: await this.tenants.rotateApiKey(tenantId, req.user),
    };
  }
}
