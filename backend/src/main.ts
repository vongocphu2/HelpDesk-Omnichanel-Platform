import dns from 'node:dns';
import net from 'node:net';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import pg from 'pg';
import { AppModule } from './app.module.js';
import type { NestExpressApplication } from '@nestjs/platform-express';

// Ưu tiên IPv4 & tắt Happy Eyeballs 250ms mặc định của Node 22 để tránh lỗi
// NET_ETIMEDOUT khi Docker/VPS không có IPv6 route ra api.telegram.org (RTT > 250ms).
dns.setDefaultResultOrder('ipv4first');
net.setDefaultAutoSelectFamily(false);

// Thiết lập TypeParser cho PostgreSQL TIMESTAMP WITHOUT TIME ZONE (OID 1114)
// PostgreSQL lưu timestamp dạng UTC từ CURRENT_TIMESTAMP. Parser này đảm bảo Node.js
// parse đúng dạng UTC Date thay vì ngầm định sang múi giờ local (UTC+7), khắc phục
// triệt để lỗi thời gian tạo vé bị lệch 7 tiếng.
pg.types.setTypeParser(1114, (stringValue: string) => {
  const isoStr = stringValue.includes('T') ? stringValue : stringValue.replace(' ', 'T');
  return new Date(isoStr.endsWith('Z') ? isoStr : `${isoStr}Z`);
});

async function bootstrap() {
  const logger = new Logger('Bootstrap');
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // A 5 MiB attachment expands to about 7 MiB when encoded as Base64 JSON.
  app.useBodyParser('json', { limit: '8mb' });

  const configService = app.get(ConfigService);
  const port = configService.get<number>('port', 3000);
  const nodeEnv = configService.get<string>('nodeEnv', 'development');
  const isProduction = nodeEnv === 'production';
  const apiPrefix = configService.get<string>('apiPrefix', '/api/v1');
  const cleanPrefix = apiPrefix.replace(/^\/+/, '');
  const frontendUrl = configService.get<string>('frontendUrl', 'http://localhost:5173');
  const extraCorsOrigins = configService.get<string[]>('corsAllowedOrigins', []);
  const enableSwagger = configService.get<boolean>('enableSwagger', !isProduction);
  const trustProxy = configService.get<boolean>('trustProxy', true);

  if (trustProxy) {
    app.set('trust proxy', 1);
  }

  // 1. CORS phân luồng theo kiến trúc B2B Multi-tenant:
  //    - Route Public Widget & Webform: cho phép origin động (credentials: false) vì TenantGuard
  //      kiểm tra X-Site-Key + allowed_domains động theo từng doanh nghiệp trong DB.
  //    - Route Staff/Admin: chỉ cho phép FRONTEND_URL + CORS_ALLOWED_ORIGINS (và localhost khi dev).
  const allowedStaffOrigins = new Set(
    [frontendUrl, ...extraCorsOrigins]
      .map((item) => item.trim().replace(/\/+$/, ''))
      .filter(Boolean),
  );
  const publicEmbedPrefixes = [
    `/${cleanPrefix}/integrations/widget`,
    `/${cleanPrefix}/webform`,
  ];
  const isLocalDevOrigin = (origin: string) =>
    !isProduction && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);

  app.enableCors((req, callback) => {
    const reqPath = String((req as { path?: string; url?: string }).path || (req as { url?: string }).url || '');
    const originHeader = String(req.headers.origin || '').trim().replace(/\/+$/, '');
    const isPublicEmbed = publicEmbedPrefixes.some((prefix) =>
      reqPath.startsWith(prefix),
    );

    if (isPublicEmbed) {
      callback(null, {
        origin: true,
        methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
        credentials: false,
      });
      return;
    }

    const allowed =
      !originHeader ||
      allowedStaffOrigins.has(originHeader) ||
      isLocalDevOrigin(originHeader);

    callback(null, {
      origin: allowed,
      methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
      credentials: allowed,
    });
  });

  // 2. Thiết lập tiền tố toàn cục /api/v1
  app.setGlobalPrefix(cleanPrefix);

  // 3. Tự động kiểm tra dữ liệu đầu vào
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: false,
    }),
  );

  // 4. Thiết lập Swagger OpenAPI (/api/docs) — tắt ở production trừ khi ENABLE_SWAGGER=true
  if (enableSwagger) {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('HelpDesk+ Omnichannel AI API')
      .setDescription('Hệ thống điều phối hỗ trợ khách hàng đa kênh tích hợp AI.')
      .setVersion('1.0.0')
      .addBearerAuth()
      .build();

    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('api/docs', app, document, {
      customSiteTitle: 'HelpDesk+ API Documentation',
    });
  }

  await app.listen(port);

  logger.log(`🚀 Server chạy tại:      http://localhost:${port}/${cleanPrefix}`);
  if (enableSwagger) {
    logger.log(`📑 Swagger UI tại:       http://localhost:${port}/api/docs`);
  }
  logger.log(`🩺 Health check tại:     http://localhost:${port}/${cleanPrefix}/health`);
}

void bootstrap();
