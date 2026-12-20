import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { type Observable, tap } from 'rxjs';
import { redactSecretsFromText } from '../modules/security/crypto.helpers.js';

export type LogSink = (message: string) => void;

@Injectable()
export class RedactingLoggerInterceptor implements NestInterceptor {
  constructor(private readonly logSink?: LogSink) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    const started = Date.now();

    const writeLog = (statusCode: number) => {
      const rawLine = `${req.method} ${req.originalUrl} ${statusCode} ${Date.now() - started}ms`;
      const safeLine = redactSecretsFromText(rawLine);
      if (this.logSink) {
        this.logSink(safeLine);
      } else if (process.env.NODE_ENV !== 'test') {
        console.log(safeLine);
      }
    };

    return next.handle().pipe(
      tap({
        next: () => writeLog(res.statusCode),
        error: (err: unknown) => {
          const status =
            typeof err === 'object' &&
            err !== null &&
            'getStatus' in err &&
            typeof (err as { getStatus: () => number }).getStatus === 'function'
              ? (err as { getStatus: () => number }).getStatus()
              : 500;
          writeLog(status);
        },
      }),
    );
  }
}
