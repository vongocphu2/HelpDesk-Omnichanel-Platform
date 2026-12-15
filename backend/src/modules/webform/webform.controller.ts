import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { TenantAccess } from '../auth/tenant-access.decorator.js';
import { TenantGuard, type TenantRequest } from '../auth/tenant.guard.js';
import { CreateTicketDto } from '../tickets/dto/create-ticket.dto.js';
import { WebformService } from './webform.service.js';

@ApiTags('Web Form')
@Controller('webform')
export class WebformController {
  constructor(
    private readonly webformService: WebformService,
  ) {}

  @Post('submit')
  @HttpCode(HttpStatus.CREATED)
  @TenantAccess('site-key')
  @UseGuards(ThrottlerGuard, TenantGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @ApiHeader({ name: 'X-Site-Key', required: true })
  @ApiOperation({
    summary: 'Tiếp nhận yêu cầu hỗ trợ từ Web Form',
  })
  async submit(
    @Body(new ValidationPipe({
      whitelist: true,
      transform: true,
    }))
    dto: CreateTicketDto,
    @Req() req: TenantRequest,
  ) {
    return this.webformService.submit(dto, req.tenantId);
  }
}
