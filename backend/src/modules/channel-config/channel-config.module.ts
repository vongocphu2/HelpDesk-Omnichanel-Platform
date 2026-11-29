import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ChannelConfig } from '../../database/entities/index.js';
import { ChannelConfigService } from './channel-config.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([ChannelConfig])],
  providers: [ChannelConfigService],
  exports: [ChannelConfigService],
})
export class ChannelConfigModule {}
