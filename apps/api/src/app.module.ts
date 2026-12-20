import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type INestApplication,
  Module,
  ValidationPipe,
} from '@nestjs/common';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { ApiExceptionFilter } from './common/errors.js';
import {
  type LogSink,
  RedactingLoggerInterceptor,
} from './common/redacting-logger.interceptor.js';
import { AuthMemberModule } from './modules/auth-member/auth-member.module.js';
import { AwsModule } from './modules/aws/aws.module.js';
import { CapsuleModule } from './modules/capsule/capsule.module.js';
import { DevModule } from './modules/dev/dev.module.js';
import { EventsModule } from './modules/events/events.module.js';
import { ItemNoteModule } from './modules/item-note/item-note.module.js';
import { RevealModule } from './modules/reveal/reveal.module.js';
import { SampleModule } from './modules/sample/sample.module.js';
import { SecurityModule } from './modules/security/security.module.js';
import { StateMachineModule } from './modules/state-machine/state-machine.module.js';
import { UploadModule } from './modules/upload/upload.module.js';

const devModules = process.env.NODE_ENV !== 'production' ? [DevModule] : [];

@Module({
  imports: [
    AwsModule,
    SecurityModule,
    StateMachineModule,
    CapsuleModule,
    AuthMemberModule,
    UploadModule,
    ItemNoteModule,
    RevealModule,
    EventsModule,
    SampleModule,
    ...devModules,
  ],
})
export class AppModule {}

function resolveSpaPublicDir(): string | null {
  const candidates = [
    process.env.SPA_PUBLIC_DIR,
    join(process.cwd(), 'public'),
    resolve(dirname(fileURLToPath(import.meta.url)), '../public'),
  ].filter((dir): dir is string => Boolean(dir));

  for (const dir of candidates) {
    if (existsSync(join(dir, 'index.html'))) {
      return dir;
    }
  }
  return null;
}

export function configureApp(
  app: INestApplication,
  options?: { logSink?: LogSink },
): void {
  const serveSpa = process.env.SERVE_STATIC_SPA === 'true';
  const isProd = process.env.NODE_ENV === 'production';
  const enableStrictHeaders = isProd || serveSpa;
  const mediaBucket = process.env.MEDIA_BUCKET;
  const region = process.env.AWS_REGION ?? 'ap-southeast-2';
  const s3Origin = mediaBucket
    ? `https://${mediaBucket}.s3.${region}.amazonaws.com`
    : undefined;

  app.use(
    helmet({
      hsts: enableStrictHeaders
        ? { maxAge: 365 * 24 * 60 * 60, includeSubDomains: true, preload: true }
        : false,
      frameguard: { action: 'deny' },
      referrerPolicy: { policy: 'no-referrer' },
      contentSecurityPolicy: enableStrictHeaders
        ? {
            directives: {
              defaultSrc: ["'self'"],
              scriptSrc: ["'self'"],
              styleSrc: ["'self'", "'unsafe-inline'"],
              workerSrc: ["'self'", 'blob:'],
              imgSrc: ["'self'", 'data:', 'blob:', ...(s3Origin ? [s3Origin] : [])],
              mediaSrc: ["'self'", 'blob:', ...(s3Origin ? [s3Origin] : [])],
              connectSrc: ["'self'", ...(s3Origin ? [s3Origin] : [])],
              objectSrc: ["'none'"],
              frameAncestors: ["'none'"],
              baseUri: ["'self'"],
            },
          }
        : false,
    }),
  );
  app.use(cookieParser());
  app.use(
    compression({
      filter: (req, res) => {
        const contentType = res.getHeader('Content-Type');
        if (typeof contentType === 'string' && contentType.includes('text/event-stream')) {
          return false;
        }
        if (req.path.endsWith('/events')) {
          return false;
        }
        return compression.filter(req, res);
      },
    }),
  );

  if (serveSpa) {
    const publicDir = resolveSpaPublicDir();
    if (publicDir) {
      const assetsDir = join(publicDir, 'assets');
      if (existsSync(assetsDir)) {
        app.use(
          '/assets',
          express.static(assetsDir, {
            maxAge: '365d',
            immutable: true,
          }),
        );
      }
      app.use(
        express.static(publicDir, {
          index: false,
          maxAge: '1h',
        }),
      );
      const indexHtmlPath = join(publicDir, 'index.html');
      app.use((req: Request, res: Response, next: NextFunction) => {
        if (
          (req.method !== 'GET' && req.method !== 'HEAD') ||
          req.path === '/api' ||
          req.path.startsWith('/api/') ||
          req.path.startsWith('/assets/')
        ) {
          return next();
        }
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(indexHtmlPath);
      });
    }
  }
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(new ApiExceptionFilter());
  app.useGlobalInterceptors(new RedactingLoggerInterceptor(options?.logSink));
}
