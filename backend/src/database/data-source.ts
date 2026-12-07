import 'reflect-metadata';
import { ConfigModule } from '@nestjs/config';
import { DataSource } from 'typeorm';
import pg from 'pg';

// Chuẩn hóa parse timestamp UTC cho pg driver
pg.types.setTypeParser(1114, (stringValue: string) => {
    const isoStr = stringValue.includes('T') ? stringValue : stringValue.replace(' ', 'T');
    return new Date(isoStr.endsWith('Z') ? isoStr : `${isoStr}Z`);
});

import { AddTelegramIdentity1793462400000 } from './migrations/1793462400000-AddTelegramIdentity.js';
import { AddRoundRobinState1794700800000 } from './migrations/1794700800000-AddRoundRobinState.js';
import { AddAutoPilot1795737600000 } from './migrations/1795737600000-AddAutoPilot.js';
import { AddTicketTriage1793836800000 } from './migrations/1793836800000-AddTicketTriage.js';
import { AddMultiTenantRls1796000000000 } from './migrations/1796000000000-AddMultiTenantRls.js';
import { AddShopOrders1796100000000 } from './migrations/1796100000000-AddShopOrders.js';
import { MultiTenantTelegramConstraints1796200000000 } from './migrations/1796200000000-MultiTenantTelegramConstraints.js';
import { AddPlatformAdminRole1796300000000 } from './migrations/1796300000000-AddPlatformAdminRole.js';
import { CreateInitialSchema1793000000000 } from './migrations/1793000000000-CreateInitialSchema.js';

await ConfigModule.forRoot({
    envFilePath: ['.env', '../.env'],
});

const port = Number(process.env.DB_PORT ?? '5432');

if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error('DB_PORT không hợp lệ');
}

const password = process.env.DB_PASSWORD;

if (!password) {
    throw new Error('Thiếu DB_PASSWORD để chạy migration');
}

export default new DataSource({
    type: 'postgres',
    host: process.env.DB_HOST ?? 'localhost',
    port,
    username: process.env.DB_USERNAME ?? 'postgres',
    password,
    database: process.env.DB_DATABASE ?? 'helpdesk_db',

    synchronize: false,
    migrationsRun: false,
    migrationsTableName: 'typeorm_migrations',
    migrationsTransactionMode: 'all',

    migrations: [
      CreateInitialSchema1793000000000,
      AddTelegramIdentity1793462400000,
      AddTicketTriage1793836800000,
      AddRoundRobinState1794700800000,
      AddAutoPilot1795737600000,
      AddMultiTenantRls1796000000000,
      AddShopOrders1796100000000,
      MultiTenantTelegramConstraints1796200000000,
      AddPlatformAdminRole1796300000000,
    ],
});
