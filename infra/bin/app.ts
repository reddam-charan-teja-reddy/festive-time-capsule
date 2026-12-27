import * as cdk from 'aws-cdk-lib';
import { CapsuleStack } from '../lib/capsule-stack.js';
import {
  CleanupStack,
  DEFAULT_TEARDOWN_EXPRESSION,
} from '../lib/cleanup-stack.js';

const enforceProdSecrets = process.env.ENFORCE_PROD_SECRETS === 'true';
const sesFromEmail = process.env.SES_FROM_EMAIL ?? 'noreply@example.com';

if (enforceProdSecrets) {
  if (!sesFromEmail || sesFromEmail === 'noreply@example.com') {
    throw new Error(
      'ENFORCE_PROD_SECRETS=true requires a verified SES_FROM_EMAIL',
    );
  }
}

const app = new cdk.App();

new CapsuleStack(app, 'FestiveCapsuleStack', {
  env: {
    account: '385723259321',
    region: 'ap-southeast-2',
  },
  sesFromEmail,
  productionRetain: process.env.PRODUCTION_RETAIN === 'true',
  enableCloudFront: process.env.ENABLE_CLOUDFRONT === 'true',
});

new CleanupStack(app, 'FestiveCapsuleCleanupStack', {
  env: {
    account: '385723259321',
    region: 'ap-southeast-2',
  },
  sesFromEmail,
  notifyEmail: process.env.NOTIFY_EMAIL ?? sesFromEmail,
  targetStackName: 'FestiveCapsuleStack',
  scheduleExpression: process.env.TEARDOWN_AT ?? DEFAULT_TEARDOWN_EXPRESSION,
});
