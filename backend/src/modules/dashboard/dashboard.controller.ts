import {
  Controller,
  Get,
  Query,
  Req,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthGuard, type AuthenticatedRequest } from '../auth/auth.guard.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { DashboardService } from './dashboard.service.js';
import { DashboardSummaryQueryDto } from './dto/dashboard-summary-query.dto.js';

@ApiTags('Dashboard (Thống kê theo Shop)')
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboardService: DashboardService) {}

  @Get('summary')
  @ApiBearerAuth()
  @UseGuards(AuthGuard, RolesGuard)
  @Roles('admin', 'manager', 'agent')
  @ApiOperation({
    summary: 'Thống kê ticket, kênh, cảm xúc AI và tỷ lệ SLA theo từng Shop (Task 6.5)',
  })
  async getSummary(
    @Query(new ValidationPipe({ whitelist: true, transform: true }))
    query: DashboardSummaryQueryDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return request.user.role?.toLowerCase() === 'agent'
      ? this.dashboardService.getSummary(request.user.tenant_id, query, {
          userId: request.user.user_id,
          role: request.user.role,
        })
      : this.dashboardService.getSummary(request.user.tenant_id, query);
  }
}
