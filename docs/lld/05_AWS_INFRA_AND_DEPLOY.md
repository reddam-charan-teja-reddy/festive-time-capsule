# 05 — AWS Infrastructure & Deploy Blueprint (`ap-southeast-2`, Free Plan)

**Deployment Rules (`AGENTS.md`):** Single CDK stack in `ap-southeast-2` (`account: '385723259321'`, `region: 'ap-southeast-2'`). **Zero** `us-east-1` stacks, zero `crossRegionReferences`, zero `Lambda@Edge`, zero Glacier lifecycle rules, zero Paid-plan services.

---

## 1. CDK Stack Topology (`infra/lib/capsule-stack.ts`)

1. **KMS CMK (`CapsuleKey`):**
   - Single-region key in `ap-southeast-2`, `enableKeyRotation: true`.
   - Policy grants project `385723259321` root + explicit `kms:GenerateDataKey*`, `kms:Decrypt`, `kms:DescribeKey` to `WebFunctionRole` and `WorkerRole` (needed for S3 `CompleteMultipartUpload` with Bucket Key and `encryptedSaveToken`).
2. **DynamoDB (`FestiveCapsulesTable`):**
   - `PK` (STRING), `SK` (STRING), `BillingMode.PAY_PER_REQUEST`, `timeToLiveAttribute: 'ttl'`, `encryption: TableEncryption.AWS_OWNED` (avoids unnecessary KMS Free-Tier API quota burn on high-frequency `EVT#` & `presence` queries while keeping CMK `CapsuleKey` on `MediaBucket` and `encryptedSaveToken`), `removalPolicy: RemovalPolicy.DESTROY` (hackathon/dev; switch to `RETAIN` for prod).
3. **S3 Buckets (All `BlockPublicAccess.BLOCK_ALL`, `enforceSSL: true`):**
   - **`MediaBucket`:** **Versioning OFF** (so 24h `staging/` lifecycle deletes permanently without delete markers), `encryption: BucketEncryption.KMS`, `encryptionKey: capsuleKey`, `bucketKeyEnabled: true`, `removalPolicy: RemovalPolicy.DESTROY`, `autoDeleteObjects: true`.
     - **CORS (Applied Post-Endpoint/Distribution to Avoid Circular Dependency):** Create `MediaBucket` without referencing `webEndpoint`/`dist`; after `appOriginDependency` (`webEndpoint` or optional `dist`) is created, attach a `cr.AwsCustomResource` (`PutBucketCors`, `node.addDependency(appOriginDependency)`) setting `allowedMethods: [GET, PUT, HEAD]`, `allowedOrigins: [appOriginUrl, ...devOrigins]`, `allowedHeaders: ['*']`, **`exposedHeaders: ['ETag', 'x-amz-request-id', 'x-amz-id-2']`**.
     - **Lifecycle:** (a) `prefix: 'staging/'`, `expiration: Duration.days(1)`; (b) `abortIncompleteMultipartUploadAfter: Duration.days(1)`. (No Glacier!)
   - **`CodeBucket`:** **Versioning ON** (required by `WebFunctionRevision`), `removalPolicy: RemovalPolicy.DESTROY`, `autoDeleteObjects: true` (versioned buckets fail CFN delete without `autoDeleteObjects`). Bucket policy grants `lambda.amazonaws.com` `s3:GetObject` + `s3:GetObjectVersion` conditioned on `aws:SourceAccount: '385723259321'` and `ArnLike: { 'aws:SourceArn': 'arn:aws:lambda:ap-southeast-2:385723259321:web-function/*' }`, plus Deny insecure transport. Deploy `api-bundle.zip` (which includes built SPA `public/` in default CloudFront-free mode) via `s3deploy.BucketDeployment` (`extract: false, prune: false, memoryLimit: 1024, ephemeralStorageSize: Size.mebibytes(1024)`).
   - **`FrontendBucket` *(only when `ENABLE_CLOUDFRONT=true`)*:** Private S3 bucket (`removalPolicy: RemovalPolicy.DESTROY`, `autoDeleteObjects: true`) for React `dist/`, accessed strictly via CloudFront S3 OAC.
4. **SSM Parameters / Secrets:**
   - `/festive-capsule/session-secret` and `/festive-capsule/ip-pepper` are provisioned out-of-band as SSM `SecureString` parameters (never stored plaintext in CloudFormation templates/state), while `/festive-capsule/app-origin` (`https://<endpointDomain>` or `https://<distDomain>`) is populated after endpoint/distribution creation via `cr.AwsCustomResource` (`node.addDependency(appOriginDependency)`).
5. **Worker Lambda (`WorkerFn`) & EventBridge Scheduler:**
   - `NodejsFunction` (`runtime: Runtime.NODEJS_24_X`, `architecture: Architecture.ARM_64`, `timeout: Duration.minutes(5)`, `memorySize: 256`, SQS DLQ `WorkerDlq`, 30-day LogGroup retention, `environment: { TABLE_NAME, KMS_KEY_ARN, SCHEDULE_GROUP_NAME, SCHEDULER_ROLE_ARN, WORKER_FN_ARN, SES_FROM_EMAIL, APP_BASE_URL: appOriginUrl }`).
   - `CfnScheduleGroup` (`festive-capsules-schedules`).
   - `SchedulerRole` (trust `scheduler.amazonaws.com` conditioned on `aws:SourceAccount` + `aws:SourceArn: scheduleGroup.attrArn`; policy `lambda:InvokeFunction` on `WorkerFn.functionArn`).
6. **Lambda Web Function (`WebFunction` + `Revision` + `Endpoint`):**
   - Use bare function name constant `const WEB_FN_NAME = 'festive-capsule-api';` (**NEVER** pass `Ref`/`FunctionArn` as `FunctionName`!).
   - `WebFunction` (`AWS::Lambda::WebFunction`), `WebFunctionRevision` (`AWS::Lambda::WebFunctionRevision`, `node.addDependency(webFunction, codeDeployment)`), `WebFunctionEndpoint` (`AWS::Lambda::WebFunctionEndpoint`, `node.addDependency(webFunction, revision)`):
     - `BuildConfig.CodeConfig.S3Object`: `{ Bucket: codeBucket.bucketName, Key: Fn.select(0, codeDeployment.objectKeys), VersionId: Fn.select(0, codeDeployment.objectVersionIds) }`.
     - `BuildConfig.RuntimeConfig`: `{ Runtime: 'nodejs24.x' }`.
     - `ServiceConfig`: `{ ExecutionRoleArn: webRole.roleArn, TimeoutSeconds: 900, MaxConcurrencyPerEnvironment: 64, EnvironmentVariables: { TABLE_NAME, MEDIA_BUCKET, KMS_KEY_ARN, SCHEDULE_GROUP_NAME, SCHEDULER_ROLE_ARN, WORKER_FN_ARN, SES_FROM_EMAIL, SESSION_SIGNING_SECRET_PARAM, IP_PEPPER_PARAM, APP_ORIGIN_PARAM, NODE_ENV: 'production' } }`.
     - `AWS::Lambda::WebFunctionEndpoint` top-level properties (NO `EndpointConfig` wrapper and NO `AutoDeploymentMode` in CFN!): `FunctionName: WEB_FN_NAME`, `EndpointName: 'default'`, `EndpointType: 'HomeRegion'`, **`AuthType: 'ApplicationManaged'`** by default on Free Plan projects without CloudFront account verification (or **`AuthType: 'IamAuth'`** when `ENABLE_CLOUDFRONT=true`), `RevisionWeights: [{ RevisionId: revision.attrRevisionId, Weight: 100 }]`.
     - When `ENABLE_CLOUDFRONT` is `false` (default): `scripts/package-api.mjs` bundles `apps/web/dist/` into `public/` inside `api-bundle.zip`, `SERVE_STATIC_SPA=true` + `TRUST_XFF_RIGHTMOST=true` enable Express static asset hosting + SPA fallback + Helmet security headers/CSP directly on `WebFunctionEndpoint` (`https://<endpointDomain>`), and S3 CORS / `/festive-capsule/app-origin` / `WorkerFn` `APP_BASE_URL` target `https://<endpointDomain>`.
7. **Optional CloudFront Distribution (`ENABLE_CLOUDFRONT=true`, requires CloudFront account verification):**
   - **Origins:**
     1. `FrontendBucket` via `S3BucketOrigin.withOriginAccessControl(frontendBucket)`.
     2. `WebFunctionEndpoint` (`attrDomainName`) via `HttpOrigin` (`httpsOnly`, `readTimeout: Duration.seconds(60)`) + `CfnOriginAccessControl` (`OriginAccessControlOriginType: 'lambda'`, `SigningProtocol: 'sigv4'`, **`SigningBehavior: 'always-amz-auth'`**) attached via L1 escape hatch.
   - **Resource Policy (`AWS::Lambda::ResourcePolicy`):** `ResourceArn: webFunction.attrFunctionArn`, allow `cloudfront.amazonaws.com` `lambda:InvokeWebFunctionEndpoint` on `endpoint.attrEndpointArn`, conditioned on `aws:SourceAccount` and `aws:SourceArn: arn:aws:cloudfront::385723259321:distribution/${dist.distributionId}`.
   - **Behaviors (Attach `ResponseHeadersPolicy` with HSTS, `nosniff`, `DENY`, `no-referrer`, and CSP including `worker-src 'self' blob:` to ALL 3 behaviors; NO global `CustomErrorResponses`!):**
     - `/api/*/events`: `AllowedMethods.ALLOW_GET_HEAD_OPTIONS`, `CachePolicy.CACHING_DISABLED`, custom `ApiOriginRequestPolicy` (all cookies, all query strings, allowlisted CORS/CSRF/SSE headers + `CloudFront-Viewer-Address`, excluding `Host`), `ResponseHeadersPolicy`, `compress: false`.
     - `/api/*`: `AllowedMethods.ALLOW_ALL`, `CachePolicy.CACHING_DISABLED`, custom `ApiOriginRequestPolicy`, `ResponseHeadersPolicy`, `compress: true`.
     - `/*` (Default): S3 Frontend Origin + `CachePolicy.CACHING_OPTIMIZED` + `compress: true` + `ResponseHeadersPolicy` + **CloudFront Function (`viewer-request`)** rewriting extensionless routes (`/c/...`, `/create`, `/sample`) to `/index.html`.

---

## 2. Least-Privilege IAM Matrix

| Role | Allowed Actions (Scoped to Specific ARNs) |
| :--- | :--- |
| **`WebFunctionRole`** | `AWSLambdaBasicExecutionRole`; DDB `Get/Put/Update/Delete/BatchGet/Query` + `Condition` on `FestiveCapsulesTable`; S3 `PutObject`, `GetObject`, `CopyObject`, `DeleteObject`, `AbortMultipartUpload`, `ListMultipartUploadParts` on `MediaBucket/*` + `ListBucket` on `MediaBucket`; KMS `GenerateDataKey*`, `Decrypt`, `DescribeKey` on `CapsuleKey`; `scheduler:CreateSchedule`, `UpdateSchedule`, `DeleteSchedule`, `GetSchedule` on `schedule/festive-capsules-schedules/*`; `iam:PassRole` on `SchedulerRole` (`iam:PassedToService: scheduler.amazonaws.com`); SSM `GetParameter` on app secret paths. |
| **`WorkerRole`** | `AWSLambdaBasicExecutionRole`; DDB `Get/Put/Update/Query` on `FestiveCapsulesTable`; KMS `Decrypt`, `GenerateDataKey*`, `DescribeKey` on `CapsuleKey`; `scheduler:CreateSchedule`, `UpdateSchedule` + `iam:PassRole` on `SchedulerRole`; `ses:SendEmail` (`ses:FromAddress` conditioned if verified). |
| **`SchedulerRole`** | `lambda:InvokeFunction` on `WorkerFn.functionArn` only. |

---

## 3. Build, Deploy & Rollback Commands

```powershell
# 1. Build shared + Web dist + Worker + API ZIP (with bundled public/ SPA)
npm run build:all

# 2. Synthesize & verify CloudFormation template
cd infra
npx cdk synth --profile winter-hacks

# 3. Provision out-of-band SecureString secrets & one-time bootstrap in ap-southeast-2
npx cdk bootstrap aws://385723259321/ap-southeast-2 --profile winter-hacks

# 4. Deploy main application stack (no --hotswap for final; pass $env:ENABLE_CLOUDFRONT='true' only if CloudFront verified)
$env:ENFORCE_PROD_SECRETS='true'; $env:SES_FROM_EMAIL='<verified-email>'; npx cdk deploy FestiveCapsuleStack --require-approval never --profile winter-hacks

# 4b. (Optional) Deploy pre-expiration automatic teardown stack (ap-southeast-2)
$env:ENFORCE_PROD_SECRETS='true'; $env:SES_FROM_EMAIL='<verified-email>'; npx cdk deploy FestiveCapsuleCleanupStack --require-approval never --profile winter-hacks

# 5. Seed sample capsule against live table & media bucket (writes assets directly to media/)
npx tsx ../scripts/seed-sample.ts --env prod --table FestiveCapsulesTable --bucket <MediaBucketName> --region ap-southeast-2
```

- **Automated Pre-Expiration Teardown (`FestiveCapsuleCleanupStack`):** Deployed in `ap-southeast-2` with an EventBridge Scheduler one-shot job (`pre-expiration-teardown` at `2027-06-01T09:00:00` UTC, before Free Plan expiry on `2027-06-10`). Invokes `festive-capsule-cleanup` (`nodejs24.x`, `arm64`) to clear pending `festive-capsules-schedules` schedules, run `DeleteStack` on `FestiveCapsuleStack`, clean up out-of-band SSM secrets, send an SES confirmation email, and self-delete `FestiveCapsuleCleanupStack`.
- **Rollback / Recovery:** If `WebFunctionEndpoint` ever fails during experimentation due to bad revision startup, inspect `/aws/lambda/web/festive-capsule-api` CloudWatch logs (`platform.initReport`), fix `index.js` / package, bump deployment key/version, and redeploy via `cdk deploy`.
