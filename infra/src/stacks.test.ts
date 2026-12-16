import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

import { App } from 'aws-cdk-lib';
import { Annotations, Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';

import { CREDENTIAL_PURPOSES as VAULT_PURPOSES } from '@listora/connections';
import { MARKETPLACES } from '@listora/db';
import { METRIC_NAMESPACE, TRUST_METRICS } from '@listora/observability/catalog';

import { CDK_BOOTSTRAP_QUALIFIER } from './bootstrap.ts';
import {
  ALARMED_MARKETPLACES,
  APP_SECRETS,
  ENVIRONMENT_SETTINGS,
  SERVICE_NAMES,
  type WebSessionSettings,
} from './config.ts';
import {
  containerEnvironment,
  containerSecretNames,
  MIGRATE_COMMAND,
  RUNNER_COMMAND,
  signInResources,
  type ServiceResources,
} from './containers.ts';
import type { ListoraStacks } from './app.ts';
import {
  CREDENTIAL_PURPOSES,
  HTTP_API_THROTTLE,
  RUNNER_SERVICE_NAME,
} from './stacks/compute-stack.ts';
import { alertSender } from './stacks/alerts.ts';
import { AuthStack } from './stacks/auth-stack.ts';
import { MIGRATE_OUTPUTS, migrateTaskNames } from './stacks/migrate-stack.ts';
import { PLACEHOLDER_CONTEXT, PLACEHOLDER_SHAPES } from './placeholders.ts';
import { PAGE_ADDRESS_FUNCTION } from './stacks/web-stack.ts';
import { stackList, synthesize } from './test-support.ts';

type Resource = { Type: string; Properties?: Record<string, unknown> } & Record<string, unknown>;

/** The Dockerfile's `runner` stage: the paths it declares volumes and the ones its user owns. */
function runnerImageStage(): { volumes: string[]; owned: string[] } {
  const dockerfile = readFileSync(new URL('../../Dockerfile', import.meta.url), 'utf8');
  const stage = dockerfile.split(/^FROM /m).find((part) => /^\S+ AS runner\b/.test(part));
  if (stage === undefined) throw new Error('the Dockerfile has no runner stage');
  const user = /^USER (\S+)$/m.exec(stage)?.[1];
  const volumes = [...stage.matchAll(/^VOLUME \[(.*)\]$/gm)].flatMap(
    (match) => JSON.parse(`[${match[1] ?? ''}]`) as string[],
  );
  const owned = [...stage.matchAll(/^RUN chown (\S+):\S+ (.+)$/gm)]
    .filter((match) => match[1] === user)
    .flatMap((match) => (match[2] ?? '').split(' '));
  return { volumes, owned };
}

/**
 * The time limit of a test that synthesizes the whole app in its own body rather than reading
 * `synthesized`. A synth takes about 2 seconds on a CI runner and reached 4.7, against the test
 * runner's default limit of 5; on 2026-12-16 two of them took 10 and 13 seconds on a busy runner
 * and failed on the limit alone, with nothing wrong in what they check. The snapshot tests have
 * the same limit for the same reason (snapshot.test.ts).
 */
const SYNTH_TEST_TIMEOUT_MS = 30_000;

/**
 * The headers the web app's local preview serves for a deployed (https) site. The file is the
 * web workspace's own tool, outside this project's sources, so it is loaded by its path.
 */
async function previewHeaders(site: {
  apiBaseUrl: string;
  photoBaseUrl: string;
  cognitoRegion: string;
}): Promise<Record<string, string>> {
  const tool = new URL('../../apps/web/tools/security-headers.ts', import.meta.url).href;
  const { securityHeaders } = (await import(tool)) as {
    securityHeaders: (site: unknown, https: boolean) => Record<string, string>;
  };
  return securityHeaders(site, true);
}

/** Each environment, plus personal with a domain (it deploys without one until then). */
const synthesized = new Map(
  PLACEHOLDER_SHAPES.map((shape) => [shape.name, synthesize(shape.environment, shape.overrides)]),
);

function synthesizedShape(shape: string): ReturnType<typeof synthesize> {
  const result = synthesized.get(shape);
  if (result === undefined) throw new Error(`no placeholder shape ${shape}`);
  return result;
}

function template(shape: string, stack: keyof ListoraStacks) {
  const defined = synthesizedShape(shape).stacks[stack];
  if (defined === undefined) throw new Error(`${shape} has no ${stack} stack`);
  return Template.fromStack(defined);
}

function resources(t: Template, type: string): Resource[] {
  return Object.values(t.findResources(type)) as Resource[];
}

/** Every IAM statement in a template, from inline policies and managed policies alike. */
function statements(t: Template): Record<string, unknown>[] {
  return [...resources(t, 'AWS::IAM::Policy'), ...resources(t, 'AWS::IAM::ManagedPolicy')].flatMap(
    (policy) =>
      (policy.Properties?.['PolicyDocument'] as { Statement: Record<string, unknown>[] }).Statement,
  );
}

function asList(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [value];
}

/** Any resources, for the names of the variables a container gets. */
const ANY_RESOURCES: ServiceResources = {
  photoStorage: { bucket: '', region: '', publicBaseUrl: '', cdnDistributionId: '' },
  signIn: { driver: 'dev' },
  runner: { cluster: '', service: '', region: '' },
  tokenKeyArn: '',
  ownerAlerts: { environment: '', email: { from: '', to: '' } },
  buyerDataRetention: 'off',
};

describe.each(PLACEHOLDER_SHAPES)('$name', ({ name: shape, environment, overrides }) => {
  const settings = ENVIRONMENT_SETTINGS[environment];
  const { stacks, target } = synthesizedShape(shape);
  const dns = target.dns;
  /** The website's exact origin, where the shape hosts it. */
  const site = target.web === 'on' && dns !== undefined ? `https://app.${dns.domain}` : undefined;

  it('deploys every stack to the target account and region, protected with its data', () => {
    for (const stack of stackList(stacks)) {
      expect(stack.account).toBe(target.account);
      expect(stack.region).toBe(target.region);
      expect(stack.stackName).toMatch(new RegExp(`^listora-${environment}-[a-z-]+$`));
      expect(stack.terminationProtection).toBe(settings.protectData);
      expect(stack.tags.tagValues()).toEqual({ project: 'listora', environment });
    }
  });

  describe('network', () => {
    const t = template(shape, 'network');

    const egress = settings.network.taskEgress;

    it('spans two zones with public, app (NAT egress only), and isolated data subnets', () => {
      t.hasResourceProperties('AWS::EC2::VPC', { CidrBlock: settings.network.cidr });
      const tiers = Object.keys(t.findResources('AWS::EC2::Subnet')).map((id) =>
        id.replace(/Subnet\d+Subnet[0-9A-F]+$/, ''),
      );
      expect(tiers.sort()).toEqual(
        (egress.via === 'nat'
          ? ['Vpcapp', 'Vpcapp', 'Vpcdata', 'Vpcdata', 'Vpcpublic', 'Vpcpublic']
          : ['Vpcdata', 'Vpcdata', 'Vpcpublic', 'Vpcpublic']
        ).sort(),
      );
      t.resourceCountIs('AWS::EC2::NatGateway', egress.via === 'nat' ? egress.natGateways : 0);
      t.hasResourceProperties('AWS::EC2::VPCEndpoint', {
        VpcEndpointType: 'Gateway',
        ServiceName: Match.objectLike({ 'Fn::Join': Match.anyValue() }),
      });
      t.resourceCountIs('AWS::EC2::VPCEndpoint', 1);
    });

    it('gives the isolated data subnets no route out of the VPC', () => {
      const routes = resources(t, 'AWS::EC2::Route');
      const dataTables = Object.entries(t.findResources('AWS::EC2::RouteTable'))
        .filter(([id]) => id.startsWith('Vpcdata'))
        .map(([id]) => id);
      expect(dataTables).toHaveLength(2);
      for (const route of routes) {
        const table = (route.Properties?.['RouteTableId'] as { Ref: string }).Ref;
        expect(dataTables).not.toContain(table);
      }
    });

    it('opens only a load balancer to the internet, and the database only to the tasks', () => {
      const groups = t.findResources('AWS::EC2::SecurityGroup');
      const groupId = (prefix: string) => {
        const id = Object.keys(groups).find((key) => key.startsWith(prefix));
        if (id === undefined) throw new Error(`no ${prefix} security group`);
        return id;
      };
      const [ingressGroup, api, worker, runner, db] = [
        settings.ingress.via === 'load-balancer'
          ? 'LoadBalancerSecurityGroup'
          : 'VpcLinkSecurityGroup',
        'ApiSecurityGroup',
        'WorkerSecurityGroup',
        'RunnerSecurityGroup',
        'DatabaseSecurityGroup',
      ].map(groupId);

      const inline = Object.entries(groups).flatMap(([id, group]) =>
        asList((group as Resource).Properties?.['SecurityGroupIngress'] ?? []).map((rule) => ({
          id,
          rule: rule as Record<string, unknown>,
        })),
      );
      const open = inline.filter(({ rule }) => rule['CidrIp'] === '0.0.0.0/0');
      // Tasks in public subnets have public addresses, but no group admits the internet.
      expect(open.map(({ id, rule }) => [id, rule['FromPort']])).toEqual(
        settings.ingress.via === 'load-balancer'
          ? [
              [ingressGroup, 443],
              [ingressGroup, 80],
            ]
          : [],
      );

      const ingress = resources(t, 'AWS::EC2::SecurityGroupIngress').map(
        (rule) => rule.Properties ?? {},
      );
      const into = (group: string | undefined) =>
        ingress.filter(
          (rule) => (rule['GroupId'] as { 'Fn::GetAtt': string[] })['Fn::GetAtt'][0] === group,
        );
      expect(
        into(db).map((rule) => [
          (rule['SourceSecurityGroupId'] as { 'Fn::GetAtt': string[] })['Fn::GetAtt'][0],
          rule['FromPort'],
          rule['ToPort'],
        ]),
      ).toEqual([
        [api, 5432, 5432],
        [worker, 5432, 5432],
        [runner, 5432, 5432],
      ]);
      expect(into(worker)).toEqual([]);
      expect(into(runner)).toEqual([]);
      expect(
        into(api).map((rule) => [
          (rule['SourceSecurityGroupId'] as { 'Fn::GetAtt': string[] })['Fn::GetAtt'][0],
          rule['FromPort'],
        ]),
      ).toEqual([[ingressGroup, 3000]]);
      // The ingress group may connect only to the API tasks' port, the runner only to the
      // database's.
      const egressRules = resources(t, 'AWS::EC2::SecurityGroupEgress').map(
        (rule) => rule.Properties ?? {},
      );
      expect(
        egressRules.map((rule) => [
          (rule['GroupId'] as { 'Fn::GetAtt': string[] })['Fn::GetAtt'][0],
          (rule['DestinationSecurityGroupId'] as { 'Fn::GetAtt': string[] })['Fn::GetAtt'][0],
          rule['FromPort'],
        ]),
      ).toEqual([
        [ingressGroup, api, 3000],
        [runner, db, 5432],
      ]);
    });

    it('lets the browser runner out only on HTTPS (TCP, and UDP for HTTP/3) and to the database', () => {
      const groups = t.findResources('AWS::EC2::SecurityGroup');
      const out = (prefix: string) => {
        const group = Object.entries(groups).find(([id]) => id.startsWith(prefix))?.[1] as
          Resource | undefined;
        return asList(group?.Properties?.['SecurityGroupEgress'] ?? []) as Record<
          string,
          unknown
        >[];
      };
      expect(
        out('RunnerSecurityGroup').map((rule) => [
          rule['CidrIp'],
          rule['IpProtocol'],
          rule['FromPort'],
          rule['ToPort'],
        ]),
      ).toEqual([
        ['0.0.0.0/0', 'tcp', 443, 443],
        ['0.0.0.0/0', 'udp', 443, 443],
      ]);
      // The API and worker still reach the marketplace, AI, and AWS APIs on any port.
      for (const prefix of ['ApiSecurityGroup', 'WorkerSecurityGroup']) {
        expect(out(prefix)).toEqual([
          expect.objectContaining({ CidrIp: '0.0.0.0/0', IpProtocol: '-1' }),
        ]);
      }
    });

    it('logs rejected traffic, where the environment has flow logs, for its log retention', () => {
      if (!settings.network.rejectedFlowLogs) {
        t.resourceCountIs('AWS::EC2::FlowLog', 0);
        return;
      }
      t.resourceCountIs('AWS::EC2::FlowLog', 1);
      t.hasResourceProperties('AWS::EC2::FlowLog', {
        ResourceType: 'VPC',
        TrafficType: 'REJECT',
        LogDestinationType: 'cloud-watch-logs',
      });
      t.hasResourceProperties('AWS::Logs::LogGroup', {
        LogGroupName: `/listora/${environment}/vpc-rejected`,
        RetentionInDays: settings.logRetention,
      });
    });
  });

  describe('data', () => {
    const t = template(shape, 'data');

    it('runs encrypted, private PostgreSQL 18 with backups and per-environment redundancy', () => {
      t.hasResource('AWS::RDS::DBInstance', {
        DeletionPolicy: 'Snapshot',
        UpdateReplacePolicy: 'Snapshot',
        Properties: Match.objectLike({
          Engine: 'postgres',
          EngineVersion: '18',
          DBInstanceClass: `db.${settings.database.instanceType}`,
          StorageEncrypted: true,
          PubliclyAccessible: false,
          MultiAZ: settings.database.multiAz,
          DeletionProtection: settings.protectData,
          BackupRetentionPeriod: settings.database.backupRetentionDays,
          EnableCloudwatchLogsExports: ['postgresql'],
          AllowMajorVersionUpgrade: false,
        }),
      });
      t.hasResourceProperties('AWS::RDS::DBParameterGroup', {
        Parameters: Match.objectLike({
          'rds.force_ssl': '1',
          // Slow statements are logged without their values (people's data).
          log_parameter_max_length: '0',
          log_parameter_max_length_on_error: '0',
        }),
      });
      t.hasResourceProperties('AWS::SecretsManager::Secret', {
        Name: `listora/${environment}/database`,
      });
      t.hasResourceProperties('AWS::Logs::LogGroup', {
        LogGroupName: `/aws/rds/instance/listora-${environment}/postgresql`,
        RetentionInDays: settings.logRetention,
      });
    });
  });

  describe('storage', () => {
    const t = template(shape, 'storage');

    it('keeps the photo bucket private, encrypted, versioned, TLS-only, and retained', () => {
      t.hasResource('AWS::S3::Bucket', {
        DeletionPolicy: 'Retain',
        Properties: Match.objectLike({
          PublicAccessBlockConfiguration: {
            BlockPublicAcls: true,
            BlockPublicPolicy: true,
            IgnorePublicAcls: true,
            RestrictPublicBuckets: true,
          },
          BucketEncryption: Match.objectLike({}),
          VersioningConfiguration: { Status: 'Enabled' },
          LifecycleConfiguration: {
            Rules: [
              Match.objectLike({ AbortIncompleteMultipartUpload: { DaysAfterInitiation: 1 } }),
              Match.objectLike({ NoncurrentVersionExpiration: { NoncurrentDays: 30 } }),
              // Uploads never attached (the worker deletes each one it processes).
              Match.objectLike({ Prefix: 'uploads/', ExpirationInDays: 7 }),
              // The browser runner's screenshots, which the worker deletes after 14 days.
              Match.objectLike({ Prefix: 'automation/', ExpirationInDays: 30 }),
              // Package photos, which the worker deletes 60 days after the sale shipped.
              Match.objectLike({ Prefix: 'pack/', ExpirationInDays: 180 }),
            ],
          },
        }),
      });
      t.hasResourceProperties('AWS::S3::BucketPolicy', {
        PolicyDocument: {
          Statement: Match.arrayWith([
            Match.objectLike({
              Effect: 'Deny',
              Condition: { Bool: { 'aws:SecureTransport': 'false' } },
            }),
          ]),
        },
      });
    });

    it('serves only public/ objects, over HTTPS, read-only, through origin access control', () => {
      t.hasResourceProperties('AWS::CloudFront::Distribution', {
        DistributionConfig: Match.objectLike({
          Origins: [
            Match.objectLike({
              OriginPath: '/public',
              OriginAccessControlId: Match.anyValue(),
              S3OriginConfig: { OriginAccessIdentity: '' },
            }),
          ],
          DefaultCacheBehavior: Match.objectLike({
            ViewerProtocolPolicy: 'https-only',
            AllowedMethods: ['GET', 'HEAD'],
          }),
        }),
      });
      t.hasResourceProperties('AWS::S3::BucketPolicy', {
        PolicyDocument: {
          Statement: Match.arrayWith([
            Match.objectLike({
              Effect: 'Allow',
              Action: 's3:GetObject',
              Principal: { Service: 'cloudfront.amazonaws.com' },
              Condition: { StringEquals: { 'AWS:SourceArn': Match.anyValue() } },
            }),
          ]),
        },
      });
      // No list permission: a missing key answers 403 exactly like a forbidden one.
      const allowed = resources(t, 'AWS::S3::BucketPolicy').flatMap((policy) =>
        (
          policy.Properties?.['PolicyDocument'] as { Statement: Record<string, unknown>[] }
        ).Statement.filter((statement) => statement['Effect'] === 'Allow'),
      );
      expect(allowed.flatMap((statement) => asList(statement['Action']))).toEqual(['s3:GetObject']);
      // CloudFront may read public/ objects only, whatever its origins and behaviors say.
      expect(allowed.map((statement) => JSON.stringify(statement['Resource']))).toEqual([
        expect.stringMatching(/"\/public\/\*"/),
      ]);
    });

    if (site === undefined) {
      it('answers no page across origins where there is no website', () => {
        t.resourceCountIs('AWS::CloudFront::ResponseHeadersPolicy', 0);
        const [distribution] = resources(t, 'AWS::CloudFront::Distribution');
        const config = distribution?.Properties?.['DistributionConfig'] as {
          DefaultCacheBehavior: Record<string, unknown>;
        };
        expect(config.DefaultCacheBehavior).not.toHaveProperty('ResponseHeadersPolicyId');
      });
    } else {
      it("lets a page of the website's exact origin, and no other, read a photo's bytes", () => {
        t.resourceCountIs('AWS::CloudFront::ResponseHeadersPolicy', 1);
        t.hasResourceProperties('AWS::CloudFront::ResponseHeadersPolicy', {
          ResponseHeadersPolicyConfig: {
            Name: `listora-${environment}-photo-cdn-web-origin`,
            Comment: Match.anyValue(),
            CorsConfig: {
              // The exact origin: never a wildcard, and never with credentials.
              AccessControlAllowOrigins: { Items: [site] },
              AccessControlAllowCredentials: false,
              AccessControlAllowMethods: { Items: ['GET', 'HEAD'] },
              AccessControlAllowHeaders: { Items: ['*'] },
              OriginOverride: true,
            },
            // A photo the browser kept from showing it is not reused for the page's read.
            CustomHeadersConfig: { Items: [{ Header: 'Vary', Value: 'Origin', Override: false }] },
          },
        });
        t.hasResourceProperties('AWS::CloudFront::Distribution', {
          DistributionConfig: Match.objectLike({
            DefaultCacheBehavior: Match.objectLike({
              ResponseHeadersPolicyId: { Ref: Match.stringLikeRegexp('^PhotoCdnCrossOrigin') },
              // Still read-only, so no preflight is ever answered.
              AllowedMethods: ['GET', 'HEAD'],
            }),
          }),
        });
      });
    }

    it('gives the bucket itself no cross-origin rule: no browser uploads to it', () => {
      for (const bucket of resources(t, 'AWS::S3::Bucket')) {
        expect(bucket.Properties).not.toHaveProperty('CorsConfiguration');
      }
    });

    if (dns === undefined) {
      it('serves photos at the default CloudFront name, whose TLS policy AWS fixes', () => {
        const [distribution] = resources(t, 'AWS::CloudFront::Distribution');
        const config = distribution?.Properties?.['DistributionConfig'] as Record<string, unknown>;
        expect(config['Aliases']).toBeUndefined();
        expect(config['ViewerCertificate']).toBeUndefined();
        t.resourceCountIs('AWS::CertificateManager::Certificate', 0);
        t.resourceCountIs('AWS::Route53::RecordSet', 0);
      });
    } else {
      it('serves photos at photos.<domain> to TLS 1.2 or later, with a certificate validated in DNS', () => {
        const name = `photos.${dns.domain}`;
        t.hasResourceProperties('AWS::CertificateManager::Certificate', {
          DomainName: name,
          ValidationMethod: 'DNS',
          DomainValidationOptions: [{ DomainName: name, HostedZoneId: dns.hostedZoneId }],
        });
        t.hasResourceProperties('AWS::CloudFront::Distribution', {
          DistributionConfig: Match.objectLike({
            Aliases: [name],
            ViewerCertificate: {
              AcmCertificateArn: { Ref: Match.stringLikeRegexp('^PhotoCdnCertificate') },
              MinimumProtocolVersion: 'TLSv1.2_2021',
              SslSupportMethod: 'sni-only',
            },
          }),
        });
        // IPv4 and IPv6 aliases in the domain's zone.
        expect(
          resources(t, 'AWS::Route53::RecordSet')
            .map((record) => [record.Properties?.['Name'], record.Properties?.['Type']])
            .sort(),
        ).toEqual([
          [`${name}.`, 'A'],
          [`${name}.`, 'AAAA'],
        ]);
        t.hasOutput('PhotoCdnDomain', { Value: name });
      });
    }
  });

  describe('email', () => {
    const t = template(shape, 'email');

    it('keeps raw sale email in a private bucket, at most 14 days if it is never processed', () => {
      t.hasResourceProperties('AWS::S3::Bucket', {
        PublicAccessBlockConfiguration: Match.objectLike({ BlockPublicPolicy: true }),
        LifecycleConfiguration: {
          Rules: [Match.objectLike({ ExpirationInDays: 14, Prefix: 'inbound/' })],
        },
      });
    });

    if (dns !== undefined) {
      it('receives in.<domain> mail into the bucket, scanned, over TLS', () => {
        t.hasResourceProperties('AWS::Route53::RecordSet', {
          Name: `in.${dns.domain}.`,
          Type: 'MX',
          ResourceRecords: [`10 inbound-smtp.${target.region}.amazonaws.com`],
        });
        t.hasResourceProperties('AWS::SES::ReceiptRuleSet', {
          RuleSetName: `listora-${environment}`,
        });
        t.hasResourceProperties('AWS::SES::ReceiptRule', {
          Rule: Match.objectLike({
            Enabled: true,
            Recipients: [`in.${dns.domain}`],
            ScanEnabled: true,
            TlsPolicy: 'Require',
            Actions: [
              {
                S3Action: Match.objectLike({
                  ObjectKeyPrefix: 'inbound/',
                  TopicArn: { Ref: Match.stringLikeRegexp('^SaleEmailTopic') },
                }),
              },
            ],
          }),
        });
        t.hasResourceProperties('AWS::SES::EmailIdentity', { EmailIdentity: dns.domain });
        // Only SES, for this account, may write raw messages.
        t.hasResourceProperties('AWS::S3::BucketPolicy', {
          PolicyDocument: {
            Statement: Match.arrayWith([
              Match.objectLike({
                Action: 's3:PutObject',
                Principal: { Service: 'ses.amazonaws.com' },
                Condition: { StringEquals: { 'aws:SourceAccount': { Ref: 'AWS::AccountId' } } },
              }),
            ]),
          },
        });
      });

      it('notifies the worker of each stored message: SES publishes to a topic, raw into an encrypted queue', () => {
        t.hasResourceProperties('AWS::SNS::TopicPolicy', {
          PolicyDocument: {
            Statement: Match.arrayWith([
              Match.objectLike({
                Action: 'sns:Publish',
                Principal: { Service: 'ses.amazonaws.com' },
                Condition: { StringEquals: { 'aws:SourceAccount': target.account } },
              }),
            ]),
          },
        });
        t.hasResourceProperties('AWS::SNS::Subscription', {
          Protocol: 'sqs',
          RawMessageDelivery: true,
          TopicArn: { Ref: Match.stringLikeRegexp('^SaleEmailTopic') },
        });
        t.hasResourceProperties('AWS::SQS::Queue', {
          QueueName: `listora-${environment}-sale-email`,
          SqsManagedSseEnabled: true,
          VisibilityTimeout: 300,
          RedrivePolicy: Match.objectLike({ maxReceiveCount: 5 }),
        });
        t.hasResourceProperties('AWS::SQS::Queue', {
          QueueName: `listora-${environment}-sale-email-dead-letters`,
          MessageRetentionPeriod: 14 * 24 * 3600,
        });
      });
    } else {
      it('receives no email without a domain: no domain identity, MX record, or receipt rule', () => {
        expect(
          resources(t, 'AWS::SES::EmailIdentity').map(
            (identity) => identity.Properties?.['EmailIdentity'],
          ),
        ).toEqual(target.ownerEmail === undefined ? [] : [target.ownerEmail]);
        for (const type of [
          'AWS::SES::ReceiptRuleSet',
          'AWS::SES::ReceiptRule',
          'AWS::Route53::RecordSet',
          'AWS::SNS::Topic',
          'AWS::SQS::Queue',
        ]) {
          t.resourceCountIs(type, 0);
        }
        expect(JSON.stringify(t.toJSON())).not.toContain('ses.amazonaws.com');
        expect(Object.keys(t.findOutputs('*'))).not.toContain('InboundMailDomain');
      });
    }

    if (target.ownerEmail !== undefined) {
      const owner = target.ownerEmail;
      it("holds the owner's address as an SES identity, for the user pool to email the sign-in codes", () => {
        t.hasResourceProperties('AWS::SES::EmailIdentity', { EmailIdentity: owner });
      });
    }
  });

  if (settings.signIn.via === 'owner-pool') {
    describe('auth', () => {
      const t = template(shape, 'auth');
      const owner = target.ownerEmail ?? '';

      it('signs in with emailed one-time codes, with no sign-up, no password reset, and no MFA', () => {
        t.resourceCountIs('AWS::Cognito::UserPool', 1);
        t.hasResource('AWS::Cognito::UserPool', {
          DeletionPolicy: settings.protectData ? 'Retain' : 'Delete',
          Properties: Match.objectLike({
            UserPoolName: `listora-${environment}`,
            UserPoolTier: 'ESSENTIALS',
            AdminCreateUserConfig: { AllowAdminCreateUserOnly: true },
            UsernameAttributes: ['email'],
            UsernameConfiguration: { CaseSensitive: false },
            AutoVerifiedAttributes: ['email'],
            Policies: Match.objectLike({
              SignInPolicy: { AllowedFirstAuthFactors: ['PASSWORD', 'EMAIL_OTP'] },
            }),
            MfaConfiguration: 'OFF',
            AccountRecoverySetting: { RecoveryMechanisms: [{ Name: 'admin_only', Priority: 1 }] },
            DeletionProtection: settings.protectData ? 'ACTIVE' : 'INACTIVE',
          }),
        });
      });

      it('emails the codes through SES, from no-reply@<domain> or else from the owner', () => {
        const from = dns === undefined ? owner : `no-reply@${dns.domain}`;
        const identity = dns === undefined ? owner : dns.domain;
        t.hasResourceProperties('AWS::Cognito::UserPool', {
          EmailConfiguration: {
            EmailSendingAccount: 'DEVELOPER',
            From: `Listora <${from}>`,
            SourceArn: Match.anyValue(),
          },
        });
        const config = (resources(t, 'AWS::Cognito::UserPool')[0]?.Properties?.[
          'EmailConfiguration'
        ] ?? {}) as Record<string, unknown>;
        expect(JSON.stringify(config['SourceArn'])).toContain(`:identity/${identity}`);
      });

      const poolClient = (name: string): Record<string, unknown> => {
        const found = resources(t, 'AWS::Cognito::UserPoolClient').find(
          (client) => client.Properties?.['ClientName'] === name,
        );
        if (found?.Properties === undefined) throw new Error(`no ${name} client`);
        return found.Properties;
      };

      it('has one user, the owner, verified, with no password and no invitation', () => {
        t.resourceCountIs('AWS::Cognito::UserPoolUser', 1);
        t.hasResourceProperties('AWS::Cognito::UserPoolUser', {
          Username: owner,
          UserAttributes: [
            { Name: 'email', Value: owner },
            { Name: 'email_verified', Value: 'true' },
          ],
          MessageAction: 'SUPPRESS',
        });
      });

      it('gives the iPhone app a public client that signs in with USER_AUTH only, without a hosted UI', () => {
        t.resourceCountIs('AWS::Cognito::UserPoolClient', site === undefined ? 1 : 2);
        const client = poolClient('iphone-app');
        expect(client).toMatchObject({
          ClientName: 'iphone-app',
          GenerateSecret: false,
          ExplicitAuthFlows: ['ALLOW_USER_AUTH', 'ALLOW_REFRESH_TOKEN_AUTH'],
          AllowedOAuthFlowsUserPoolClient: false,
          PreventUserExistenceErrors: 'ENABLED',
          EnableTokenRevocation: true,
          AuthSessionValidity: 10,
        });
        expect(client).not.toHaveProperty('CallbackURLs');
        // Nobody changes their own email, which names them to invites and revocation.
        expect(client['WriteAttributes']).toEqual(['locale']);
        // Cognito's own users only: no Sign in with Apple or other provider yet.
        expect(client['SupportedIdentityProviders']).toEqual(['COGNITO']);
        // The API refuses tokens older than a day (docs/features/auth.md).
        expect(client).toMatchObject({
          IdTokenValidity: 60,
          AccessTokenValidity: 60,
          RefreshTokenValidity: 43_200,
          TokenValidityUnits: {
            IdToken: 'minutes',
            AccessToken: 'minutes',
            RefreshToken: 'minutes',
          },
        });
        // The deploy prints them for the iPhone app's Prod configuration.
        expect(Object.keys(t.findOutputs('*'))).toEqual(
          expect.arrayContaining(['AppClientId', 'UserPoolId']),
        );
      });

      if (site === undefined) {
        it('has no web app client where there is no website', () => {
          expect(
            resources(t, 'AWS::Cognito::UserPoolClient').map(
              (client) => client.Properties?.['ClientName'],
            ),
          ).toEqual(['iphone-app']);
          expect(Object.keys(t.findOutputs('*'))).not.toContain('WebClientId');
        });
      } else {
        it('gives the website its own public client: USER_AUTH only, short tokens, a refresh token replaced on every use', () => {
          const client = poolClient('web-app');
          expect(client).toMatchObject({
            GenerateSecret: false,
            // Rotation is not compatible with REFRESH_TOKEN_AUTH, so it is not offered: the
            // page refreshes with GetTokensFromRefreshToken.
            ExplicitAuthFlows: ['ALLOW_USER_AUTH'],
            RefreshTokenRotation: { Feature: 'ENABLED', RetryGracePeriodSeconds: 10 },
            AllowedOAuthFlowsUserPoolClient: false,
            PreventUserExistenceErrors: 'ENABLED',
            EnableTokenRevocation: true,
            AuthSessionValidity: 10,
          });
          // No secret, no hosted page, no OAuth flow or scope.
          for (const key of ['CallbackURLs', 'AllowedOAuthFlows', 'AllowedOAuthScopes']) {
            expect(client).not.toHaveProperty(key);
          }
          expect(client['WriteAttributes']).toEqual(['locale']);
          expect(client['SupportedIdentityProviders']).toEqual(['COGNITO']);
          // The environment's settings, in minutes: at most an hour for the tokens.
          const { tokenMinutes, refreshTokenHours } = settings.webSession;
          expect(tokenMinutes).toBeLessThanOrEqual(60);
          expect(client).toMatchObject({
            IdTokenValidity: tokenMinutes,
            AccessTokenValidity: tokenMinutes,
            RefreshTokenValidity: refreshTokenHours * 60,
            TokenValidityUnits: {
              IdToken: 'minutes',
              AccessToken: 'minutes',
              RefreshToken: 'minutes',
            },
          });
          // The same pool, so the same person is the same account in the app and on the website.
          expect(client['UserPoolId']).toEqual(poolClient('iphone-app')['UserPoolId']);
          // The deploy writes it into the website's config.json.
          t.hasOutput('WebClientId', { Value: { Ref: Match.stringLikeRegexp('^UserPoolWebApp') } });
        });
      }
    });
  } else {
    it('has no user pool, so the API runs the dev driver until the environment gets one', () => {
      expect(stacks.auth).toBeUndefined();
    });
  }

  describe('secrets', () => {
    const t = template(shape, 'secrets');

    it('creates a rotating, retained KMS key for token envelope encryption', () => {
      t.hasResource('AWS::KMS::Key', {
        DeletionPolicy: 'Retain',
        Properties: Match.objectLike({ EnableKeyRotation: true, PendingWindowInDays: 30 }),
      });
      t.hasResourceProperties('AWS::KMS::Alias', {
        AliasName: `alias/listora-${environment}-tokens`,
      });
    });

    it('creates every app secret by name, retained in prod', () => {
      for (const secret of APP_SECRETS) {
        t.hasResource('AWS::SecretsManager::Secret', {
          DeletionPolicy: settings.protectData ? 'Retain' : 'Delete',
          Properties: Match.objectLike({ Name: `listora/${environment}/${secret.name}` }),
        });
      }
    });
  });

  describe('registry', () => {
    it('keeps immutable, scanned images of the application and the browser runner', () => {
      for (const name of ['listora/app', 'listora/runner']) {
        template(shape, 'registry').hasResource('AWS::ECR::Repository', {
          DeletionPolicy: 'Retain',
          Properties: Match.objectLike({
            RepositoryName: name,
            ImageTagMutability: 'IMMUTABLE',
            ImageScanningConfiguration: { ScanOnPush: true },
          }),
        });
      }
    });
  });

  describe('compute', () => {
    const t = template(shape, 'compute');
    const taskDefinitions = resources(t, 'AWS::ECS::TaskDefinition');
    const layout = settings.services;
    /** Each ECS service of the layout, the containers its task runs, and its size. */
    const expectedServices =
      layout.layout === 'separate'
        ? [
            { name: 'api', containers: ['api'], size: layout.api },
            { name: 'worker', containers: ['worker'], size: layout.worker },
          ]
        : [{ name: 'app', containers: ['api', 'worker'], size: layout.app }];
    const containerDefinitions = (task: Resource) =>
      task.Properties?.['ContainerDefinitions'] as Record<string, unknown>[];
    const container = (name: string) => {
      const found = taskDefinitions
        .flatMap(containerDefinitions)
        .find((definition) => definition['Name'] === name);
      if (found === undefined) throw new Error(`no ${name} container`);
      return found;
    };

    const runnerService = () => {
      const found = resources(t, 'AWS::ECS::Service').find(
        (service) => service.Properties?.['ServiceName'] === RUNNER_SERVICE_NAME,
      );
      if (found === undefined) throw new Error('no runner service');
      return found;
    };
    const appServices = () =>
      resources(t, 'AWS::ECS::Service').filter(
        (service) => service.Properties?.['ServiceName'] !== RUNNER_SERVICE_NAME,
      );

    it('runs the api and worker containers as the services and task sizes of the layout', () => {
      expect(
        taskDefinitions.map((task) => [
          task.Properties?.['Family'],
          containerDefinitions(task).map((definition) => definition['Name']),
          task.Properties?.['Cpu'],
          task.Properties?.['Memory'],
        ]),
      ).toEqual([
        ...expectedServices.map(({ name, containers, size }) => [
          `listora-${environment}-${name}`,
          containers,
          String(size.cpu),
          String(size.memoryMiB),
        ]),
        [
          `listora-${environment}-runner`,
          ['runner'],
          String(settings.browserRunner.cpu),
          String(settings.browserRunner.memoryMiB),
        ],
      ]);
      expect(
        resources(t, 'AWS::ECS::Service').map((service) => service.Properties?.['ServiceName']),
      ).toEqual([...expectedServices.map(({ name }) => name), RUNNER_SERVICE_NAME]);
    });

    it('runs the browser runner on demand: no task while idle, never two at once', () => {
      const publicIp = settings.network.taskEgress.via === 'public-ip';
      expect(runnerService().Properties).toMatchObject({
        DesiredCount: 0,
        LaunchType: 'FARGATE',
        NetworkConfiguration: {
          AwsvpcConfiguration: { AssignPublicIp: publicIp ? 'ENABLED' : 'DISABLED' },
        },
        DeploymentConfiguration: {
          DeploymentCircuitBreaker: { Enable: true, Rollback: true },
          MinimumHealthyPercent: 0,
          MaximumPercent: 100,
        },
      });
      // Nothing scales it but the worker and the runner itself.
      expect(
        JSON.stringify(resources(t, 'AWS::ApplicationAutoScaling::ScalableTarget')),
      ).not.toContain('runnerservice');
      const runner = container('runner');
      expect(runner['Command']).toEqual(RUNNER_COMMAND);
      expect(runner['ReadonlyRootFilesystem']).toBe(true);
      expect(runner['MountPoints']).toEqual([
        { ContainerPath: '/tmp', ReadOnly: false, SourceVolume: 'tmp' },
      ]);
      // Fargate creates each bind mount owned by root (0755) unless the image declares its path
      // a VOLUME; the runner runs unprivileged, so it could not write /tmp and Chromium would
      // not start (as on 2026-10-25: EACCES on mkdtemp). The runner image declares every
      // mount and owns it.
      const stage = runnerImageStage();
      for (const mount of runner['MountPoints'] as { ContainerPath: string }[]) {
        expect(stage.volumes).toContain(mount.ContainerPath);
        expect(stage.owned).toContain(mount.ContainerPath);
      }
      // The runner image repository's, not the application's.
      expect(JSON.stringify(runner['Image'])).toMatch(/OutputFnGetAttRunner/);
      expect(JSON.stringify(runner['Image'])).not.toMatch(/OutputFnGetAttApp/);
      expect(JSON.stringify(runner['Image'])).toContain(`:${target.imageTag}"`);
      const env = Object.fromEntries(
        (runner['Environment'] as { Name: string; Value: unknown }[]).map((entry) => [
          entry.Name,
          entry.Value,
        ]),
      );
      expect(Object.keys(env)).toEqual(
        Object.keys(containerEnvironment('runner', 'postgres://', ANY_RESOURCES)),
      );
      expect(env).toMatchObject({
        BROWSER_RUNNER_LAUNCH: 'ecs',
        BROWSER_RUNNER_CLUSTER: `listora-${environment}`,
        BROWSER_RUNNER_SERVICE: RUNNER_SERVICE_NAME,
        STORAGE_DRIVER: 's3',
      });
      expect(JSON.stringify(env['TOKEN_KMS_KEY_ID'])).toContain('TokenKey');
      const secrets = runner['Secrets'] as { Name: string }[];
      expect(secrets.map((secret) => secret.Name)).toEqual(['PGPASSWORD']);
      t.hasResourceProperties('AWS::Logs::LogGroup', {
        LogGroupName: `/listora/${environment}/runner`,
        RetentionInDays: settings.logRetention,
      });
    });

    it('runs api and worker from the deployed image tag, with a read-only root file system', () => {
      for (const [service, command] of [
        ['api', ['node', 'apps/api/src/main.ts']],
        ['worker', ['node', 'apps/worker/src/main.ts']],
      ] as const) {
        const definition = container(service);
        expect(definition['Command']).toEqual(command);
        expect(definition['ReadonlyRootFilesystem']).toBe(true);
        expect(definition['Essential']).toBe(true);
        expect(JSON.stringify(definition['Image'])).toContain(`:${target.imageTag}"`);
      }
    });

    it('gives the database URL no password; PGPASSWORD comes from the RDS secret', () => {
      for (const service of SERVICE_NAMES) {
        const definition = container(service);
        const env = definition['Environment'] as { Name: string; Value: unknown }[];
        const url = JSON.stringify(env.find((entry) => entry.Name === 'DATABASE_URL')?.Value);
        expect(url).toContain('postgres://listora@');
        expect(url).toContain('/listora?sslmode=verify-full');
        const secrets = definition['Secrets'] as { Name: string; ValueFrom: unknown }[];
        expect(JSON.stringify(secrets.find((s) => s.Name === 'PGPASSWORD')?.ValueFrom)).toContain(
          ':password::',
        );
        expect(secrets.map((secret) => secret.Name)).toEqual(containerSecretNames(service));
        expect(env.map((entry) => entry.Name)).toEqual(
          Object.keys(
            containerEnvironment(service, 'postgres://', {
              ...ANY_RESOURCES,
              ...(dns === undefined
                ? {}
                : { saleEmail: { inboundDomain: '', queueUrl: '', bucket: '', region: '' } }),
              ownerAlerts: {
                environment: '',
                ...(target.alarmEmail === undefined ? {} : { email: { from: '', to: '' } }),
              },
              signIn: signInResources(
                settings.signIn,
                settings.signIn.via === 'owner-pool'
                  ? {
                      userPoolId: '',
                      clientIds: [''],
                      ownerEmail: '',
                      ...(site === undefined ? {} : { webClientIds: [''] }),
                    }
                  : undefined,
              ),
              ...(site === undefined ? {} : { webOrigins: [site] }),
            }),
          ),
        );
        // Nothing secret-looking travels as plain environment (a KMS key's id is not a secret).
        for (const { Name } of env) expect(Name).not.toMatch(/PASSWORD|SECRET|KEY(?!_ID$)/);
        expect(JSON.stringify(env.find((entry) => entry.Name === 'TOKEN_KMS_KEY_ID'))).toContain(
          'TokenKey',
        );
      }
    });

    it('gives api and worker the sale email queue and bucket where mail is received, else none', () => {
      for (const service of SERVICE_NAMES) {
        const env = Object.fromEntries(
          (container(service)['Environment'] as { Name: string; Value: unknown }[]).map((entry) => [
            entry.Name,
            entry.Value,
          ]),
        );
        if (dns === undefined) {
          expect(env['EMAIL_INGEST']).toBe('off');
        } else {
          expect(env).toMatchObject({
            EMAIL_INGEST: 'ses',
            EMAIL_INBOUND_DOMAIN: `in.${dns.domain}`,
            EMAIL_SES_REGION: target.region,
          });
          expect(JSON.stringify(env['EMAIL_SES_QUEUE_URL'])).toContain('SaleEmailQueue');
          expect(JSON.stringify(env['EMAIL_SES_BUCKET'])).toContain('InboundMail');
        }
      }
    });

    it('gives api and worker the photo bucket and CDN and the Anthropic provider', () => {
      for (const service of SERVICE_NAMES) {
        const env = Object.fromEntries(
          (container(service)['Environment'] as { Name: string; Value: unknown }[]).map((entry) => [
            entry.Name,
            entry.Value,
          ]),
        );
        expect(env).toMatchObject({
          AI_PROVIDER: 'anthropic',
          STORAGE_DRIVER: 's3',
          STORAGE_S3_REGION: target.region,
        });
        expect(JSON.stringify(env['STORAGE_S3_BUCKET'])).toContain('RefPhotos');
        // photos.<domain> with a domain, else the distribution's own name.
        if (dns === undefined) {
          expect(JSON.stringify(env['STORAGE_PUBLIC_BASE_URL'])).toContain('https://');
          expect(JSON.stringify(env['STORAGE_PUBLIC_BASE_URL'])).toContain('PhotoCdn');
        } else {
          expect(env['STORAGE_PUBLIC_BASE_URL']).toBe(`https://photos.${dns.domain}`);
        }
        expect(containerSecretNames(service)).toContain('ANTHROPIC_API_KEY');
      }
    });

    it('lets the worker email the owner from the alert sender only, where alarms are emailed', () => {
      const worker = Object.fromEntries(
        (container('worker')['Environment'] as { Name: string; Value: unknown }[]).map((entry) => [
          entry.Name,
          entry.Value,
        ]),
      );
      const sends = statements(t).filter((statement) =>
        asList(statement['Action']).includes('ses:SendEmail'),
      );
      if (target.alarmEmail === undefined) {
        expect(worker).toMatchObject({ OWNER_ALERTS: 'log', OWNER_ALERT_ENV: environment });
        expect(sends).toEqual([]);
        return;
      }
      const sender = alertSender(target);
      expect(worker).toMatchObject({
        OWNER_ALERTS: 'ses',
        OWNER_ALERT_ENV: environment,
        OWNER_ALERT_FROM: sender.address,
        OWNER_ALERT_TO: target.alarmEmail,
      });
      expect(sends).toHaveLength(1);
      expect(sends[0]).toMatchObject({
        Effect: 'Allow',
        Condition: { StringEquals: { 'ses:FromAddress': sender.address } },
      });
    });

    it('signs in with the user pool where there is one, and never with the dev driver there', () => {
      const env = (name: string) =>
        Object.fromEntries(
          (container(name)['Environment'] as { Name: string; Value: unknown }[]).map((entry) => [
            entry.Name,
            JSON.stringify(entry.Value),
          ]),
        );
      const api = env('api');
      const worker = env('worker');
      const cognitoGrant = statements(t).filter((statement) =>
        asList(statement['Action']).some((action) => String(action).startsWith('cognito-idp:')),
      );
      if (settings.signIn.via === 'owner-pool') {
        expect(api['AUTH_DRIVER']).toBe('"cognito"');
        expect(api['COGNITO_USER_POOL_ID']).toContain('UserPool');
        expect(api['COGNITO_CLIENT_IDS']).toContain('IPhoneApp');
        // The web app's client is accepted only where the website is hosted, and is then named
        // apart as the web's, so a browser's token is refused what only a device may do.
        expect(api['COGNITO_CLIENT_IDS']?.includes('WebApp')).toBe(site !== undefined);
        if (site === undefined) {
          expect(api).not.toHaveProperty('COGNITO_WEB_CLIENT_IDS');
        } else {
          expect(api['COGNITO_WEB_CLIENT_IDS']).toContain('WebApp');
          expect(api['COGNITO_WEB_CLIENT_IDS']).not.toContain('IPhoneApp');
        }
        expect(worker).not.toHaveProperty('COGNITO_WEB_CLIENT_IDS');
        expect(worker['COGNITO_USER_POOL_ID']).toBe(api['COGNITO_USER_POOL_ID']);
        // Invite-only sign-up, with the deploy's owner (docs/features/invites.md).
        expect(api['SIGN_UP']).toBe('"invite"');
        expect(api['SIGN_UP_OWNER_EMAIL']).toBe(JSON.stringify(target.ownerEmail));
        expect(api['INVITE_EMAIL_VERIFICATION']).toBe(
          JSON.stringify(settings.signIn.inviteEmailVerification),
        );
        // The API manages invitees' users and the worker deletes deleted accounts' users, on
        // this pool only. A combined task's one role holds both.
        const separate = settings.services.layout === 'separate';
        expect(cognitoGrant).toHaveLength(separate ? 2 : 1);
        expect(new Set(cognitoGrant.flatMap((grant) => asList(grant['Action'])))).toEqual(
          new Set([
            'cognito-idp:AdminCreateUser',
            'cognito-idp:AdminDeleteUser',
            'cognito-idp:AdminDisableUser',
            'cognito-idp:AdminEnableUser',
            'cognito-idp:AdminGetUser',
            'cognito-idp:AdminUserGlobalSignOut',
          ]),
        );
        for (const grant of cognitoGrant) {
          expect(grant['Effect']).toBe('Allow');
          expect(JSON.stringify(grant['Resource'])).toContain('UserPool');
        }
        // Invitees' addresses as SES identities, and nothing else at SES but the owner alerts.
        const sesGrant = statements(t).filter((statement) =>
          asList(statement['Action']).some(
            (action) => String(action).startsWith('ses:') && action !== 'ses:SendEmail',
          ),
        );
        if (settings.signIn.inviteEmailVerification === 'ses') {
          expect(sesGrant).toHaveLength(1);
          expect(sesGrant[0]).toMatchObject({
            Effect: 'Allow',
            Action: ['ses:CreateEmailIdentity', 'ses:DeleteEmailIdentity', 'ses:GetEmailIdentity'],
          });
          expect(JSON.stringify(sesGrant[0]?.['Resource'])).toContain(':identity/*@*');
        } else {
          expect(sesGrant).toEqual([]);
        }
      } else {
        expect(api['AUTH_DRIVER']).toBe('"dev"');
        expect(api).not.toHaveProperty('COGNITO_USER_POOL_ID');
        expect(worker).not.toHaveProperty('COGNITO_USER_POOL_ID');
        expect(cognitoGrant).toEqual([]);
      }
    });

    it("answers the website's exact origin across origins, and no page where there is none", () => {
      const env = (name: string) =>
        Object.fromEntries(
          (container(name)['Environment'] as { Name: string; Value: unknown }[]).map((entry) => [
            entry.Name,
            entry.Value,
          ]),
        );
      if (site === undefined) {
        // No key at all: the API behaves exactly as before there was a website.
        expect(env('api')).not.toHaveProperty('WEB_ORIGINS');
      } else {
        expect(env('api')['WEB_ORIGINS']).toBe(site);
      }
      // Only the API answers pages.
      expect(env('worker')).not.toHaveProperty('WEB_ORIGINS');
      expect(JSON.stringify(container('runner'))).not.toContain('WEB_ORIGINS');
    });

    it('runs tasks where the task egress places them, with rollback on failed deploys', () => {
      const publicIp = settings.network.taskEgress.via === 'public-ip';
      // A deploy keeps the old tasks serving until the new ones are healthy.
      const minimumHealthy = 100;
      for (const service of appServices()) {
        // Autoscaling owns the task count; a template count would reset it on every deploy.
        expect(service.Properties?.['DesiredCount']).toBeUndefined();
        expect(service.Properties).toMatchObject({
          LaunchType: 'FARGATE',
          NetworkConfiguration: {
            AwsvpcConfiguration: { AssignPublicIp: publicIp ? 'ENABLED' : 'DISABLED' },
          },
          DeploymentConfiguration: {
            DeploymentCircuitBreaker: { Enable: true, Rollback: true },
            MinimumHealthyPercent: minimumHealthy,
            MaximumPercent: 200,
          },
        });
        const subnets = JSON.stringify(
          (service.Properties?.['NetworkConfiguration'] as Record<string, Record<string, unknown>>)[
            'AwsvpcConfiguration'
          ]?.['Subnets'],
        );
        expect(subnets).toContain(publicIp ? 'RefVpcpublicSubnet' : 'RefVpcappSubnet');
        expect(subnets).not.toContain(publicIp ? 'Vpcapp' : 'Vpcpublic');
      }
      for (const { name, size } of expectedServices) {
        t.hasResourceProperties('AWS::ApplicationAutoScaling::ScalableTarget', {
          MinCapacity: size.minTasks,
          MaxCapacity: size.maxTasks,
          ResourceId: {
            'Fn::Join': [
              '',
              Match.arrayWith([
                { 'Fn::GetAtt': [Match.stringLikeRegexp(`^${name}service`), 'Name'] },
              ]),
            ],
          },
        });
      }
      // A scaling policy only where the range leaves room to scale.
      t.resourceCountIs(
        'AWS::ApplicationAutoScaling::ScalingPolicy',
        expectedServices.filter(({ size }) => size.maxTasks > size.minTasks).length,
      );
    });

    it('keeps service logs for the environment retention', () => {
      for (const service of ['api', 'worker', 'runner']) {
        t.hasResourceProperties('AWS::Logs::LogGroup', {
          LogGroupName: `/listora/${environment}/${service}`,
          RetentionInDays: settings.logRetention,
        });
      }
    });

    it('grants each task role only its designed resources (least privilege)', () => {
      const policies = t.findResources('AWS::IAM::Policy');
      const policyOf = (prefix: string) => {
        const found = Object.entries(policies).find(([id]) => id.startsWith(prefix));
        if (found === undefined) throw new Error(`no policy ${prefix}`);
        return JSON.stringify(found[1]);
      };
      // The purposes the token vault seals with (@listora/connections), copied in the stack.
      expect(CREDENTIAL_PURPOSES).toEqual(VAULT_PURPOSES);
      const tokens = { 'kms:EncryptionContext:purpose': CREDENTIAL_PURPOSES.tokens };
      const sessions = { 'kms:EncryptionContext:purpose': CREDENTIAL_PURPOSES.session };
      for (const { name, containers } of expectedServices) {
        const policy = policyOf(`${name}taskTaskRole`);
        expect(policy).toContain('Photos');
        // Raw sale email, and starting the browser runner, only for a task that runs the worker.
        expect(policy.includes('InboundMail')).toBe(containers.includes('worker'));
        if (containers.includes('worker')) {
          expect(policy).toContain('/inbound/*');
          expect(policy).toContain('s3:DeleteObject*');
        }
        // Reading the sale email queue: the worker, and only where mail is received.
        expect(policy.includes('sqs:ReceiveMessage')).toBe(
          containers.includes('worker') && dns !== undefined,
        );
        expect(policy.includes('ecs:UpdateService')).toBe(containers.includes('worker'));
        // Dropping the photo CDN's copies of moved package photos: the worker only.
        expect(policy.includes('cloudfront:CreateInvalidation')).toBe(
          containers.includes('worker'),
        );
        // Every task seals; only the worker opens marketplace tokens, and never a browser session
        // (only the runner opens those).
        expect(policy).toContain('"Action":"kms:GenerateDataKey"');
        if (containers.includes('worker')) {
          expect(policy).toContain(
            JSON.stringify({
              Action: 'kms:Decrypt',
              Condition: { StringEquals: tokens },
            }).slice(1, -1),
          );
        } else {
          expect(policy).not.toContain('kms:Decrypt');
        }
        expect(policy).not.toContain('kms:*');
        expect(policy).not.toContain('secretsmanager');
      }
      const runner = policyOf('runnertaskTaskRole');
      expect(runner).toContain(
        JSON.stringify({
          Action: ['kms:Decrypt', 'kms:GenerateDataKey'],
          Condition: { StringEquals: sessions },
        }).slice(1, -1),
      );
      expect(runner).toContain('/automation/*');
      expect(runner).toContain('"s3:PutObject"');
      expect(runner).not.toContain('s3:GetObject');
      expect(runner).not.toContain('s3:DeleteObject');
      expect(runner).not.toContain('InboundMail');
      expect(runner).toContain('ecs:UpdateService');

      for (const statement of statements(t)) {
        expect(asList(statement['Action'])).not.toContain('*');
        if (statement['Resource'] === '*') {
          // ECR login is the one action AWS defines without resource-level permissions.
          expect(statement['Action']).toBe('ecr:GetAuthorizationToken');
        }
      }
    });

    if (dns !== undefined) {
      it('serves the API at https://api.<domain> only, with a certificate validated in DNS', () => {
        t.hasResourceProperties('AWS::CertificateManager::Certificate', {
          DomainName: `api.${dns.domain}`,
          ValidationMethod: 'DNS',
        });
        t.hasResourceProperties('AWS::Route53::RecordSet', {
          Name: `api.${dns.domain}.`,
          Type: 'A',
        });
        // The iOS Prod configuration's API_BASE_URL is personal's ApiUrl (infra/README.md).
        t.hasOutput('ApiUrl', { Value: `https://api.${dns.domain}` });
      });
    } else {
      it('serves the API at its default execute-api URL, with no DNS resource', () => {
        t.resourceCountIs('AWS::CertificateManager::Certificate', 0);
        t.resourceCountIs('AWS::Route53::RecordSet', 0);
        t.resourceCountIs('AWS::ApiGatewayV2::DomainName', 0);
        t.resourceCountIs('AWS::ApiGatewayV2::ApiMapping', 0);
        t.hasResourceProperties('AWS::ApiGatewayV2::Api', { DisableExecuteApiEndpoint: false });
        // https://<api id>.execute-api.<region>.amazonaws.com, which AWS serves over TLS.
        const [httpApiId] = Object.keys(t.findResources('AWS::ApiGatewayV2::Api'));
        t.hasOutput('ApiUrl', { Value: { 'Fn::GetAtt': [httpApiId, 'ApiEndpoint'] } });
      });
    }

    if (settings.ingress.via === 'load-balancer') {
      it('serves the API through the load balancer over HTTPS only, checked on /health/live', () => {
        t.hasResourceProperties('AWS::ElasticLoadBalancingV2::Listener', {
          Port: 443,
          Protocol: 'HTTPS',
          SslPolicy: 'ELBSecurityPolicy-TLS13-1-2-2021-06',
        });
        t.hasResourceProperties('AWS::ElasticLoadBalancingV2::Listener', {
          Port: 80,
          DefaultActions: [
            Match.objectLike({
              Type: 'redirect',
              RedirectConfig: Match.objectLike({ Port: '443', Protocol: 'HTTPS' }),
            }),
          ],
        });
        t.hasResourceProperties('AWS::ElasticLoadBalancingV2::TargetGroup', {
          Port: 3000,
          HealthCheckPath: '/health/live',
          Matcher: { HttpCode: '200' },
        });
        t.hasResourceProperties('AWS::ElasticLoadBalancingV2::LoadBalancer', {
          Scheme: 'internet-facing',
          LoadBalancerAttributes: Match.arrayWith([
            { Key: 'routing.http.drop_invalid_header_fields.enabled', Value: 'true' },
          ]),
        });
        const attributes = JSON.stringify(
          resources(t, 'AWS::ElasticLoadBalancingV2::LoadBalancer')[0]?.Properties,
        );
        expect(attributes.includes('{"Key":"deletion_protection.enabled","Value":"true"}')).toBe(
          settings.protectData,
        );
        t.resourceCountIs('AWS::ApiGatewayV2::Api', 0);
        // The load balancer checks the API, so the container defines no check of its own.
        expect(container('api')['HealthCheck']).toBeUndefined();
      });
    } else {
      const { disableDefaultEndpoint } = settings.ingress;
      it('serves the API through an HTTP API and a VPC link, with no other endpoint', () => {
        t.resourceCountIs('AWS::ElasticLoadBalancingV2::LoadBalancer', 0);
        t.resourceCountIs('AWS::ApiGatewayV2::Api', 1);
        t.hasResourceProperties('AWS::ApiGatewayV2::Api', { ProtocolType: 'HTTP' });
        if (dns !== undefined) {
          // The execute-api URL stays on next to the custom domain unless disabled on its own.
          t.hasResourceProperties('AWS::ApiGatewayV2::Api', {
            DisableExecuteApiEndpoint: disableDefaultEndpoint,
          });
          t.hasResourceProperties('AWS::ApiGatewayV2::DomainName', {
            DomainName: `api.${dns.domain}`,
            DomainNameConfigurations: [
              Match.objectLike({ EndpointType: 'REGIONAL', SecurityPolicy: 'TLS_1_2' }),
            ],
          });
          t.hasResourceProperties('AWS::ApiGatewayV2::ApiMapping', { Stage: Match.anyValue() });
        }
        // Every path and method goes to the API tasks, through the VPC link.
        t.hasResourceProperties('AWS::ApiGatewayV2::Route', { RouteKey: '$default' });
        t.resourceCountIs('AWS::ApiGatewayV2::Route', 1);
        t.hasResourceProperties('AWS::ApiGatewayV2::Integration', {
          IntegrationType: 'HTTP_PROXY',
          ConnectionType: 'VPC_LINK',
          IntegrationMethod: 'ANY',
          IntegrationUri: { 'Fn::GetAtt': [Match.stringLikeRegexp('CloudmapService'), 'Arn'] },
        });
        t.hasResourceProperties('AWS::ApiGatewayV2::VpcLink', {
          SecurityGroupIds: [
            {
              'Fn::GetStackOutput': Match.objectLike({
                OutputName: Match.stringLikeRegexp('VpcLinkSecurityGroup'),
              }),
            },
          ],
        });
        // The $default stage serves at the root (no stage prefix in paths), throttled.
        t.hasResourceProperties('AWS::ApiGatewayV2::Stage', {
          StageName: '$default',
          AutoDeploy: true,
          DefaultRouteSettings: {
            ThrottlingRateLimit: HTTP_API_THROTTLE.rateLimit,
            ThrottlingBurstLimit: HTTP_API_THROTTLE.burstLimit,
          },
        });
      });

      it('registers the API container in Cloud Map and has ECS check its /health/live', () => {
        // SRV records carry the port; ECS keeps the registrations to healthy tasks.
        t.hasResourceProperties('AWS::ServiceDiscovery::Service', {
          Name: 'api',
          DnsConfig: Match.objectLike({ DnsRecords: [{ TTL: 10, Type: 'SRV' }] }),
          HealthCheckCustomConfig: { FailureThreshold: 1 },
        });
        t.hasResourceProperties('AWS::ECS::Service', {
          ServiceRegistries: [Match.objectLike({ ContainerName: 'api', ContainerPort: 3000 })],
        });
        const check = container('api')['HealthCheck'] as Record<string, unknown>;
        const command = check['Command'] as string[];
        expect(command.slice(0, 3)).toEqual(['CMD', 'node', '-e']);
        expect(command[3]).toContain("fetch('http://127.0.0.1:3000/health/live')");
        expect(check).toMatchObject({ Interval: 15, Timeout: 5, Retries: 3, StartPeriod: 30 });
        expect(container('worker')['HealthCheck']).toBeUndefined();
      });
    }
  });

  describe('migrate', () => {
    const t = template(shape, 'migrate');
    const names = migrateTaskNames(environment);
    const definition = () => {
      const [task] = resources(t, 'AWS::ECS::TaskDefinition');
      expect(task?.Properties?.['Family']).toBe(names.family);
      return (task?.Properties?.['ContainerDefinitions'] as Record<string, unknown>[])[0] ?? {};
    };

    it('defines the migration task under fixed names, with its own cluster and log group', () => {
      t.resourceCountIs('AWS::ECS::TaskDefinition', 1);
      t.hasResourceProperties('AWS::ECS::Cluster', { ClusterName: names.cluster });
      t.hasResourceProperties('AWS::Logs::LogGroup', {
        LogGroupName: names.logGroup,
        RetentionInDays: settings.logRetention,
      });
      for (const roleName of [names.taskRole, names.executionRole]) {
        t.hasResourceProperties('AWS::IAM::Role', {
          RoleName: roleName,
          AssumeRolePolicyDocument: {
            Statement: [Match.objectLike({ Principal: { Service: 'ecs-tasks.amazonaws.com' } })],
          },
        });
      }
      t.hasOutput(MIGRATE_OUTPUTS.subnetIds, Match.anyValue());
      t.hasOutput(MIGRATE_OUTPUTS.securityGroupId, Match.anyValue());
    });

    it('starts the migration task where the services run (task subnets, public IP or not)', () => {
      const publicIp = settings.network.taskEgress.via === 'public-ip';
      t.hasOutput(MIGRATE_OUTPUTS.assignPublicIp, { Value: publicIp ? 'ENABLED' : 'DISABLED' });
      const subnets = JSON.stringify(t.findOutputs(MIGRATE_OUTPUTS.subnetIds));
      expect(subnets).toContain(publicIp ? 'RefVpcpublicSubnet' : 'RefVpcappSubnet');
      expect(subnets).not.toContain(publicIp ? 'Vpcapp' : 'Vpcpublic');
    });

    it('runs the migrate CLI from the deployed image with the worker database access', () => {
      const container = definition();
      expect(container['Command']).toEqual(MIGRATE_COMMAND);
      expect(container['ReadonlyRootFilesystem']).toBe(true);
      expect(JSON.stringify(container['Image'])).toContain(`:${target.imageTag}"`);
      const env = container['Environment'] as { Name: string; Value: unknown }[];
      expect(env.map((entry) => entry.Name)).toEqual(
        Object.keys(containerEnvironment('migrate', 'postgres://')),
      );
      expect(JSON.stringify(env.find((entry) => entry.Name === 'DATABASE_URL')?.Value)).toContain(
        'postgres://listora@',
      );
      const secrets = container['Secrets'] as { Name: string; ValueFrom: unknown }[];
      expect(secrets.map((secret) => secret.Name)).toEqual(['PGPASSWORD']);
      expect(JSON.stringify(secrets[0]?.ValueFrom)).toContain(':password::');
    });

    it('gives the task role no permissions and the execution role only what starts the task', () => {
      const policies = Object.entries(t.findResources('AWS::IAM::Policy'));
      expect(policies.map(([id]) => id)).toEqual([
        expect.stringMatching(/^ExecutionRoleDefaultPolicy/) as unknown,
      ]);
      const actions = statements(t).flatMap((statement) => asList(statement['Action']));
      expect([...new Set(actions)].sort()).toEqual(
        [
          'ecr:BatchCheckLayerAvailability',
          'ecr:BatchGetImage',
          'ecr:GetAuthorizationToken',
          'ecr:GetDownloadUrlForLayer',
          'logs:CreateLogStream',
          'logs:PutLogEvents',
          'secretsmanager:DescribeSecret',
          'secretsmanager:GetSecretValue',
        ].sort(),
      );
      for (const statement of statements(t)) {
        if (statement['Resource'] === '*') {
          expect(statement['Action']).toBe('ecr:GetAuthorizationToken');
        }
      }
    });
  });

  describe('observability', () => {
    const t = template(shape, 'observability');

    const alarmNamed = (name: string) => {
      const found = resources(t, 'AWS::CloudWatch::Alarm').find(
        (alarm) => alarm.Properties?.['AlarmName'] === `listora-${environment}-${name}`,
      );
      if (found === undefined) throw new Error(`no ${name} alarm`);
      return found.Properties ?? {};
    };
    const serviceNames = settings.services.layout === 'separate' ? ['api', 'worker'] : ['app'];
    const ruleNamed = (name: string) => {
      const found = resources(t, 'AWS::Events::Rule').find(
        (rule) => rule.Properties?.['Name'] === `listora-${environment}-${name}`,
      );
      if (found === undefined) throw new Error(`no ${name} rule`);
      return found;
    };

    it('defines the baseline and trust alarms, notifying the topic on alarm and recovery', () => {
      const alarms = resources(t, 'AWS::CloudWatch::Alarm');
      const names = alarms.map((alarm) => alarm.Properties?.['AlarmName']);
      const endpointAlarms =
        settings.ingress.via === 'load-balancer'
          ? ['api-5xx', 'load-balancer-5xx', 'api-unhealthy-tasks', 'api-latency-p95']
          : ['api-5xx', 'api-latency-p95'];
      expect(names).toEqual(
        [
          ...endpointAlarms,
          ...serviceNames.flatMap((name) => [
            `${name}-running-tasks`,
            `${name}-cpu`,
            `${name}-memory`,
          ]),
          'worker-heartbeat',
          'operation-unverified',
          'delist-failed',
          'ai-daily-cost',
          'connection-needs-relink',
          'sale-checks-unhealthy',
          'deletion-overdue',
          ...ALARMED_MARKETPLACES.map((marketplace) => `delist-latency-${marketplace}`),
          ...ALARMED_MARKETPLACES.map((marketplace) => `verified-success-${marketplace}`),
          'database-cpu',
          'database-free-storage',
          'database-free-memory',
        ].map((name) => `listora-${environment}-${name}`),
      );
      for (const alarm of alarms) {
        expect(alarm.Properties?.['AlarmActions']).toEqual([
          { Ref: expect.stringMatching(/^Alarms/) as unknown },
        ]);
        expect(alarm.Properties?.['OKActions']).toEqual(alarm.Properties?.['AlarmActions']);
      }
      // The alert function is the topic's only subscriber, where there is an alarm email.
      t.resourceCountIs('AWS::SNS::Subscription', target.alarmEmail === undefined ? 0 : 1);
    });

    if (environment === 'personal') {
      it('has the alarm count docs/features/costs.md prices', () => {
        // Thirteen beyond the always-free ten standard alarms, at $0.10 each a month.
        const count = resources(t, 'AWS::CloudWatch::Alarm').length;
        expect(count).toBe(23);
        const costs = readFileSync(
          new URL('../../docs/features/costs.md', import.meta.url),
          'utf8',
        );
        expect(costs).toContain(`| ${String(count)} standard alarms;`);
      });
    }

    if (settings.ingress.via === 'http-api') {
      it('alarms on server errors of the HTTP API', () => {
        // One user sends few requests: any server error counts, in 2 of 3 periods.
        expect(alarmNamed('api-5xx')).toMatchObject({
          Namespace: 'AWS/ApiGateway',
          MetricName: '5xx',
          Statistic: 'Sum',
          Period: 300,
          Threshold: 1,
          ComparisonOperator: 'GreaterThanOrEqualToThreshold',
          EvaluationPeriods: 3,
          DatapointsToAlarm: 2,
        });
      });
    }

    it("alarms on the API's own p95 response time, which leaves the long polls out", () => {
      // Not the gateway's or the load balancer's latency: those count the phone's 20-second
      // wait for work, which kept the alarm firing (docs/features/alerts.md).
      expect(alarmNamed('api-latency-p95')).toMatchObject({
        Namespace: 'Listora',
        MetricName: 'ApiResponseTime',
        ExtendedStatistic: 'p95',
        Threshold: 2000,
        ComparisonOperator: 'GreaterThanThreshold',
        EvaluationPeriods: 3,
      });
      expect(alarmNamed('api-latency-p95')).not.toHaveProperty('Dimensions');
    });

    it('alarms when a service, the worker included, runs fewer tasks than it should', () => {
      for (const name of serviceNames) {
        const alarm = alarmNamed(`${name}-running-tasks`);
        expect(alarm).toMatchObject({
          EvaluationPeriods: 3,
          // No data is exactly the failure this alarm exists for.
          TreatMissingData: 'breaching',
        });
        if (settings.containerInsights) {
          expect(alarm).toMatchObject({
            Threshold: 1,
            ComparisonOperator: 'GreaterThanOrEqualToThreshold',
          });
          const queries = alarm['Metrics'] as Record<string, unknown>[];
          expect(queries.find((query) => query['Id'] === 'expr_1')).toMatchObject({
            Expression: 'desired - running',
            ReturnData: true,
          });
          for (const [id, metricName, stat] of [
            ['desired', 'DesiredTaskCount', 'Maximum'],
            ['running', 'RunningTaskCount', 'Minimum'],
          ] as const) {
            const query = queries.find((candidate) => candidate['Id'] === id);
            expect(query).toMatchObject({
              ReturnData: false,
              MetricStat: {
                Metric: { Namespace: 'ECS/ContainerInsights', MetricName: metricName },
                Period: 60,
                Stat: stat,
              },
            });
            const dimensions = JSON.stringify(query?.['MetricStat']);
            expect(dimensions).toContain('"Name":"ClusterName"');
            expect(dimensions).toContain('"Name":"ServiceName"');
            expect(dimensions).toContain(`PublishOutputFnGetAtt${name}service`);
          }
        } else {
          const size =
            settings.services.layout === 'separate'
              ? settings.services[name === 'api' ? 'api' : 'worker']
              : settings.services.app;
          // ECS reports a service's CPU every minute from each running task.
          expect(alarm).toMatchObject({
            Namespace: 'AWS/ECS',
            MetricName: 'CPUUtilization',
            Statistic: 'SampleCount',
            Period: 60,
            Threshold: size.minTasks,
            ComparisonOperator: 'LessThanThreshold',
          });
          expect(JSON.stringify(alarm['Dimensions'])).toContain(
            `PublishOutputFnGetAtt${name}service`,
          );
        }
      }
    });

    it('alarms on the trust metrics the worker publishes, with dimensions it publishes', () => {
      const expected = {
        'operation-unverified': ['OldestUnverifiedOperationAge', 'Maximum', 1800],
        'delist-failed': ['DelistFailed', 'Sum', 1],
        'ai-daily-cost': ['AiDailyCostUsd', 'Maximum', settings.aiDailyCostAlarmUsd],
        'connection-needs-relink': ['ConnectionsNeedingRelink', 'Maximum', 1],
        'sale-checks-unhealthy': ['UnhealthySaleChecks', 'Maximum', 1],
        'deletion-overdue': ['OverdueDeletions', 'Maximum', 1],
      } as const;
      for (const [name, [metricName, statistic, threshold]] of Object.entries(expected)) {
        const alarm = alarmNamed(name);
        expect(alarm).toMatchObject({
          Namespace: METRIC_NAMESPACE,
          MetricName: metricName,
          Statistic: statistic,
          Period: 300,
          Threshold: threshold,
          ComparisonOperator: 'GreaterThanOrEqualToThreshold',
          EvaluationPeriods: 1,
          // The worker publishes nothing while it is down; running-tasks covers that.
          TreatMissingData: 'notBreaching',
        });
        // The alarm reads the metric without dimensions, so the worker must publish that set.
        expect(alarm['Dimensions']).toBeUndefined();
        expect(TRUST_METRICS[metricName].dimensionSets).toContainEqual([]);
      }
      expect(String(alarmNamed('ai-daily-cost')['AlarmDescription'])).toContain('$0.80');
    });

    it('alarms per marketplace on p95 delist latency and the verified-success rate', () => {
      expect(Object.keys(settings.delistLatencyAlarmMinutes)).toEqual([...ALARMED_MARKETPLACES]);
      // Vinted is assisted only: the seller delists it, so it has no alarms yet.
      expect(MARKETPLACES.filter((marketplace) => marketplace !== 'vinted')).toEqual([
        ...ALARMED_MARKETPLACES,
      ]);
      expect(settings.delistLatencyAlarmMinutes).toEqual({
        ebay: 10,
        depop: 13 * 60,
        poshmark: 13 * 60,
        mercari: 13 * 60,
      });
      for (const marketplace of ALARMED_MARKETPLACES) {
        const dimensions = [{ Name: 'Marketplace', Value: marketplace }];
        expect(alarmNamed(`delist-latency-${marketplace}`)).toEqual(
          expect.objectContaining({
            Namespace: METRIC_NAMESPACE,
            MetricName: 'DelistLatency',
            ExtendedStatistic: 'p95',
            Dimensions: dimensions,
            Period: 3600,
            // DelistLatency is in milliseconds.
            Threshold: settings.delistLatencyAlarmMinutes[marketplace] * 60_000,
            ComparisonOperator: 'GreaterThanThreshold',
            EvaluationPeriods: 1,
            TreatMissingData: 'notBreaching',
          }),
        );
        expect(alarmNamed(`verified-success-${marketplace}`)).toEqual(
          expect.objectContaining({
            Namespace: METRIC_NAMESPACE,
            MetricName: 'VerifiedSuccess',
            Statistic: 'Average',
            Dimensions: dimensions,
            Period: 86_400,
            Threshold: 0.9,
            ComparisonOperator: 'LessThanThreshold',
            EvaluationPeriods: 1,
            TreatMissingData: 'notBreaching',
          }),
        );
      }
      // The alarms read each metric per marketplace alone, so the worker must publish that set.
      expect(TRUST_METRICS.DelistLatency.dimensionSets).toContainEqual(['Marketplace']);
      expect(TRUST_METRICS.VerifiedSuccess.dimensionSets).toContainEqual(['Marketplace']);
      expect(String(alarmNamed('delist-latency-ebay')['AlarmDescription'])).toContain('10 minutes');
      expect(String(alarmNamed('delist-latency-mercari')['AlarmDescription'])).toContain(
        '13 hours',
      );
    });

    it('sends unplanned task stops (crash loops) to the alarm topic, not deploy stops', () => {
      const topic = { Ref: Match.stringLikeRegexp('^Alarms') };
      const rule = ruleNamed('task-stopped');
      expect(rule.Properties).toMatchObject({
        Name: `listora-${environment}-task-stopped`,
        State: 'ENABLED',
        EventPattern: {
          source: ['aws.ecs'],
          'detail-type': ['ECS Task State Change'],
          detail: {
            clusterArn: [
              {
                'Fn::GetStackOutput': expect.objectContaining({
                  StackName: `listora-${environment}-compute`,
                  OutputName: expect.stringMatching(/^PublishOutputFnGetAttCluster/) as unknown,
                }) as unknown,
              },
            ],
            group: serviceNames.map((name) => `service:${name}`),
            lastStatus: ['STOPPED'],
            stoppedReason: [{ 'anything-but': { prefix: 'Scaling activity initiated by' } }],
          },
        },
      });
      const targets = rule.Properties?.['Targets'] as Record<string, unknown>[];
      expect(targets).toHaveLength(1);
      expect(targets[0]).toMatchObject({
        Arn: { Ref: expect.stringMatching(/^Alarms/) as unknown },
      });
      expect(JSON.stringify(targets[0]?.['InputTransformer'])).toContain('$.detail.stoppedReason');
      t.hasResourceProperties('AWS::SNS::TopicPolicy', {
        PolicyDocument: {
          Statement: Match.arrayWith([
            Match.objectLike({
              Sid: 'TaskStoppedEvents',
              Effect: 'Allow',
              Action: 'sns:Publish',
              Principal: { Service: 'events.amazonaws.com' },
              Resource: topic,
              Condition: {
                ArnEquals: {
                  'aws:SourceArn': {
                    'Fn::GetAtt': [Match.stringLikeRegexp('^TaskStopped'), 'Arn'],
                  },
                },
              },
            }),
          ]),
        },
      });
    });

    it('forwards the database low-storage events, including the autoscaling ceiling', () => {
      const topic = { Ref: Match.stringLikeRegexp('^Alarms') };
      t.hasResourceProperties('AWS::RDS::EventSubscription', {
        SubscriptionName: `listora-${environment}-database-storage`,
        SnsTopicArn: topic,
        SourceType: 'db-instance',
        SourceIds: [
          {
            'Fn::GetStackOutput': Match.objectLike({
              StackName: `listora-${environment}-data`,
              OutputName: Match.stringLikeRegexp('^PublishOutputRefPostgres'),
            }),
          },
        ],
        EventCategories: ['low storage'],
        Enabled: true,
      });
      t.hasResourceProperties('AWS::SNS::TopicPolicy', {
        PolicyDocument: {
          Statement: Match.arrayWith([
            Match.objectLike({
              Sid: 'RdsStorageEvents',
              Effect: 'Allow',
              Action: 'sns:Publish',
              Principal: { Service: 'events.rds.amazonaws.com' },
              Resource: topic,
              Condition: {
                ArnEquals: {
                  'aws:SourceArn': `arn:aws:rds:${target.region}:${target.account}:es:listora-${environment}-database-storage`,
                },
              },
            }),
          ]),
        },
      });
    });

    it('alarms on free storage only once autoscaling stops keeping up', () => {
      const threshold = resources(t, 'AWS::CloudWatch::Alarm').find(
        (alarm) =>
          alarm.Properties?.['AlarmName'] === `listora-${environment}-database-free-storage`,
      )?.Properties?.['Threshold'] as number;
      // Autoscaling grows the volume below 10% free, so normal operation never gets this low.
      expect(threshold).toBeLessThan(settings.database.allocatedStorageGiB * 0.1 * 1024 ** 3);
      expect(threshold).toBeGreaterThan(0);
    });

    it('alarms when the worker stops publishing its heartbeat, whatever the cause', () => {
      expect(alarmNamed('worker-heartbeat')).toMatchObject({
        Namespace: METRIC_NAMESPACE,
        MetricName: 'OldestUnverifiedOperationAge',
        Statistic: 'SampleCount',
        Period: 300,
        Threshold: 1,
        ComparisonOperator: 'LessThanThreshold',
        EvaluationPeriods: 3,
        // A worker that is down publishes nothing: exactly what this alarm is for.
        TreatMissingData: 'breaching',
      });
      // Published every minute without dimensions, so the samples count the minutes reported.
      expect(TRUST_METRICS.OldestUnverifiedOperationAge.dimensionSets).toContainEqual([]);
    });

    it('sends every failed deploy to the alarm topic', () => {
      const stackFailed = ruleNamed('stack-failed').Properties ?? {};
      expect(stackFailed['EventPattern']).toMatchObject({
        source: ['aws.cloudformation'],
        'detail-type': ['CloudFormation Stack Status Change'],
        detail: {
          'stack-id': [
            {
              prefix: `arn:aws:cloudformation:${target.region}:${target.account}:stack/listora-${environment}-`,
            },
          ],
          'status-details': {
            status: expect.arrayContaining([
              'UPDATE_ROLLBACK_COMPLETE',
              'ROLLBACK_COMPLETE',
              'CREATE_FAILED',
            ]) as unknown,
          },
        },
      });
      expect(ruleNamed('service-deployment-failed').Properties?.['EventPattern']).toMatchObject({
        source: ['aws.ecs'],
        'detail-type': ['ECS Deployment State Change'],
        detail: { eventName: ['SERVICE_DEPLOYMENT_FAILED'] },
      });
      expect(ruleNamed('migration-failed').Properties?.['EventPattern']).toMatchObject({
        source: ['aws.ecs'],
        'detail-type': ['ECS Task State Change'],
        detail: {
          group: [`family:${migrateTaskNames(environment).family}`],
          lastStatus: ['STOPPED'],
          // Only the deploys' migration runs: an admin task that fails is not a failed deploy.
          startedBy: [{ prefix: 'deploy-' }],
          containers: { exitCode: [{ 'anything-but': [0] }] },
        },
      });
      for (const name of ['stack-failed', 'service-deployment-failed', 'migration-failed']) {
        const targets = ruleNamed(name).Properties?.['Targets'] as Record<string, unknown>[];
        expect(targets).toEqual([
          expect.objectContaining({ Arn: { Ref: expect.stringMatching(/^Alarms/) as unknown } }),
        ]);
        expect(JSON.stringify(targets[0]?.['Input'] ?? targets[0]?.['InputTransformer'])).toContain(
          'Deploy failed',
        );
      }
    });

    it("tells the alarm topic when the month's AWS cost reaches the budget, or will", () => {
      t.hasResourceProperties('AWS::Budgets::Budget', {
        Budget: {
          BudgetName: `listora-${environment}-monthly-cost`,
          BudgetType: 'COST',
          TimeUnit: 'MONTHLY',
          BudgetLimit: { Amount: settings.monthlyCostAlarmUsd, Unit: 'USD' },
        },
        NotificationsWithSubscribers: ['ACTUAL', 'FORECASTED'].map((type) => ({
          Notification: {
            NotificationType: type,
            ComparisonOperator: 'GREATER_THAN',
            Threshold: 100,
            ThresholdType: 'PERCENTAGE',
          },
          Subscribers: [
            { SubscriptionType: 'SNS', Address: { Ref: Match.stringLikeRegexp('^Alarms') } },
          ],
        })),
      });
      t.hasResourceProperties('AWS::SNS::TopicPolicy', {
        PolicyDocument: {
          Statement: Match.arrayWith([
            Match.objectLike({
              Sid: 'BudgetNotifications',
              Principal: { Service: 'budgets.amazonaws.com' },
              Condition: { StringEquals: { 'aws:SourceAccount': target.account } },
            }),
          ]),
        },
      });
    });

    it(
      'emails every alert and a weekly summary through SES when there is an alarm email',
      () => {
        const { stacks: withEmail, target: emailTarget } = synthesize(environment, {
          ...overrides,
          alarmEmail: 'ops@example.com',
        });
        const e = Template.fromStack(withEmail.observability);
        const sender =
          emailTarget.dns === undefined
            ? { address: String(emailTarget.ownerEmail), identity: String(emailTarget.ownerEmail) }
            : { address: `alerts@${emailTarget.dns.domain}`, identity: emailTarget.dns.domain };
        const env = {
          LISTORA_ENV: environment,
          ALERT_FROM: sender.address,
          ALERT_TO: 'ops@example.com',
          MARKETPLACES: ALARMED_MARKETPLACES.join(','),
          MONTHLY_COST_THRESHOLD_USD: String(settings.monthlyCostAlarmUsd),
        };
        for (const [name, handler] of [
          ['alert-email', 'index.alert'],
          ['weekly-summary', 'index.weeklySummary'],
        ] as const) {
          e.hasResourceProperties('AWS::Lambda::Function', {
            FunctionName: `listora-${environment}-${name}`,
            Handler: handler,
            Runtime: 'nodejs24.x',
            Architectures: ['arm64'],
            Environment: { Variables: Match.objectLike(env) },
          });
        }
        // Every message on the topic goes to the alert function, and no raw SNS email goes out.
        e.resourceCountIs('AWS::SNS::Subscription', 1);
        e.hasResourceProperties('AWS::SNS::Subscription', {
          Protocol: 'lambda',
          TopicArn: { Ref: Match.stringLikeRegexp('^Alarms') },
        });
        e.hasResourceProperties('AWS::Events::Rule', {
          Name: `listora-${environment}-weekly-summary`,
          ScheduleExpression: 'cron(0 14 ? * MON *)',
        });
        // Sending only from the sender, to identities of the sender and the recipient (sandbox).
        const identity = (name: string) =>
          `arn:aws:ses:${emailTarget.region}:${emailTarget.account}:identity/${name}`;
        const policies = JSON.stringify(resources(e, 'AWS::IAM::Policy'));
        expect(policies).toContain(JSON.stringify(identity(sender.identity)));
        expect(policies).toContain(JSON.stringify(identity('ops@example.com')));
        expect(policies).toContain(`"ses:FromAddress":"${sender.address}"`);
        expect(policies).not.toContain('"ses:*"');
      },
      SYNTH_TEST_TIMEOUT_MS,
    );
  });

  if (site === undefined || dns === undefined) {
    it('hosts no website unless the deploy target turns it on', () => {
      expect(target.web).toBe('off');
      expect(stacks.web).toBeUndefined();
      expect(stackList(stacks).map((stack) => stack.stackName)).not.toContain(
        `listora-${environment}-web`,
      );
    });
  } else {
    describe('web', () => {
      const t = template(shape, 'web');
      const name = `app.${dns.domain}`;
      const policies = () =>
        resources(t, 'AWS::CloudFront::ResponseHeadersPolicy').map(
          (policy) => policy.Properties?.['ResponseHeadersPolicyConfig'] as Record<string, unknown>,
        );
      const behaviors = () => {
        const [distribution] = resources(t, 'AWS::CloudFront::Distribution');
        const config = distribution?.Properties?.['DistributionConfig'] as {
          DefaultCacheBehavior: Record<string, unknown>;
          CacheBehaviors: Record<string, unknown>[];
        } & Record<string, unknown>;
        return { config, pages: config.DefaultCacheBehavior, others: config.CacheBehaviors };
      };

      it('is only a bucket, a distribution, its headers and page function, a certificate, and two DNS names', () => {
        // No role, no Lambda, no custom resource: nothing in the stack uploads or runs code.
        expect(
          Object.values(t.toJSON()['Resources'] as Record<string, Resource>)
            .map((resource) => resource.Type)
            .sort(),
        ).toEqual([
          'AWS::CertificateManager::Certificate',
          'AWS::CloudFront::Distribution',
          'AWS::CloudFront::Function',
          'AWS::CloudFront::OriginAccessControl',
          'AWS::CloudFront::ResponseHeadersPolicy',
          'AWS::CloudFront::ResponseHeadersPolicy',
          'AWS::Route53::RecordSet',
          'AWS::Route53::RecordSet',
          'AWS::S3::Bucket',
          'AWS::S3::BucketPolicy',
        ]);
        // It refers to no other stack, so it deploys on top of a running environment.
        expect(JSON.stringify(t.toJSON()['Resources'])).not.toMatch(
          /Fn::GetStackOutput|Fn::ImportValue/,
        );
      });

      it('keeps the bucket private: all public access blocked, TLS only, no ACL, no website endpoint, retained', () => {
        t.hasResource('AWS::S3::Bucket', {
          DeletionPolicy: 'Retain',
          Properties: Match.objectLike({
            PublicAccessBlockConfiguration: {
              BlockPublicAcls: true,
              BlockPublicPolicy: true,
              IgnorePublicAcls: true,
              RestrictPublicBuckets: true,
            },
            OwnershipControls: { Rules: [{ ObjectOwnership: 'BucketOwnerEnforced' }] },
            BucketEncryption: Match.objectLike({}),
          }),
        });
        const [bucket] = resources(t, 'AWS::S3::Bucket');
        for (const key of ['AccessControl', 'WebsiteConfiguration', 'CorsConfiguration']) {
          expect(bucket?.Properties).not.toHaveProperty(key);
        }
        t.hasResourceProperties('AWS::S3::BucketPolicy', {
          PolicyDocument: {
            Statement: Match.arrayWith([
              Match.objectLike({
                Effect: 'Deny',
                Condition: { Bool: { 'aws:SecureTransport': 'false' } },
              }),
            ]),
          },
        });
      });

      it('lets only its own distribution read the bucket: no open principal', () => {
        const allowed = resources(t, 'AWS::S3::BucketPolicy').flatMap((policy) =>
          (
            policy.Properties?.['PolicyDocument'] as { Statement: Record<string, unknown>[] }
          ).Statement.filter((statement) => statement['Effect'] === 'Allow'),
        );
        expect(allowed).toHaveLength(1);
        expect(allowed[0]).toMatchObject({
          // Read only, and no list: a file that does not exist answers 403.
          Action: 's3:GetObject',
          Principal: { Service: 'cloudfront.amazonaws.com' },
        });
        const condition = JSON.stringify(allowed[0]?.['Condition']);
        expect(condition).toMatch(
          /^\{"StringEquals":\{"AWS:SourceArn":.*":distribution\/",\{"Ref":"SiteCdn[0-9A-F]+"\}\]\]\}\}\}$/,
        );
        t.hasResourceProperties('AWS::CloudFront::OriginAccessControl', {
          OriginAccessControlConfig: Match.objectLike({
            OriginAccessControlOriginType: 's3',
            SigningBehavior: 'always',
            SigningProtocol: 'sigv4',
          }),
        });
        t.hasResourceProperties('AWS::CloudFront::Distribution', {
          DistributionConfig: Match.objectLike({
            Origins: [
              Match.objectLike({
                OriginAccessControlId: Match.anyValue(),
                S3OriginConfig: { OriginAccessIdentity: '' },
              }),
            ],
          }),
        });
      });

      it('serves app.<domain> over HTTPS only, to TLS 1.2 or later, read-only', () => {
        t.hasResourceProperties('AWS::CertificateManager::Certificate', {
          DomainName: name,
          ValidationMethod: 'DNS',
          DomainValidationOptions: [{ DomainName: name, HostedZoneId: dns.hostedZoneId }],
        });
        t.hasResourceProperties('AWS::CloudFront::Distribution', {
          DistributionConfig: Match.objectLike({
            Aliases: [name],
            ViewerCertificate: {
              AcmCertificateArn: { Ref: Match.stringLikeRegexp('^SiteCertificate') },
              MinimumProtocolVersion: 'TLSv1.2_2021',
              SslSupportMethod: 'sni-only',
            },
            DefaultRootObject: 'index.html',
            DefaultCacheBehavior: Match.objectLike({
              ViewerProtocolPolicy: 'redirect-to-https',
              AllowedMethods: ['GET', 'HEAD'],
              Compress: true,
            }),
            CacheBehaviors: [
              Match.objectLike({
                PathPattern: 'assets/*',
                ViewerProtocolPolicy: 'redirect-to-https',
                AllowedMethods: ['GET', 'HEAD'],
              }),
            ],
          }),
        });
        // Never the app in place of a missing file: no error page stands in for one.
        expect(behaviors().config).not.toHaveProperty('CustomErrorResponses');
        expect(
          resources(t, 'AWS::Route53::RecordSet')
            .map((record) => [record.Properties?.['Name'], record.Properties?.['Type']])
            .sort(),
        ).toEqual([
          [`${name}.`, 'A'],
          [`${name}.`, 'AAAA'],
        ]);
      });

      it('sets the security headers on every file, pages and hashed assets alike, the same ones the web app previews under', async () => {
        // Spelled out, so a change to the policy is a change to this line.
        const csp =
          "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; " +
          `img-src 'self' blob: https://photos.${dns.domain}; ` +
          `connect-src 'self' https://api.${dns.domain} ` +
          `https://cognito-idp.${target.region}.amazonaws.com https://photos.${dns.domain}; ` +
          "worker-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; " +
          "frame-ancestors 'none'; object-src 'none'; require-trusted-types-for 'script'; " +
          'upgrade-insecure-requests';
        expect(csp.length).toBeLessThanOrEqual(1783);
        for (const unsafe of ['unsafe-inline', 'unsafe-eval', '*', 'data:', 'http:']) {
          expect(csp).not.toContain(unsafe);
        }
        expect(policies()).toHaveLength(2);
        for (const policy of policies()) {
          expect(policy['SecurityHeadersConfig']).toEqual({
            ContentSecurityPolicy: { ContentSecurityPolicy: csp, Override: true },
            ContentTypeOptions: { Override: true },
            FrameOptions: { FrameOption: 'DENY', Override: true },
            ReferrerPolicy: { ReferrerPolicy: 'no-referrer', Override: true },
            // Two years.
            StrictTransportSecurity: {
              AccessControlMaxAgeSec: 63_072_000,
              IncludeSubdomains: true,
              Override: true,
            },
          });
          const custom = (policy['CustomHeadersConfig'] as { Items: unknown[] }).Items;
          expect(custom).toContainEqual({
            Header: 'Cross-Origin-Opener-Policy',
            Value: 'same-origin',
            Override: true,
          });
          expect(custom).toContainEqual({
            Header: 'Permissions-Policy',
            Value: 'camera=(), microphone=(), geolocation=(), payment=()',
            Override: true,
          });
          // The site answers no other origin's page.
          expect(policy).not.toHaveProperty('CorsConfig');
        }
        // The web app's local preview serves these same headers, so its browser tests run under
        // the policy the site ships with (docs/features/web.md, The page's headers).
        expect(
          await previewHeaders({
            apiBaseUrl: `https://api.${dns.domain}`,
            photoBaseUrl: `https://photos.${dns.domain}`,
            cognitoRegion: target.region,
          }),
        ).toEqual({
          'Content-Security-Policy': csp,
          'Strict-Transport-Security': 'max-age=63072000; includeSubDomains',
          'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'no-referrer',
          'Cross-Origin-Opener-Policy': 'same-origin',
          'X-Frame-Options': 'DENY',
          'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
        });
        // Every behavior carries one of them.
        const { pages, others } = behaviors();
        expect(
          [pages, ...others].map((behavior) => JSON.stringify(behavior['ResponseHeadersPolicyId'])),
        ).toEqual([
          expect.stringMatching(/"Ref":"PageHeaders/),
          expect.stringMatching(/"Ref":"AssetHeaders/),
        ]);
      });

      it('lets a browser keep hashed assets and makes it check every other file on each visit', () => {
        const cacheControl = (policyName: string) => {
          const policy = policies().find((found) => found['Name'] === policyName);
          return (
            policy?.['CustomHeadersConfig'] as { Items: { Header: string; Value: string }[] }
          ).Items.find((header) => header.Header === 'Cache-Control')?.Value;
        };
        expect(cacheControl(`listora-${environment}-web-pages`)).toBe('no-cache');
        expect(cacheControl(`listora-${environment}-web-assets`)).toBe(
          'public, max-age=31536000, immutable',
        );
      });

      it('gives an address that is not a file the app, on the pages only', () => {
        t.hasResourceProperties('AWS::CloudFront::Function', {
          Name: `listora-${environment}-web-page-addresses`,
          AutoPublish: true,
          FunctionCode: PAGE_ADDRESS_FUNCTION,
          FunctionConfig: Match.objectLike({ Runtime: 'cloudfront-js-2.0' }),
        });
        const { pages, others } = behaviors();
        expect(pages['FunctionAssociations']).toEqual([
          expect.objectContaining({ EventType: 'viewer-request' }),
        ]);
        expect(others[0]).not.toHaveProperty('FunctionAssociations');
      });

      it('names what the deploy needs to upload the site and write its config.json', () => {
        t.hasOutput('WebUrl', { Value: site });
        t.hasOutput('WebBucketName', { Value: { Ref: Match.stringLikeRegexp('^Site') } });
        t.hasOutput('WebBucketDomainName', {
          Value: { 'Fn::GetAtt': [Match.stringLikeRegexp('^Site'), 'RegionalDomainName'] },
        });
        t.hasOutput('WebDistributionId', { Value: { Ref: Match.stringLikeRegexp('^SiteCdn') } });
        t.hasOutput('WebIdleSignOutMinutes', {
          Value: String(settings.webSession.idleSignOutMinutes),
        });
      });
    });
  }

  describe('deploy access', () => {
    const t = template(shape, 'deployAccess');

    it("trusts only GitHub OIDC tokens of this repository's deploy workflow, on main, in the GitHub environment", () => {
      t.hasResourceProperties('AWS::IAM::OIDCProvider', {
        Url: 'https://token.actions.githubusercontent.com',
        ClientIdList: ['sts.amazonaws.com'],
      });
      t.hasResourceProperties('AWS::IAM::Role', {
        RoleName: `listora-${environment}-github-deploy`,
        MaxSessionDuration: 3600,
        AssumeRolePolicyDocument: {
          Statement: [
            Match.objectLike({
              Action: 'sts:AssumeRoleWithWebIdentity',
              Condition: {
                StringEquals: {
                  'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
                  // The repository's immutable subject: owner and repository by name and id.
                  'token.actions.githubusercontent.com:sub': `repo:toniojbusiness@266634719/listora@1431894048:environment:${environment}`,
                  'token.actions.githubusercontent.com:ref': 'refs/heads/main',
                  // Only the environment's own deploy workflow file, as committed on main.
                  'token.actions.githubusercontent.com:job_workflow_ref': `toniojbusiness/listora/.github/workflows/${environment === 'personal' ? 'deploy-personal.yml' : 'deploy.yml'}@refs/heads/main`,
                },
              },
            }),
          ],
        },
      });
    });

    it('can only use the CDK bootstrap roles, push the images, check the bootstrap, run the migration task, and roll the services', () => {
      const actions = statements(t).flatMap((statement) => asList(statement['Action']));
      expect(actions.sort()).toEqual(
        [
          'cloudformation:DescribeStacks',
          'cloudformation:DescribeStacks',
          'cloudformation:ListStackResources',
          'ec2:DescribeAvailabilityZones',
          'ecr:BatchCheckLayerAvailability',
          'ecr:BatchGetImage',
          'ecr:CompleteLayerUpload',
          'ecr:DescribeImages',
          'ecr:GetAuthorizationToken',
          'ecr:GetDownloadUrlForLayer',
          'ecr:InitiateLayerUpload',
          'ecr:PutImage',
          'ecr:UploadLayerPart',
          'ecs:DescribeServices',
          'ecs:DescribeTaskDefinition',
          'ecs:DescribeTasks',
          'ecs:RunTask',
          'ecs:UpdateService',
          'iam:GetPolicy',
          'iam:GetPolicyVersion',
          'iam:PassRole',
          'iam:PassRole',
          'ses:GetEmailIdentity',
          'sts:AssumeRole',
          // Only where the website is hosted: its files and its cache.
          ...(site === undefined
            ? []
            : [
                'cloudfront:CreateInvalidation',
                'cloudfront:GetInvalidation',
                's3:DeleteObject',
                's3:ListBucket',
                's3:PutObject',
              ]),
        ].sort(),
      );
      t.resourceCountIs('AWS::IAM::ManagedPolicy', 0);
      const role = resources(t, 'AWS::IAM::Role')[0];
      expect(role?.Properties?.['ManagedPolicyArns']).toBeUndefined();
      // The deploy and asset publishing roles, never the lookup role (which reads the whole
      // account) or a wildcard.
      const bootstrapRoles = statements(t).find((s) => s['Sid'] === 'UseCdkBootstrapRoles');
      expect(asList(bootstrapRoles?.['Resource'])).toEqual(
        ['deploy', 'file-publishing', 'image-publishing'].map(
          (role) =>
            `arn:aws:iam::${target.account}:role/cdk-${CDK_BOOTSTRAP_QUALIFIER}-${role}-role-${target.account}-${target.region}`,
        ),
      );
    });

    it('scopes the migration grants to the migration task, its cluster, and its roles', () => {
      const names = migrateTaskNames(environment);
      const bySid = (sid: string) => {
        const found = statements(t).find((statement) => statement['Sid'] === sid);
        if (found === undefined) throw new Error(`no statement ${sid}`);
        return JSON.stringify(found);
      };
      const ecs = `:ecs:${target.region}:${target.account}:`;
      expect(bySid('RunSchemaMigrations')).toContain(`${ecs}task-definition/${names.family}:*`);
      expect(bySid('RunSchemaMigrations')).toMatch(
        new RegExp(`"ArnEquals":\\{"ecs:cluster":.*${ecs}cluster/${names.cluster}"`),
      );
      expect(bySid('WatchSchemaMigrations')).toContain(`${ecs}task/${names.cluster}/*`);
      const passRole = bySid('PassSchemaMigrationRoles');
      for (const role of [names.taskRole, names.executionRole]) {
        expect(passRole).toContain(`:iam::${target.account}:role/${role}"`);
      }
      expect(passRole).toContain('"iam:PassedToService":"ecs-tasks.amazonaws.com"');
      expect(bySid('ReadStackOutputs')).toContain(`:stack/listora-${environment}-*/*`);
    });

    if (site !== undefined) {
      it("writes the website's files to its one bucket and clears its one distribution's cache, and reads no object", () => {
        const bySid = (sid: string) => {
          const found = statements(t).find((statement) => statement['Sid'] === sid);
          if (found === undefined) throw new Error(`no statement ${sid}`);
          return found;
        };
        const webOutput = (name: string) =>
          Match.objectLike({
            'Fn::GetStackOutput': Match.objectLike({
              StackName: `listora-${environment}-web`,
              OutputName: Match.stringLikeRegexp(name),
            }),
          });
        // The web stack's own bucket and distribution, by reference: never a wildcard.
        const one = (statement: Record<string, unknown>, expected: unknown) => {
          const resource = JSON.stringify(statement['Resource']);
          expect(resource.match(/Fn::GetStackOutput/g)).toHaveLength(1);
          expect(resource).not.toMatch(/arn:[^"]*:\*"|"\*"/);
          expect(Match.objectLike({ Resource: expected }).test(statement).hasFailed()).toBe(false);
        };
        expect(bySid('ListWebsiteFiles')).toMatchObject({
          Effect: 'Allow',
          Action: 's3:ListBucket',
        });
        one(bySid('ListWebsiteFiles'), webOutput('Site.*Arn'));
        expect(bySid('UploadWebsiteFiles')).toMatchObject({
          Effect: 'Allow',
          Action: ['s3:DeleteObject', 's3:PutObject'],
        });
        one(bySid('UploadWebsiteFiles'), {
          'Fn::Join': ['', [webOutput('Site.*Arn'), '/*']],
        });
        expect(bySid('ClearWebsiteCache')).toMatchObject({
          Effect: 'Allow',
          Action: ['cloudfront:CreateInvalidation', 'cloudfront:GetInvalidation'],
        });
        one(bySid('ClearWebsiteCache'), {
          'Fn::Join': [
            '',
            [`arn:aws:cloudfront::${target.account}:distribution/`, webOutput('SiteCdn')],
          ],
        });
        // Nothing reads the bucket back, and no other statement names S3 or CloudFront.
        const actions = statements(t).flatMap((statement) => asList(statement['Action']));
        expect(actions.filter((action) => /^(s3|cloudfront):/.test(String(action))).sort()).toEqual(
          [
            'cloudfront:CreateInvalidation',
            'cloudfront:GetInvalidation',
            's3:DeleteObject',
            's3:ListBucket',
            's3:PutObject',
          ],
        );
      });
    }

    it('reads, never changes, the bootstrap, and rolls only the services of its own cluster', () => {
      const bySid = (sid: string) =>
        JSON.stringify(statements(t).find((statement) => statement['Sid'] === sid));
      expect(bySid('CheckRestrictedBootstrap')).toContain(`:stack/CDKToolkit-listora/*`);
      for (const policy of ['cdk-execution', 'role-boundary']) {
        expect(bySid('CheckExecutionPolicy')).toContain(
          `:iam::${target.account}:policy/listora-${environment}-${policy}"`,
        );
      }
      expect(bySid('PassServiceRoles')).toContain(
        `:iam::${target.account}:role/listora-${environment}-compute-*"`,
      );
      expect(bySid('PassServiceRoles')).toContain(
        '"iam:PassedToService":"ecs-tasks.amazonaws.com"',
      );
      expect(bySid('RollServices')).toContain(
        `:ecs:${target.region}:${target.account}:service/listora-${environment}/*`,
      );
    });
  });
});

describe('the owner email identity', { timeout: SYNTH_TEST_TIMEOUT_MS }, () => {
  const identities = (overrides: Record<string, unknown>) =>
    resources(
      Template.fromStack(synthesize('personal', overrides).stacks.email),
      'AWS::SES::EmailIdentity',
    ).map((identity) => identity.Properties?.['EmailIdentity']);

  it('is created by the email stack by default', () => {
    expect(identities({})).toEqual([PLACEHOLDER_CONTEXT.personal['ownerEmail']]);
  });

  it('is left alone when it already exists outside the stack', () => {
    expect(identities({ ownerEmailIdentity: 'existing' })).toEqual([]);
  });
});

describe('the GitHub OIDC provider', { timeout: SYNTH_TEST_TIMEOUT_MS }, () => {
  const deployAccess = (overrides: Record<string, unknown>) =>
    Template.fromStack(synthesize('personal', overrides).stacks.deployAccess);

  it('is trusted as it is when the account already has one (another app may own it)', () => {
    const t = deployAccess({ githubOidcProvider: 'existing' });
    t.resourceCountIs('AWS::IAM::OIDCProvider', 0);
    const trust = JSON.stringify(
      resources(t, 'AWS::IAM::Role')[0]?.Properties?.['AssumeRolePolicyDocument'],
    );
    expect(trust).toContain(
      `:iam::${String(PLACEHOLDER_CONTEXT.personal['account'])}:oidc-provider/token.actions.githubusercontent.com`,
    );
  });

  it("is named with another repository's own ids", () => {
    const t = deployAccess({
      githubRepository: 'acme/shop',
      githubOwnerId: '42',
      githubRepositoryId: '4242',
    });
    t.hasResourceProperties('AWS::IAM::Role', {
      AssumeRolePolicyDocument: {
        Statement: [
          Match.objectLike({
            Condition: {
              StringEquals: Match.objectLike({
                'token.actions.githubusercontent.com:sub':
                  'repo:acme@42/shop@4242:environment:personal',
              }),
            },
          }),
        ],
      },
    });
  });
});

describe('the photo CDN domain', { timeout: SYNTH_TEST_TIMEOUT_MS }, () => {
  it('stays the CloudFront default, with a warning, outside the region CloudFront takes certificates from', () => {
    const { stacks } = synthesize('prod', { region: 'us-west-2' });
    const t = Template.fromStack(stacks.storage);
    t.resourceCountIs('AWS::CertificateManager::Certificate', 0);
    t.resourceCountIs('AWS::Route53::RecordSet', 0);
    expect(
      Annotations.fromStack(stacks.storage).findWarning(
        '*',
        Match.stringLikeRegexp('photos\\.example\\.com certificate would have to be in us-east-1'),
      ),
    ).toHaveLength(1);
  });
});

const PERSONAL_WITH_DOMAIN = {
  domain: 'personal.example.com',
  hostedZoneId: 'Z000000000PERSONAL',
} as const;

describe("the website's page addresses", () => {
  /** Runs the viewer-request function as CloudFront does, on a request for `uri`. */
  const rewritten = async (uri: string): Promise<string> => {
    const handler = runInNewContext(`${PAGE_ADDRESS_FUNCTION}; handler`) as (event: {
      request: { uri: string };
    }) => Promise<{ uri: string }>;
    return (await handler({ request: { uri } })).uri;
  };

  it.each(['/', '/clients', '/clients/', '/clients/7', '/money/statements/2026-11', '/index'])(
    'gives %s the app, so a bookmark opens',
    async (uri) => {
      expect(await rewritten(uri)).toBe('/index.html');
    },
  );

  it.each([
    '/index.html',
    '/config.json',
    '/assets/index-BxK2a9.js',
    '/assets/index-BxK2a9.css',
    '/fonts/Fraunces.ttf',
    '/favicon.svg',
    // A file that does not exist stays a file, so it answers as missing, never as the app.
    '/assets/gone-000000.js',
    '/clients/secret.json',
  ])('passes the file %s on as asked', async (uri) => {
    expect(await rewritten(uri)).toBe(uri);
  });
});

describe("the website's sign-in lifetimes", () => {
  /** The web app client of personal's auth stack with the website on and `webSession` replaced. */
  const webClient = (webSession: WebSessionSettings) => {
    const { target } = synthesize('personal', { ...PERSONAL_WITH_DOMAIN, web: 'on' });
    const stack = new AuthStack(new App(), 'auth', {
      env: { account: target.account, region: target.region },
      settings: { ...ENVIRONMENT_SETTINGS.personal, webSession },
      target,
    });
    return resources(Template.fromStack(stack), 'AWS::Cognito::UserPoolClient').find(
      (client) => client.Properties?.['ClientName'] === 'web-app',
    )?.Properties;
  };
  const codeEachTime = { tokenMinutes: 15, refreshTokenHours: 12, idleSignOutMinutes: 30 };

  it('ask for a code each time by default: 15-minute tokens, 12 hours signed in at most, 30 idle minutes', () => {
    for (const environment of ['staging', 'prod', 'personal'] as const) {
      expect(ENVIRONMENT_SETTINGS[environment].webSession).toEqual(codeEachTime);
    }
  });

  it('are settings: a week signed in is one number, and changes nothing else', () => {
    expect(webClient({ ...codeEachTime, refreshTokenHours: 7 * 24 })).toMatchObject({
      IdTokenValidity: 15,
      AccessTokenValidity: 15,
      RefreshTokenValidity: 7 * 24 * 60,
      // Still replaced on every use.
      RefreshTokenRotation: { Feature: 'ENABLED', RetryGracePeriodSeconds: 10 },
      ExplicitAuthFlows: ['ALLOW_USER_AUTH'],
    });
  });

  it('never let a token held by a browser last more than an hour', () => {
    expect(() => webClient({ ...codeEachTime, tokenMinutes: 61 })).toThrow(
      'webSession.tokenMinutes must be 5 to 60, not 61',
    );
    expect(() => webClient({ ...codeEachTime, tokenMinutes: 4 })).toThrow(
      'webSession.tokenMinutes must be 5 to 60, not 4',
    );
    expect(() => webClient({ ...codeEachTime, refreshTokenHours: 0 })).toThrow(
      'webSession.refreshTokenHours must be at least 1, not 0',
    );
    expect(webClient({ ...codeEachTime, tokenMinutes: 60 })).toMatchObject({
      IdTokenValidity: 60,
    });
  });
});

describe('the website and its wiring', () => {
  it('come and go together: the stack, the web client, the allowed origin, the photo rule, and the deploy grants', () => {
    const wiring = (web: 'on' | 'off') => {
      const { stacks } = synthesize('personal', { ...PERSONAL_WITH_DOMAIN, web });
      if (stacks.auth === undefined) throw new Error('personal has a user pool');
      return {
        stack: stacks.web !== undefined,
        clients: resources(Template.fromStack(stacks.auth), 'AWS::Cognito::UserPoolClient').length,
        origin: JSON.stringify(Template.fromStack(stacks.compute).toJSON()).includes('WEB_ORIGINS'),
        photoRule: resources(
          Template.fromStack(stacks.storage),
          'AWS::CloudFront::ResponseHeadersPolicy',
        ).length,
        grants: JSON.stringify(Template.fromStack(stacks.deployAccess).toJSON()).includes(
          'Website',
        ),
      };
    };
    expect(wiring('on')).toEqual({
      stack: true,
      clients: 2,
      origin: true,
      photoRule: 1,
      grants: true,
    });
    expect(wiring('off')).toEqual({
      stack: false,
      clients: 1,
      origin: false,
      photoRule: 0,
      grants: false,
    });
  });

  it('change no template of an environment that does not turn the website on', () => {
    // The committed snapshots of personal with a domain are what a deploy without the website
    // makes: `web=off`, said out loud, synthesizes exactly them.
    const off = synthesize('personal', { ...PERSONAL_WITH_DOMAIN, web: 'off' });
    for (const stack of stackList(off.stacks)) {
      const name = stack.stackName.replace('listora-personal-', '');
      const snapshot = readFileSync(
        new URL(`./__snapshots__/personal-domain/${name}.template.json`, import.meta.url),
        'utf8',
      );
      expect(`${JSON.stringify(Template.fromStack(stack).toJSON(), null, 2)}\n`, name).toBe(
        snapshot,
      );
    }
  });
});
