import { Controller, Get, Param, UseGuards, Post, HttpCode, Req } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TriageProviderService } from './triage-provider.service.js';
import { SENTIMENT_LABELS } from './triage-result.js';
import { ApiBearerAuth } from '@nestjs/swagger';
import { AuthGuard, type AuthenticatedRequest } from '../auth/auth.guard.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { SmartReplyService } from './smart-reply.service.js';
import { DecisionGateService } from './decision-gate.service.js';
@Controller('ai')
export class AiController {
  constructor(
    private readonly provider: TriageProviderService,
    private readonly config: ConfigService,
    private readonly smartReply: SmartReplyService,
    private readonly decisionGate: DecisionGateService,
  ) { }

  @Get('triage/status')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles('admin')
  @ApiBearerAuth()
  status() {
    // Deliberately expose no API key, credentials or customer content.
    return {
      enabled: this.config.get<boolean>('ai.enabled') === true,
      ready: this.provider.isReady(),
      provider: this.config.get<string>('ai.provider'),
      model: this.provider.model,
      timeout_ms: this.provider.timeoutMs,
      provider_retry_at: this.provider.retryAt,
      provider_blocked_code: this.provider.blockedCode,
      sentiment_labels: SENTIMENT_LABELS,
      urgency_threshold: this.config.get<number>('ai.urgencyThreshold') ?? 0.8,
    };
  }

  @Get('smart-reply/:ticketId')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles('agent', 'admin', 'manager')
  @ApiBearerAuth()
  async generateSmartReply(
    @Param('ticketId') ticketId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return request.user.tenant_id
      ? this.smartReply.generateDraft(ticketId, request.user.tenant_id)
      : this.smartReply.generateDraft(ticketId);
  }

  @Post('auto-pilot/:ticketId')
  @HttpCode(200)
  @UseGuards(AuthGuard, RolesGuard)
  @Roles('admin', 'manager')
  @ApiBearerAuth()
  async runAutoPilot(
    @Param('ticketId') ticketId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    const result = await this.decisionGate.process(request.user.tenant_id, ticketId);
    return {
      statusCode: 200,
      message: 'AI Copilot đã phân tích và tạo nháp để Agent duyệt',
      data: result,
    };
  }

}
