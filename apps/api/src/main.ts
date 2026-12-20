import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule, configureApp } from './app.module.js';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  configureApp(app);

  const endpoint = process.env.AWS_LAMBDA_HTTP_ENDPOINT ?? '0.0.0.0:3000';
  const lastColon = endpoint.lastIndexOf(':');
  const rawHost = lastColon > 0 ? endpoint.slice(0, lastColon) : '0.0.0.0';
  const host =
    rawHost.startsWith('[') && rawHost.endsWith(']')
      ? rawHost.slice(1, -1)
      : rawHost;
  const port = lastColon > 0 ? Number(endpoint.slice(lastColon + 1)) || 3000 : 3000;

  await app.listen(port, host);
  console.log(`[api] Listening on ${host}:${port}`);
}

bootstrap().catch((err) => {
  console.error('Fatal API startup error:', err);
  process.exit(1);
});
