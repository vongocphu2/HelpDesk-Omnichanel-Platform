import {
    Controller,
    Get,
    Post,
    Delete,
    Body,
    Param,
    Query,
    HttpStatus,
    HttpCode,
    Header,
    Patch,
    ValidationPipe,
    UseGuards,
    Req,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { ApiTags, ApiOperation, ApiResponse, ApiParam, ApiBearerAuth } from '@nestjs/swagger';
import { IsString, IsOptional, IsBoolean, IsIn, MaxLength, Validate } from 'class-validator';
import { TicketsService } from './tickets.service.js';
import { CreateTicketDto } from './dto/create-ticket.dto.js';
import { AttachmentValidator } from './dto/attachment.validator.js';
import { QueryTicketDto } from './dto/query-ticket.dto.js';
import { ConversationQueryDto } from './dto/conversation-query.dto.js';
import { UpdateTicketDto } from './dto/update-ticket.dto.js';
import { AssignTicketDto } from './dto/assign-ticket.dto.js';
import { AuthGuard } from '../auth/auth.guard.js';
import type { AuthenticatedRequest } from '../auth/auth.guard.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { SmartReplyService } from '../ai/smart-reply.service.js';
import { OutboundDispatcherService } from './outbound-dispatcher.service.js';

class SendReplyBodyDto {
    @IsOptional()
    @IsString()
    @MaxLength(5000)
    content?: string;

    @IsOptional()
    @IsString()
    @Validate(AttachmentValidator)
    attachment_url?: string;

    @IsOptional()
    @IsBoolean()
    is_ai_draft?: boolean;

    @IsOptional()
    @IsIn(['web', 'email', 'telegram'])
    reply_channel?: 'web' | 'email' | 'telegram';
}

@ApiTags('Tickets (Quản lý Yêu cầu Hỗ trợ)')
@Controller('tickets')
export class TicketsController {
    constructor(
        private readonly ticketsService: TicketsService,
        private readonly smartReplyService: SmartReplyService,
        private readonly outboundDispatcher: OutboundDispatcherService,
        private readonly moduleRef: ModuleRef,
    ) { }

    @Post()
    @HttpCode(HttpStatus.CREATED)
    @ApiOperation({
        summary: 'Tạo vé yêu cầu hỗ trợ từ Web Form (Task 2.1 - Phú)',
        description:
            'Tiếp nhận yêu cầu từ khách hàng qua Web Portal, tự động tạo khách hàng, sinh mã vé TK-xxxx, tạo tin nhắn đầu tiên và lịch sử trạng thái.',
    })
    @ApiResponse({
        status: HttpStatus.CREATED,
        description: 'Tạo vé thành công.',
    })
    @ApiResponse({
        status: HttpStatus.BAD_REQUEST,
        description: 'Dữ liệu đầu vào không hợp lệ (thiếu email, họ tên, tiêu đề hoặc nội dung quá ngắn).',
    })
    async createFromWebForm(@Body() createTicketDto: CreateTicketDto) {
        const ticket = await this.ticketsService.createFromWebForm(createTicketDto);
        return {
            statusCode: HttpStatus.CREATED,
            message: 'Tạo vé yêu cầu hỗ trợ thành công!',
            data: {
                ticket_id: ticket.ticket_id,
                ticket_code: ticket.ticket_code,
                status: ticket.status,
                created_at: ticket.created_at,
            },
        };
    }

    @Get()
    @ApiBearerAuth()
    @UseGuards(AuthGuard, RolesGuard)
    @Roles('admin', 'manager', 'agent')
    @ApiOperation({
        summary: 'Xem danh sách vé hỗ trợ có bộ lọc và phân trang (Task 2.2 - Phú)',
        description:
            'Lấy danh sách vé hỗ trợ đa kênh (Web, Email, Telegram). Hỗ trợ tìm kiếm theo từ khóa, lọc theo trạng thái, mức độ ưu tiên, kênh tiếp nhận. Tự động đẩy các vé khẩn cấp do AI phát hiện lên đầu.',
    })
    @ApiResponse({
        status: HttpStatus.OK,
        description: 'Lấy danh sách vé thành công.',
    })
    async findAll(@Query() query: QueryTicketDto, @Req() request: AuthenticatedRequest) {
        const result = await this.ticketsService.findAll(
            query,
            request.user.tenant_id,
            request.user.user_id,
            request.user.role,
        );
        return {
            statusCode: HttpStatus.OK,
            message: 'Lấy danh sách vé hỗ trợ thành công',
            ...result,
        };
    }

    @Patch(':id')
    @ApiBearerAuth()
    @UseGuards(AuthGuard, RolesGuard)
    @Roles('admin', 'manager', 'agent')
    @ApiOperation({
        summary: 'Cập nhật trạng thái và mức độ ưu tiên ticket (Task 4.1 - Phú)',
    })
    @ApiParam({
        name: 'id',
        description: 'UUID hoặc mã ticket',
        example: 'TK-1001',
    })
    @ApiResponse({
        status: HttpStatus.OK,
        description: 'Cập nhật ticket thành công.',
    })
    @ApiResponse({
        status: HttpStatus.BAD_REQUEST,
        description: 'Dữ liệu cập nhật không hợp lệ.',
    })
    @ApiResponse({
        status: HttpStatus.NOT_FOUND,
        description: 'Không tìm thấy ticket.',
    })
    async update(
        @Param('id') id: string,
        @Body(new ValidationPipe({
            whitelist: true,
            transform: true,
        }))
        dto: UpdateTicketDto,
        @Req() request: AuthenticatedRequest,
    ) {
        const ticket =
            request.user.role?.toLowerCase() === 'agent'
                ? await this.ticketsService.update(
                      id,
                      dto,
                      request.user.user_id,
                      request.user.tenant_id,
                      request.user.role,
                  )
                : await this.ticketsService.update(
                      id,
                      dto,
                      request.user.user_id,
                      request.user.tenant_id,
                  );
        return {
            statusCode: HttpStatus.OK,
            message: 'Cập nhật ticket thành công',
            data: {
                ticket_id: ticket.ticket_id,
                ticket_code: ticket.ticket_code,
                status: ticket.status,
                priority: ticket.priority,
                is_urgent_bumped: ticket.is_urgent_bumped,
                closed_at: ticket.closed_at,
                status_history: ticket.status_history.map((history) => ({
                    history_id: history.history_id,
                    old_status: history.old_status,
                    new_status: history.new_status,
                    changed_by: history.changed_by,
                    changed_at: history.changed_at,
                })),
            },
        };
    }

    @Get('agents')
    @ApiBearerAuth()
    @UseGuards(AuthGuard, RolesGuard)
    @Roles('admin', 'manager')
    @ApiOperation({ summary: 'Lấy danh sách Agent đang hoạt động' })
    async getActiveAgents(@Req() request: AuthenticatedRequest) {
        return {
            statusCode: HttpStatus.OK,
            message: 'Lấy danh sách Agent thành công',
            data: await this.ticketsService.getActiveAgents(request.user.tenant_id),
        };
    }

    /**
     * Sprint 5.1 — Unified Conversation History (pagination + agent access)
     */
    @Get(':id/conversation')
    @ApiBearerAuth()
    @UseGuards(AuthGuard, RolesGuard)
    @Roles('admin', 'manager', 'agent')
    @ApiOperation({
        summary: 'Lấy lịch sử hội thoại của Ticket (phân trang - Task 5.1)',
    })
    @ApiParam({
        name: 'id',
        description: 'UUID hoặc mã Ticket',
    })
    async getConversation(
        @Param('id') id: string,
        @Req() request: AuthenticatedRequest,
        @Query(new ValidationPipe({ whitelist: true, transform: true }))
        query: ConversationQueryDto,
    ) {
        const conversation = await this.ticketsService.getConversation(
            id,
            request.user.tenant_id,
            query.page,
            query.limit,
            { userId: request.user.user_id, role: request.user.role },
        );
        return {
            statusCode: HttpStatus.OK,
            message: 'Lấy lịch sử hội thoại thành công',
            data: conversation,
        };
    }

    /**
     * Sprint 5.2 — AI Auto-Draft Smart Reply
     */
    @Get(':id/smart-reply')
    @Header('Cache-Control', 'no-store')
    @ApiBearerAuth()
    @UseGuards(AuthGuard, RolesGuard)
    @Roles('admin', 'manager', 'agent')
    @ApiOperation({
        summary: 'Tạo câu trả lời gợi ý AI cho Ticket (Task 5.2)',
        description: 'Tạo bản nháp từ hội thoại của ticket để nhân viên xem và chỉnh sửa trước khi gửi.',
    })
    @ApiParam({ name: 'id', description: 'UUID hoặc mã Ticket' })
    @ApiResponse({ status: HttpStatus.OK, description: 'Draft AI được tạo thành công.' })
    @ApiResponse({ status: HttpStatus.NOT_FOUND, description: 'Không tìm thấy Ticket.' })
    @ApiResponse({ status: HttpStatus.BAD_GATEWAY, description: 'AI không trả được bản nháp.' })
    @ApiResponse({ status: HttpStatus.SERVICE_UNAVAILABLE, description: 'Dịch vụ AI chưa sẵn sàng.' })
    @ApiResponse({ status: HttpStatus.GATEWAY_TIMEOUT, description: 'Dịch vụ AI phản hồi quá chậm.' })
    async getSmartReply(@Param('id') id: string, @Req() request: AuthenticatedRequest) {
        if (
            request.user.role?.toLowerCase() === 'agent' &&
            request.user.tenant_id &&
            typeof this.ticketsService.assertAgentCanAccessTicket === 'function'
        ) {
            await this.ticketsService.assertAgentCanAccessTicket(
                id,
                request.user.tenant_id,
                request.user.user_id,
                request.user.role,
            );
        }
        const result = request.user.tenant_id
            ? await this.smartReplyService.generateDraft(id, request.user.tenant_id)
            : await this.smartReplyService.generateDraft(id);
        return {
            statusCode: HttpStatus.OK,
            message: 'Tạo gợi ý câu trả lời AI thành công',
            data: result,
        };
    }

    /**
     * Sprint 5.4 — Outbound Multi-channel Reply Dispatcher
     */
    @Post(':id/re-triage')
    @HttpCode(HttpStatus.OK)
    @ApiBearerAuth()
    @UseGuards(AuthGuard, RolesGuard)
    @Roles('admin', 'manager', 'agent')
    @ApiOperation({ summary: 'Kích hoạt lại AI phân tích cảm xúc & độ khẩn cấp (Task 2.4 / Sprint 5)' })
    async reTriageTicket(@Param('id') id: string, @Req() request: AuthenticatedRequest) {
        const { DecisionGateService } = await import('../ai/decision-gate.service.js');
        const decisionGate = this.moduleRef.get(DecisionGateService, { strict: false });
        const ticket = await this.ticketsService.findInboxTicket(
            id,
            request.user.tenant_id,
            { userId: request.user.user_id, role: request.user.role },
        );
        const result = await decisionGate.process(request.user.tenant_id, ticket.ticket_id);
        return {
            statusCode: HttpStatus.OK,
            message: 'Phân tích AI thành công',
            data: result,
        };
    }

    @Post(':id/reply')
    @ApiBearerAuth()
    @UseGuards(AuthGuard, RolesGuard)
    @Roles('admin', 'manager', 'agent')
    @HttpCode(HttpStatus.CREATED)
    @ApiOperation({
        summary: 'Agent gửi phản hồi ra kênh khách (Task 5.4)',
        description: 'Lưu tin nhắn vào DB và tự động gửi ra Email / Telegram / Web tương ứng với kênh của Ticket.',
    })
    @ApiParam({ name: 'id', description: 'UUID hoặc mã Ticket' })
    @ApiResponse({ status: HttpStatus.CREATED, description: 'Gửi phản hồi thành công.' })
    @ApiResponse({ status: HttpStatus.NOT_FOUND, description: 'Không tìm thấy Ticket.' })
    async sendReply(
        @Param('id') id: string,
        @Body(new ValidationPipe({ whitelist: true, transform: true })) dto: SendReplyBodyDto,
        @Req() request: AuthenticatedRequest,
    ) {
        const result = await this.outboundDispatcher.sendReply(
            id,
            request.user.user_id,
            {
                content: dto.content ?? '',
                attachment_url: dto.attachment_url,
                is_ai_draft: dto.is_ai_draft,
                reply_channel: dto.reply_channel,
            },
            request.user.tenant_id,
            request.user.role,
        );
        return {
            statusCode: HttpStatus.CREATED,
            message: 'Gửi phản hồi thành công',
            data: result,
        };
    }

    @Patch(':id/assign')
    @ApiBearerAuth()
    @UseGuards(AuthGuard, RolesGuard)
    @Roles('admin', 'manager')
    @HttpCode(HttpStatus.OK)
    @ApiOperation({ summary: 'Phân công ticket thủ công cho Agent' })
    async assignTicket(
        @Param('id') id: string,
        @Body() dto: AssignTicketDto,
        @Req() request: AuthenticatedRequest,
    ) {
        return {
            statusCode: HttpStatus.OK,
            message: 'Phân công Ticket thành công',
            data: await this.ticketsService.assignTicket(
                id,
                dto.agent_id,
                request?.user?.tenant_id,
            ),
        };
    }

    @Post(':id/assign-round-robin')
    @HttpCode(HttpStatus.OK)
    @ApiBearerAuth()
    @UseGuards(AuthGuard, RolesGuard)
    @Roles('admin', 'manager')
    @ApiOperation({ summary: 'Phân công ticket bằng Round-robin' })
    async assignTicketRoundRobin(
        @Param('id') id: string,
        @Body() body?: { force?: boolean },
        @Req() request?: AuthenticatedRequest,
    ) {
        const data = await this.ticketsService.assignTicketRoundRobin(
            id,
            body?.force === true,
            request?.user?.tenant_id,
        );
        return {
            statusCode: HttpStatus.OK,
            message: 'Phân công Ticket tự động theo Round-robin thành công',
            data,
        };
    }

    @Post(':id/collaborators')
    @HttpCode(HttpStatus.CREATED)
    @ApiBearerAuth()
    @UseGuards(AuthGuard, RolesGuard)
    @Roles('admin', 'manager')
    @ApiOperation({ summary: 'Thêm nhân viên đồng hỗ trợ vào Ticket (Admin/Manager)' })
    async addCollaborator(
        @Param('id') id: string,
        @Body(new ValidationPipe({ whitelist: true, transform: true })) dto: AssignTicketDto,
        @Req() request: AuthenticatedRequest,
    ) {
        const data = await this.ticketsService.addCollaborator(
            id,
            dto.agent_id,
            request.user.user_id,
            request.user.tenant_id,
        );
        return {
            statusCode: HttpStatus.CREATED,
            message: 'Đã thêm nhân viên đồng hỗ trợ vào yêu cầu',
            data,
        };
    }

    @Delete(':id/collaborators/:userId')
    @HttpCode(HttpStatus.OK)
    @ApiBearerAuth()
    @UseGuards(AuthGuard, RolesGuard)
    @Roles('admin', 'manager')
    @ApiOperation({ summary: 'Gỡ nhân viên đồng hỗ trợ khỏi Ticket (Admin/Manager)' })
    async removeCollaborator(
        @Param('id') id: string,
        @Param('userId') userId: string,
        @Req() request: AuthenticatedRequest,
    ) {
        const data = await this.ticketsService.removeCollaborator(
            id,
            userId,
            request.user.tenant_id,
        );
        return {
            statusCode: HttpStatus.OK,
            message: 'Đã gỡ nhân viên đồng hỗ trợ khỏi yêu cầu',
            data,
        };
    }

    @Get(':id')
    @ApiBearerAuth()
    @UseGuards(AuthGuard, RolesGuard)
    @Roles('admin', 'manager', 'agent')
    @ApiOperation({
        summary: 'Xem chi tiết 1 vé hỗ trợ và lịch sử trao đổi (Task 2.2 - Phú)',
        description:
            'Lấy toàn bộ thông tin chi tiết của vé bằng UUID hoặc mã vé (TK-xxxx), bao gồm thông tin khách hàng, nhân viên xử lý, kênh, toàn bộ tin nhắn trao đổi và lịch sử đổi trạng thái.',
    })
    @ApiParam({
        name: 'id',
        description: 'UUID của vé (ticket_id) hoặc Mã vé duy nhất (ticket_code, VD: TK-1082)',
        example: 'TK-1082',
    })
    @ApiResponse({
        status: HttpStatus.OK,
        description: 'Lấy chi tiết vé thành công.',
    })
    @ApiResponse({
        status: HttpStatus.NOT_FOUND,
        description: 'Không tìm thấy vé hỗ trợ tương ứng.',
    })
    async findById(@Param('id') id: string, @Req() request: AuthenticatedRequest) {
        const ticket = await this.ticketsService.findInboxTicket(
            id,
            request.user.tenant_id,
            { userId: request.user.user_id, role: request.user.role },
        );
        return {
            statusCode: HttpStatus.OK,
            message: 'Lấy chi tiết vé thành công',
            data: ticket,
        };
    }
}
