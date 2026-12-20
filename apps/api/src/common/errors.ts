import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import type { ApiErrorResponse, ErrorCode } from '@festive/shared';
import type { Response } from 'express';
import { redactSecretsFromText } from '../modules/security/crypto.helpers.js';

export class AppError extends HttpException {
  constructor(
    public readonly code: ErrorCode,
    statusCode: number,
    message: string,
    public readonly details?: ApiErrorResponse['details'],
  ) {
    super(
      details ? { code, message, details } : { code, message },
      statusCode,
    );
  }
}

export function padSeq(seq: number): string {
  return String(seq).padStart(12, '0');
}

function mapStatusToErrorCode(status: number): ErrorCode {
  switch (status) {
    case HttpStatus.UNAUTHORIZED:
      return 'UNAUTHORIZED';
    case HttpStatus.FORBIDDEN:
      return 'FORBIDDEN';
    case HttpStatus.NOT_FOUND:
      return 'CAPSULE_NOT_FOUND';
    case HttpStatus.CONFLICT:
      return 'DUPLICATE_CONFLICT';
    case HttpStatus.PAYLOAD_TOO_LARGE:
      return 'PAYLOAD_TOO_LARGE';
    case HttpStatus.TOO_MANY_REQUESTS:
      return 'RATE_LIMITED';
    default:
      return 'VALIDATION_ERROR';
  }
}

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();

    if (exception instanceof AppError) {
      const body: ApiErrorResponse = exception.details
        ? {
            code: exception.code,
            message: exception.message,
            details: exception.details,
          }
        : { code: exception.code, message: exception.message };
      res.status(exception.getStatus()).json(body);
      return;
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const resp = exception.getResponse();
      if (
        typeof resp === 'object' &&
        resp !== null &&
        'code' in resp &&
        typeof (resp as { code: unknown }).code === 'string'
      ) {
        res.status(status).json(resp);
        return;
      }
      const message =
        typeof resp === 'string'
          ? resp
          : typeof resp === 'object' && resp !== null && 'message' in resp
            ? Array.isArray((resp as { message: unknown }).message)
              ? ((resp as { message: string[] }).message).join('; ')
              : String((resp as { message: unknown }).message)
            : exception.message;

      const body: ApiErrorResponse = {
        code: mapStatusToErrorCode(status),
        message,
      };
      res.status(status).json(body);
      return;
    }

    if (
      typeof exception === 'object' &&
      exception !== null &&
      'name' in exception &&
      (exception as { name?: string }).name === 'EntityTooSmall'
    ) {
      const body: ApiErrorResponse = {
        code: 'VALIDATION_ERROR',
        message: 'Uploaded part is smaller than S3 5 MB minimum part size',
      };
      res.status(HttpStatus.BAD_REQUEST).json(body);
      return;
    }

    const safeErr = exception instanceof Error ? `${exception.name}: ${exception.message}` : String(exception);
    console.error('[api] Unhandled exception:', redactSecretsFromText(safeErr));

    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      code: 'VALIDATION_ERROR',
      message: 'Internal server error',
    });
  }
}
