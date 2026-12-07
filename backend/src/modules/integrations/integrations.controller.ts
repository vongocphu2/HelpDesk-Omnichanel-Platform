import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { AuthGuard, type AuthenticatedRequest } from '../auth/auth.guard.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { TenantAccess } from '../auth/tenant-access.decorator.js';
import { TenantGuard, type TenantRequest } from '../auth/tenant.guard.js';
import { SyncOrderDto } from './dto/sync-order.dto.js';
import { UpsertChannelDto } from './dto/upsert-channel.dto.js';
import { CreateTicketDto } from '../tickets/dto/create-ticket.dto.js';
import { IntegrationsService } from './integrations.service.js';

class LinkOrderDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  external_order_id!: string;
}

@ApiTags('Integrations')
@Controller('integrations')
export class IntegrationsController {
  constructor(private readonly integrations: IntegrationsService) {}

  @Get('widget/bootstrap')
  @TenantAccess('site-key')
  @UseGuards(TenantGuard)
  @ApiHeader({ name: 'X-Site-Key', required: true })
  widgetBootstrap(@Req() req: TenantRequest) {
    return { tenant_id: req.tenantId };
  }

  @Post('widget/tickets')
  @HttpCode(201)
  @TenantAccess('site-key')
  @UseGuards(TenantGuard)
  @ApiHeader({ name: 'X-Site-Key', required: true, description: 'Site Key công khai của cửa hàng' })
  @ApiOperation({ summary: 'Tạo ticket từ Web Widget theo X-Site-Key (Task 6.9)' })
  @ApiResponse({ status: 201, description: 'Tạo ticket thành công.' })
  @ApiResponse({ status: 401, description: 'Thiếu hoặc sai X-Site-Key.' })
  async createWidgetTicket(
    @Req() req: TenantRequest,
    @Body(new ValidationPipe({ whitelist: true, transform: true }))
    dto: CreateTicketDto,
  ) {
    const ticket = await this.integrations.createWidgetTicket(req.tenantId, dto);
    return {
      statusCode: 201,
      message: 'Tạo vé yêu cầu hỗ trợ thành công!',
      data: ticket,
    };
  }

  @Put('tickets/:ticketId/order')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles('agent', 'admin', 'manager')
  linkOrder(
    @Req() req: AuthenticatedRequest,
    @Param('ticketId', ParseUUIDPipe) ticketId: string,
    @Body() dto: LinkOrderDto,
  ) {
    return this.integrations.linkOrder(req.user.tenant_id, ticketId, dto.external_order_id);
  }

  @Post('sync')
  @HttpCode(200)
  @TenantAccess('api-key')
  @UseGuards(TenantGuard)
  @ApiHeader({ name: 'X-API-Key', required: true, description: 'API Key bí mật của cửa hàng' })
  @ApiOperation({ summary: 'Đồng bộ thông tin đơn hàng từ hệ thống cửa hàng' })
  @ApiResponse({ status: 200, description: 'Đồng bộ đơn hàng thành công.' })
  @ApiResponse({ status: 401, description: 'Thiếu hoặc sai X-API-Key.' })
  @ApiResponse({ status: 409, description: 'Trùng mã đơn hàng nhưng khác khách sở hữu.' })
  sync(@Req() req: TenantRequest, @Body() dto: SyncOrderDto) {
    return this.integrations.sync(req.tenantId, dto);
  }

  @Get('channels')
  @ApiBearerAuth()
  @UseGuards(AuthGuard, RolesGuard)
  @Roles('admin', 'manager')
  @ApiOperation({ summary: 'Lấy danh sách cấu hình kênh theo cửa hàng hiện tại' })
  async listChannels(@Req() req: AuthenticatedRequest) {
    const channels = await this.integrations.listChannels(req.user.tenant_id);
    return { channels };
  }

  @Post('channels')
  @ApiBearerAuth()
  @UseGuards(AuthGuard, RolesGuard)
  @Roles('admin', 'manager')
  @ApiOperation({ summary: 'Tạo hoặc cập nhật cấu hình kênh Telegram/Email theo cửa hàng' })
  async upsertChannel(
    @Req() req: AuthenticatedRequest,
    @Body() dto: UpsertChannelDto,
  ) {
    const channel = await this.integrations.upsertChannel(req.user.tenant_id, dto);
    return { channel };
  }

  @Put('channels')
  @ApiBearerAuth()
  @UseGuards(AuthGuard, RolesGuard)
  @Roles('admin', 'manager')
  @ApiOperation({ summary: 'Cập nhật cấu hình kênh Telegram/Email theo cửa hàng' })
  async updateChannelByType(
    @Req() req: AuthenticatedRequest,
    @Body() dto: UpsertChannelDto,
  ) {
    const channel = await this.integrations.upsertChannel(req.user.tenant_id, dto);
    return { channel };
  }

  @Put('channels/:channelId')
  @ApiBearerAuth()
  @UseGuards(AuthGuard, RolesGuard)
  @Roles('admin', 'manager')
  @ApiOperation({ summary: 'Cập nhật cấu hình kênh theo channelId trong cửa hàng' })
  async updateChannelById(
    @Req() req: AuthenticatedRequest,
    @Param('channelId', ParseUUIDPipe) channelId: string,
    @Body() dto: UpsertChannelDto,
  ) {
    const channel = await this.integrations.upsertChannel(
      req.user.tenant_id,
      dto,
      channelId,
    );
    return { channel };
  }
}
