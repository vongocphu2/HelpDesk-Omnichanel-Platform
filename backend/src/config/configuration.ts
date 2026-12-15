export default () => {
    const nodeEnv = process.env.NODE_ENV || 'development';
    const isProduction = nodeEnv === 'production';
    const provider = process.env.LLM_PROVIDER || 'openai';

    const dbPassword = process.env.DB_PASSWORD?.trim();
    if (
        isProduction &&
        (!dbPassword || dbPassword === 'postgres' || dbPassword === 'helpdesk_app_pass')
    ) {
        throw new Error(
            'Production bắt buộc cấu hình DB_PASSWORD mạnh (không được dùng "postgres" hoặc "helpdesk_app_pass").',
        );
    }

    const jwtSecret = process.env.JWT_SECRET?.trim();
    if (isProduction && (!jwtSecret || !/^[0-9a-f]{64}$/i.test(jwtSecret))) {
        throw new Error(
            'Production bắt buộc cấu hình JWT_SECRET là chuỗi hex 64 ký tự (openssl rand -hex 32).',
        );
    }

    const corsAllowedOrigins = (process.env.CORS_ALLOWED_ORIGINS || '')
        .split(',')
        .map((origin) => origin.trim().replace(/\/+$/, ''))
        .filter(Boolean);

    const enableSwagger =
        process.env.ENABLE_SWAGGER !== undefined
            ? process.env.ENABLE_SWAGGER === 'true'
            : !isProduction;

    return ({
        port: parseInt(process.env.PORT || '3000', 10),
        nodeEnv,
        apiPrefix: process.env.API_PREFIX || '/api/v1',
        frontendUrl: (process.env.FRONTEND_URL || 'http://localhost:5173').trim().replace(/\/+$/, ''),
        corsAllowedOrigins,
        enableSwagger,
        trustProxy: process.env.TRUST_PROXY !== 'false',

        database: {
            host: process.env.DB_HOST || 'localhost',
            port: parseInt(process.env.DB_PORT || '5432', 10),
            username: process.env.DB_USERNAME || 'postgres',
            password: dbPassword || 'postgres',
            database: process.env.DB_DATABASE || 'helpdesk_db',
            ssl: process.env.DB_SSL === 'true',
            sslRejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED === 'true',
            synchronize: process.env.DB_SYNCHRONIZE === 'true',
            logging: process.env.DB_LOGGING === 'true' || false,
        },

        redis: {
            host: process.env.REDIS_HOST || 'localhost',
            port: parseInt(process.env.REDIS_PORT || '6379', 10),
            password: process.env.REDIS_PASSWORD || undefined,
            tls: process.env.REDIS_TLS === 'true',
        },

        jwt: {
            secret: jwtSecret,
            expiresIn: process.env.JWT_EXPIRES_IN || '1h',
        },

        ai: {
            enabled: process.env.AI_TRIAGE_ENABLED === 'true',
            provider,
            apiKey: (provider === 'gemini'
                ? process.env.GEMINI_API_KEY
                : provider === 'openai' ? process.env.OPENAI_API_KEY : '')?.trim() || '',
            model: process.env.LLM_MODEL || (provider === 'gemini' ? 'gemini-3.5-flash-lite' : 'gpt-4.1-mini'),
            fallbackModels: (process.env.LLM_FALLBACK_MODELS || (provider === 'gemini' ? 'gemini-3.1-flash-lite,gemini-flash-lite-latest' : ''))
                .split(',')
                .map((m) => m.trim())
                .filter(Boolean),
            timeoutMs: 60000,
            urgencyThreshold: 0.8,
        },
    });
};
