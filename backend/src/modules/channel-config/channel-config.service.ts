import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  ChannelConfig,
  type ShopChannelSettings,
} from '../../database/entities/index.js';

@Injectable()
export class ChannelConfigService {
  constructor(
    @InjectRepository(ChannelConfig)
    private readonly configRepo: Repository<ChannelConfig>,
  ) {}

  async findByTenantAndType(
    tenantId: string,
    channelType: string,
  ): Promise<ChannelConfig | null> {
    return this.configRepo.findOne({
      where: {
        tenant_id: tenantId,
        channel_type: channelType,
        is_active: true,
      },
    });
  }

  async findAllByTenant(tenantId: string): Promise<ChannelConfig[]> {
    return this.configRepo.find({
      where: { tenant_id: tenantId },
      order: { channel_type: 'ASC' },
    });
  }

  async upsertConfig(
    tenantId: string,
    channelType: string,
    settings: ShopChannelSettings,
    isActive = true,
  ): Promise<ChannelConfig> {
    const existing = await this.configRepo.findOne({
      where: { tenant_id: tenantId, channel_type: channelType },
    });

    if (existing) {
      existing.config_json = { ...existing.config_json, ...settings };
      existing.is_active = isActive;
      return this.configRepo.save(existing);
    }

    const created = this.configRepo.create({
      tenant_id: tenantId,
      channel_type: channelType,
      config_json: settings,
      is_active: isActive,
    });
    return this.configRepo.save(created);
  }

  async getTelegramBotToken(tenantId: string): Promise<string | null> {
    const cfg = await this.findByTenantAndType(tenantId, 'telegram');
    return cfg?.config_json?.telegram_bot_token?.trim() || null;
  }

  async getEmailSettings(tenantId: string): Promise<ShopChannelSettings | null> {
    const cfg = await this.findByTenantAndType(tenantId, 'email');
    return cfg?.config_json ?? null;
  }
}
