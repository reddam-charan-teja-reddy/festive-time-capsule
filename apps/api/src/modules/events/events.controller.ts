import { Controller, Get, Inject, Param, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { padSeq } from '../../common/errors.js';
import { AwsService } from '../aws/aws.service.js';
import { CapsuleService } from '../capsule/capsule.service.js';
import { type AuthedRequest, PasscodeOrSessionGuard } from '../security/guards.js';
import { SecurityService } from '../security/security.service.js';
import { StateMachineService } from '../state-machine/state-machine.service.js';

@Controller('api/capsules/:id/events')
export class EventsController {
  constructor(
    @Inject(AwsService) private readonly aws: AwsService,
    @Inject(SecurityService) private readonly security: SecurityService,
    @Inject(StateMachineService) private readonly stateMachine: StateMachineService,
    @Inject(CapsuleService) private readonly capsules: CapsuleService,
  ) {}

  @Get()
  @UseGuards(PasscodeOrSessionGuard)
  async streamEvents(
    @Param('id') capsuleId: string,
    @Query('sinceVersion') sinceQuery: string | undefined,
    @Req() req: AuthedRequest,
    @Res() res: Response,
  ): Promise<void> {
    const releaseStream = await this.security.acquireSseStream(req);

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    res.write('retry: 1000\n\n');

    const lastIdRaw =
      (typeof req.headers['last-event-id'] === 'string'
        ? req.headers['last-event-id']
        : undefined) ?? sinceQuery;

    let lastSeq =
      lastIdRaw !== undefined && /^\d+$/.test(lastIdRaw.trim())
        ? Number(lastIdRaw.trim())
        : null;

    let closed = false;
    let inFlight = false;
    let consecutiveFailures = 0;
    let pollTimer: NodeJS.Timeout | undefined;
    let keepaliveTimer: NodeJS.Timeout | undefined;
    let maxLifetimeTimer: NodeJS.Timeout | undefined;

    const cleanup = () => {
      if (closed) return;
      closed = true;
      releaseStream();
      if (pollTimer) clearInterval(pollTimer);
      if (keepaliveTimer) clearInterval(keepaliveTimer);
      if (maxLifetimeTimer) clearTimeout(maxLifetimeTimer);
      if (!res.writableEnded && !res.destroyed) {
        res.end();
      }
    };

    req.on('close', cleanup);
    res.on('close', cleanup);
    res.on('error', cleanup);

    const safeWrite = (chunk: string) => {
      if (closed || res.writableEnded || res.destroyed) return;
      res.write(chunk);
    };

    const writeEvent = (seq: number, event: string, data: unknown) => {
      if (closed) return;
      const json = typeof data === 'string' ? data : JSON.stringify(data);
      safeWrite(`id: ${seq}\nevent: ${event}\ndata: ${json}\n\n`);
    };

    const emitSnapshot = async () => {
      const meta = await this.stateMachine.getMeta(capsuleId);
      if (!meta) return;
      const view = await this.capsules.getPublicView(meta);
      writeEvent(view.capsule.stateVersion, 'SYNC_SNAPSHOT', view);
      lastSeq = view.capsule.stateVersion;
    };

    const syncOnce = async () => {
      if (closed || inFlight) return;
      inFlight = true;
      try {
        const rawMeta = await this.stateMachine.getMeta(capsuleId);
        if (!rawMeta) return;
        const meta = await this.stateMachine.lazyUnsealCheck(rawMeta);

        if (lastSeq === null) {
          await emitSnapshot();
          consecutiveFailures = 0;
          return;
        }

        if (meta.stateVersion <= lastSeq) {
          consecutiveFailures = 0;
          return;
        }

        const eventItems = await this.aws.queryAll<{ seq: number; type: string; payload: string }>({
          TableName: this.aws.tableName,
          KeyConditionExpression:
            'PK = :pk AND SK BETWEEN :minSk AND :maxSk',
          ExpressionAttributeValues: {
            ':pk': `CAP#${capsuleId}`,
            ':minSk': `EVT#${padSeq(lastSeq + 1)}`,
            ':maxSk': 'EVT#999999999999',
          },
        });

        const events = eventItems.sort(
          (a, b) => Number(a.seq) - Number(b.seq),
        );
        if (
          events.length === 0 ||
          Number(events[0]!.seq) !== lastSeq + 1
        ) {
          // EVT# expired via TTL or gap detected -> emit SYNC_SNAPSHOT
          await emitSnapshot();
          consecutiveFailures = 0;
          return;
        }

        for (const evt of events) {
          const seq = Number(evt.seq);
          writeEvent(seq, String(evt.type), String(evt.payload));
          lastSeq = seq;
        }
        consecutiveFailures = 0;
      } finally {
        inFlight = false;
      }
    };

    try {
      await syncOnce();
    } catch {
      cleanup();
      return;
    }

    pollTimer = setInterval(() => {
      syncOnce().catch(() => {
        consecutiveFailures += 1;
        if (consecutiveFailures >= 5) {
          cleanup();
        }
      });
    }, 1500);

    keepaliveTimer = setInterval(() => {
      safeWrite(': keepalive\n\n');
    }, 15_000);

    maxLifetimeTimer = setTimeout(cleanup, 840_000);
  }
}
