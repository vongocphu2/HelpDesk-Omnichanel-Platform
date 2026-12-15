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
  UnauthorizedException,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import {
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  Validate,
} from 'class-validator';
import { AuthGuard, type AuthenticatedRequest } from '../auth/auth.guard.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { TenantAccess } from '../auth/tenant-access.decorator.js';
import { TenantGuard, type TenantRequest } from '../auth/tenant.guard.js';
import { SyncOrderDto } from './dto/sync-order.dto.js';
import { UpsertChannelDto } from './dto/upsert-channel.dto.js';
import { CreateTicketDto } from '../tickets/dto/create-ticket.dto.js';
import { AttachmentValidator } from '../tickets/dto/attachment.validator.js';
import { IntegrationsService } from './integrations.service.js';
import { verifyVisitorToken } from './widget-security.util.js';

class LinkOrderDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  external_order_id!: string;
}

class CreateWidgetMessageDto {
  @IsOptional()
  @IsUUID()
  customer_id?: string;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  content?: string;

  @IsOptional()
  @IsString()
  @Validate(AttachmentValidator)
  attachment_url?: string;
}

class RateWidgetTicketDto {
  @IsInt()
  @Min(1)
  @Max(5)
  rating!: number;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  feedback?: string;
}

class RegisterTelegramWebhookDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  public_base_url?: string;
}

@ApiTags('Integrations')
@Controller('integrations')
export class IntegrationsController {
  constructor(private readonly integrations: IntegrationsService) {}

  @Get('widget/bootstrap')
  @TenantAccess('site-key')
  @UseGuards(ThrottlerGuard, TenantGuard)
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @ApiHeader({ name: 'X-Site-Key', required: true })
  widgetBootstrap(@Req() req: TenantRequest) {
    return { tenant_id: req.tenantId };
  }

  @Get('widget/config')
  @TenantAccess('site-key')
  @UseGuards(ThrottlerGuard, TenantGuard)
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @ApiHeader({ name: 'X-Site-Key', required: true })
  @ApiOperation({ summary: 'Lấy cấu hình giao diện công khai cho Chatbox Widget (chỉ tên, màu, lời chào)' })
  widgetConfig(@Req() req: TenantRequest) {
    return this.integrations.getWidgetConfig(req.tenantId);
  }

  @Post('widget/tickets')
  @HttpCode(201)
  @TenantAccess('site-key')
  @UseGuards(ThrottlerGuard, TenantGuard)
  @Throttle({ default: { limit: 20, ttl: 60000 } })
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

  private async verifyWidgetSession(req: TenantRequest, ticketId: string) {
    const visitorToken =
      req.get('X-Visitor-Token')?.trim() ??
      req.get('Authorization')?.replace(/^Bearer\s+/i, '').trim();

    if (!visitorToken) {
      throw new UnauthorizedException('Thiếu X-Visitor-Token hợp lệ của phiên trò chuyện.');
    }

    let claims;
    try {
      claims = await verifyVisitorToken(visitorToken);
    } catch {
      throw new UnauthorizedException('X-Visitor-Token không hợp lệ hoặc đã hết hạn.');
    }

    if (claims.tenant_id !== req.tenantId || claims.ticket_id !== ticketId) {
      throw new UnauthorizedException('Phiên trò chuyện không khớp với ticket hiện tại.');
    }

    return claims;
  }

  @Get('widget/tickets/:ticketId/messages')
  @TenantAccess('site-key')
  @UseGuards(ThrottlerGuard, TenantGuard)
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @ApiHeader({ name: 'X-Site-Key', required: true })
  @ApiHeader({ name: 'X-Visitor-Token', required: true })
  @ApiOperation({ summary: 'Khôi phục lịch sử trò chuyện Web Widget khi khách tải lại trang' })
  async getWidgetMessages(
    @Req() req: TenantRequest,
    @Param('ticketId', ParseUUIDPipe) ticketId: string,
  ) {
    const claims = await this.verifyWidgetSession(req, ticketId);
    const data = await this.integrations.getWidgetConversation(
      req.tenantId,
      ticketId,
      claims.customer_id,
    );
    return { statusCode: 200, data };
  }

  @Post('widget/tickets/:ticketId/messages')
  @HttpCode(201)
  @TenantAccess('site-key')
  @UseGuards(ThrottlerGuard, TenantGuard)
  @Throttle({ default: { limit: 40, ttl: 60000 } })
  @ApiHeader({ name: 'X-Site-Key', required: true, description: 'Site Key công khai của cửa hàng' })
  @ApiHeader({ name: 'X-Visitor-Token', required: true, description: 'Token phiên khách do server cấp khi tạo ticket' })
  @ApiOperation({ summary: 'Khách gửi thêm tin nhắn 2 chiều từ Web Widget vào ticket đã tạo' })
  @ApiResponse({ status: 201, description: 'Gửi tin nhắn thành công.' })
  @ApiResponse({ status: 401, description: 'Thiếu hoặc sai X-Visitor-Token.' })
  @ApiResponse({ status: 404, description: 'Không tìm thấy ticket hoặc không khớp khách hàng.' })
  async addWidgetMessage(
    @Req() req: TenantRequest,
    @Param('ticketId', ParseUUIDPipe) ticketId: string,
    @Body(new ValidationPipe({ whitelist: true, transform: true }))
    dto: CreateWidgetMessageDto,
  ) {
    const claims = await this.verifyWidgetSession(req, ticketId);
    const message = await this.integrations.addWidgetMessage(
      req.tenantId,
      ticketId,
      {
        customer_id: claims.customer_id,
        content: dto.content ?? '',
        attachment_url: dto.attachment_url,
      },
    );
    return {
      statusCode: 201,
      message: 'Gửi tin nhắn thành công!',
      data: message,
    };
  }

  @Post('widget/tickets/:ticketId/close')
  @HttpCode(200)
  @TenantAccess('site-key')
  @UseGuards(ThrottlerGuard, TenantGuard)
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiHeader({ name: 'X-Site-Key', required: true })
  @ApiHeader({ name: 'X-Visitor-Token', required: true })
  @ApiOperation({ summary: 'Khách hàng bấm kết thúc cuộc trò chuyện trên Web Widget' })
  async closeWidgetTicket(
    @Req() req: TenantRequest,
    @Param('ticketId', ParseUUIDPipe) ticketId: string,
  ) {
    const claims = await this.verifyWidgetSession(req, ticketId);
    const data = await this.integrations.closeWidgetTicket(
      req.tenantId,
      ticketId,
      claims.customer_id,
    );
    return {
      statusCode: 200,
      message: 'Đã kết thúc cuộc trò chuyện.',
      data,
    };
  }

  @Post('widget/tickets/:ticketId/rating')
  @HttpCode(200)
  @TenantAccess('site-key')
  @UseGuards(ThrottlerGuard, TenantGuard)
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiHeader({ name: 'X-Site-Key', required: true })
  @ApiHeader({ name: 'X-Visitor-Token', required: true })
  @ApiOperation({ summary: 'Khách hàng gửi đánh giá 1-5 sao cho nhân viên CSKH' })
  async rateWidgetTicket(
    @Req() req: TenantRequest,
    @Param('ticketId', ParseUUIDPipe) ticketId: string,
    @Body(new ValidationPipe({ whitelist: true, transform: true }))
    dto: RateWidgetTicketDto,
  ) {
    const claims = await this.verifyWidgetSession(req, ticketId);
    const data = await this.integrations.rateWidgetTicket(
      req.tenantId,
      ticketId,
      claims.customer_id,
      dto.rating,
      dto.feedback,
    );
    return {
      statusCode: 200,
      message: 'Cảm ơn bạn đã gửi đánh giá!',
      data,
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

  @Post('channels/telegram/register-webhook')
  @ApiBearerAuth()
  @UseGuards(AuthGuard, RolesGuard)
  @Roles('admin')
  @HttpCode(200)
  @ApiOperation({ summary: 'Tự động đăng ký Telegram Webhook HTTPS cho kênh Telegram của doanh nghiệp hiện tại' })
  async registerTelegramWebhook(
    @Req() req: AuthenticatedRequest,
    @Body(new ValidationPipe({ whitelist: true, transform: true }))
    dto: RegisterTelegramWebhookDto,
  ) {
    return this.integrations.registerTelegramWebhook(
      req.user.tenant_id,
      dto.public_base_url,
    );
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
