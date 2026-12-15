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
  ValidationPipe,
} from '@nestjs/common';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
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
import { BILLING_CYCLES, PLAN_TIERS } from '../../common/plans/plan-entitlements.js';

const TENANT_STAFF_ROLES = ['admin', 'manager', 'agent'] as const;

class RequestUpgradeDto {
  @IsIn(['plus', 'pro'])
  plan_tier!: 'plus' | 'pro';

  @IsOptional()
  @IsIn(BILLING_CYCLES)
  billing_cycle?: (typeof BILLING_CYCLES)[number];
}

class UpdateTenantPlanDto {
  @IsOptional()
  @IsIn(['approve', 'reject'])
  action?: 'approve' | 'reject';

  @IsOptional()
  @IsIn(PLAN_TIERS)
  plan_tier?: (typeof PLAN_TIERS)[number];

  @IsOptional()
  @IsIn(BILLING_CYCLES)
  billing_cycle?: (typeof BILLING_CYCLES)[number];
}

class CreateStaffDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  full_name!: string;

  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(255)
  email!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(72)
  password!: string;

  @IsIn(TENANT_STAFF_ROLES)
  role!: (typeof TENANT_STAFF_ROLES)[number];
}

class UpdateStaffDto {
  @IsOptional()
  @IsIn(TENANT_STAFF_ROLES)
  role?: (typeof TENANT_STAFF_ROLES)[number];

  @IsOptional()
  @IsIn(['active', 'inactive'])
  status?: 'active' | 'inactive';
}

const INCIDENT_CATEGORIES = ['ai_model', 'channel', 'widget', 'other'] as const;

class CreateTenantIncidentDto {
  @IsIn(INCIDENT_CATEGORIES)
  category!: (typeof INCIDENT_CATEGORIES)[number];

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(4)
  @MaxLength(200)
  title!: string;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(8)
  @MaxLength(2000)
  details!: string;
}

class ResolveIncidentDto {
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(500)
  resolution_note?: string;
}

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

  @Get('overview')
  @Roles('platform_admin')
  @ApiOperation({ summary: 'Tổng quan vận hành toàn nền tảng (chỉ số đếm, không lộ nội dung chat)' })
  async overview() {
    return {
      statusCode: HttpStatus.OK,
      data: await this.tenants.getPlatformOverview(),
    };
  }

  @Post('incidents')
  @Roles('admin', 'manager')
  @ApiOperation({ summary: 'Doanh nghiệp gửi báo lỗi vận hành về Chủ nền tảng' })
  async reportIncident(
    @Req() req: AuthenticatedRequest,
    @Body(new ValidationPipe({ whitelist: true, transform: true }))
    dto: CreateTenantIncidentDto,
  ) {
    return {
      statusCode: HttpStatus.CREATED,
      message: 'Đã gửi báo cáo sự cố về Chủ nền tảng HelpDesk+.',
      data: await this.tenants.reportTenantIncident(req.user, dto),
    };
  }

  @Get('incidents/mine')
  @Roles('admin', 'manager')
  @ApiOperation({ summary: 'Xem danh sách báo lỗi doanh nghiệp đã gửi Chủ nền tảng' })
  async listMyIncidents(@Req() req: AuthenticatedRequest) {
    return {
      statusCode: HttpStatus.OK,
      data: await this.tenants.listTenantIncidents(req.user),
    };
  }

  @Patch('incidents/:incidentId/resolve')
  @Roles('platform_admin')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Chủ nền tảng đánh dấu đã xử lý cảnh báo / báo lỗi' })
  async resolveIncident(
    @Param('incidentId', ParseUUIDPipe) incidentId: string,
    @Body(new ValidationPipe({ whitelist: true, transform: true }))
    dto: ResolveIncidentDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return {
      statusCode: HttpStatus.OK,
      message: 'Đã đánh dấu xử lý sự cố.',
      data: await this.tenants.resolvePlatformIncident(
        incidentId,
        req.user,
        dto.resolution_note,
      ),
    };
  }

  @Get('staff')
  @Roles('admin', 'manager')
  @ApiOperation({ summary: 'Danh sách nhân sự trong doanh nghiệp hiện tại' })
  async listStaff(@Req() req: AuthenticatedRequest) {
    return {
      statusCode: HttpStatus.OK,
      data: await this.tenants.listStaff(req.user.tenant_id),
    };
  }

  @Post('staff')
  @Roles('admin')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Admin doanh nghiệp tạo nhân viên (Manager / Agent / Admin)' })
  async createStaff(
    @Req() req: AuthenticatedRequest,
    @Body(new ValidationPipe({ whitelist: true, transform: true }))
    dto: CreateStaffDto,
  ) {
    return {
      statusCode: HttpStatus.CREATED,
      data: await this.tenants.createStaff(req.user.tenant_id, dto),
    };
  }

  @Patch('staff/:userId')
  @Roles('admin')
  @ApiOperation({ summary: 'Admin doanh nghiệp đổi vai trò hoặc khóa/mở khóa nhân viên' })
  async updateStaff(
    @Req() req: AuthenticatedRequest,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body(new ValidationPipe({ whitelist: true, transform: true }))
    dto: UpdateStaffDto,
  ) {
    return {
      statusCode: HttpStatus.OK,
      data: await this.tenants.updateStaff(req.user, userId, dto),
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

  @Post(':tenantId/upgrade-request')
  @Roles('admin')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Admin doanh nghiệp gửi yêu cầu nâng cấp gói lên Plus hoặc Pro' })
  async requestUpgrade(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Body(new ValidationPipe({ whitelist: true, transform: true }))
    dto: RequestUpgradeDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return {
      statusCode: HttpStatus.OK,
      message: 'Đã gửi yêu cầu nâng cấp gói. Chủ nền tảng sẽ xác nhận và kích hoạt sớm nhất.',
      data: await this.tenants.requestUpgrade(tenantId, req.user, dto),
    };
  }

  @Patch(':tenantId/plan')
  @Roles('platform_admin')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Chủ nền tảng xác nhận thanh toán & kích hoạt hoặc đổi gói Free/Plus/Pro' })
  async updatePlan(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Body(new ValidationPipe({ whitelist: true, transform: true }))
    dto: UpdateTenantPlanDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return {
      statusCode: HttpStatus.OK,
      message: 'Cập nhật gói dịch vụ thành công.',
      data: await this.tenants.updateTenantPlan(tenantId, req.user, dto),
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
