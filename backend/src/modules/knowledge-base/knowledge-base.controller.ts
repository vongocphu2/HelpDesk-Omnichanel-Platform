import {
  Body,
  Controller,
  Delete,
  Get,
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
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { AuthGuard, type AuthenticatedRequest } from '../auth/auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import {
  CreateKnowledgeBaseDto,
  ImportKnowledgeUrlDto,
  UpdateKnowledgeBaseDto,
  UpdateRagSettingsDto,
  UploadKnowledgeFileDto,
} from './dto/knowledge-base.dto.js';
import { KnowledgeBaseService } from './knowledge-base.service.js';

const STRICT_PIPE = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});

@ApiTags('Knowledge Base')
@ApiBearerAuth()
@Controller('knowledge-base')
@UseGuards(AuthGuard, RolesGuard)
export class KnowledgeBaseController {
  constructor(private readonly kbService: KnowledgeBaseService) {}

  @Get()
  @Roles('admin', 'manager')
  @ApiOperation({ summary: 'Danh sách bài tri thức AI của doanh nghiệp hiện tại' })
  async list(@Req() req: AuthenticatedRequest) {
    const articles = await this.kbService.list(req.user.tenant_id);
    return {
      statusCode: HttpStatus.OK,
      data: articles,
    };
  }

  @Post()
  @Roles('admin')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Thêm bài tri thức AI mới cho doanh nghiệp hiện tại' })
  @ApiResponse({ status: HttpStatus.CREATED, description: 'Tạo bài tri thức thành công.' })
  async create(
    @Req() req: AuthenticatedRequest,
    @Body(STRICT_PIPE) dto: CreateKnowledgeBaseDto,
  ) {
    const article = await this.kbService.create(req.user.tenant_id, dto);
    return {
      statusCode: HttpStatus.CREATED,
      message: 'Đã thêm bài tri thức mới.',
      data: article,
    };
  }

  @Patch(':id')
  @Roles('admin')
  @ApiOperation({ summary: 'Chỉnh sửa hoặc duyệt bài tri thức AI' })
  async update(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(STRICT_PIPE) dto: UpdateKnowledgeBaseDto,
  ) {
    const article = await this.kbService.update(req.user.tenant_id, id, dto);
    return {
      statusCode: HttpStatus.OK,
      message: 'Đã cập nhật bài tri thức.',
      data: article,
    };
  }

  @Delete(':id')
  @Roles('admin')
  @ApiOperation({ summary: 'Xóa bài tri thức AI của doanh nghiệp hiện tại' })
  async remove(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const result = await this.kbService.remove(req.user.tenant_id, id);
    return {
      statusCode: HttpStatus.OK,
      message: 'Đã xóa bài tri thức.',
      data: result,
    };
  }

  @Get('rag-settings')
  @Roles('admin', 'manager')
  @ApiOperation({ summary: 'Xem cấu hình ngưỡng Cosine Similarity và trạng thái chỉ mục vector của doanh nghiệp' })
  async getRagSettings(@Req() req: AuthenticatedRequest) {
    const data = await this.kbService.getRagSettings(req.user.tenant_id);
    return { statusCode: HttpStatus.OK, data };
  }

  @Patch('rag-settings')
  @Roles('admin')
  @ApiOperation({ summary: 'Cập nhật ngưỡng Cosine Similarity RAG cho doanh nghiệp hiện tại' })
  async updateRagSettings(
    @Req() req: AuthenticatedRequest,
    @Body(STRICT_PIPE) dto: UpdateRagSettingsDto,
  ) {
    const data = await this.kbService.updateRagSettings(
      req.user.tenant_id,
      dto.rag_similarity_threshold,
    );
    return {
      statusCode: HttpStatus.OK,
      message: `Đã cập nhật ngưỡng Cosine Similarity thành ${data.rag_similarity_threshold}.`,
      data,
    };
  }

  @Post('reindex')
  @Roles('admin')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Vector hóa lại toàn bộ bài tri thức đã duyệt của doanh nghiệp' })
  async reindex(
    @Req() req: AuthenticatedRequest,
    @Body() body?: { sync?: boolean },
  ) {
    const data = await this.kbService.reindexTenant(
      req.user.tenant_id,
      body?.sync === true,
    );
    return {
      statusCode: body?.sync ? HttpStatus.OK : HttpStatus.ACCEPTED,
      message: body?.sync
        ? `Đã vector hóa xong ${data.completed} bài (${data.total_chunks} chunks).`
        : `Đã đưa ${data.queued} bài tri thức vào hàng đợi vector hóa bất đồng bộ (BullMQ).`,
      data,
    };
  }

  @Post('upload')
  @Roles('admin')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 15, ttl: 60000 } })
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Tải lên tài liệu chính sách (.txt, .md, .pdf tối đa 5MB)' })
  async uploadDocument(
    @Req() req: AuthenticatedRequest,
    @Body(STRICT_PIPE) dto: UploadKnowledgeFileDto,
  ) {
    const article = await this.kbService.uploadDocument(req.user.tenant_id, dto);
    return {
      statusCode: HttpStatus.CREATED,
      message: dto.auto_publish
        ? 'Đã tải lên, xuất bản và đưa tài liệu vào hàng đợi vector hóa.'
        : 'Đã tải lên tài liệu ở trạng thái Nháp. Vui lòng kiểm tra và bấm Duyệt để vector hóa.',
      data: article,
    };
  }

  @Post('import-url')
  @Roles('admin')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Quét nội dung từ URL website doanh nghiệp thành bài nháp chờ duyệt' })
  async importUrl(
    @Req() req: AuthenticatedRequest,
    @Body(STRICT_PIPE) dto: ImportKnowledgeUrlDto,
  ) {
    const result = await this.kbService.importFromUrl(req.user.tenant_id, dto.url);
    return {
      statusCode: HttpStatus.CREATED,
      message: `Đã quét ${result.imported_count} mục nháp từ ${result.source_url}. Vui lòng kiểm tra và bấm Duyệt.`,
      data: result,
    };
  }
}
