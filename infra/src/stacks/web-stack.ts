import { CfnOutput, Duration, RemovalPolicy } from 'aws-cdk-lib';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as route53 from 'aws-cdk-lib/aws-route53';
import * as route53Targets from 'aws-cdk-lib/aws-route53-targets';
import * as s3 from 'aws-cdk-lib/aws-s3';
import type { Construct } from 'constructs';

import { CLOUDFRONT_CERTIFICATE_REGION, WEB_SUBDOMAIN, webOrigin } from '../config.ts';
import { ListoraStack, type ListoraStackProps } from './common.ts';
import { API_SUBDOMAIN } from './compute-stack.ts';
import { PHOTO_CDN_SUBDOMAIN } from './storage-stack.ts';

/**
 * Outputs the deploy reads to upload the site and to write its `config.json`
 * (scripts/deploy-personal.sh).
 */
export const WEB_OUTPUTS = {
  /** The website's address, `https://app.<domain>`. */
  url: 'WebUrl',
  bucketName: 'WebBucketName',
  /** The bucket's own address, which must refuse everyone (the deploy checks it does). */
  bucketDomainName: 'WebBucketDomainName',
  distributionId: 'WebDistributionId',
  /** `webSession.idleSignOutMinutes`, for `config.json`. */
  idleSignOutMinutes: 'WebIdleSignOutMinutes',
} as const;

/**
 * Files under this prefix have a name made from their content (the build's hashed scripts and
 * styles), so a browser may keep them for good. Every other file is checked on each visit.
 */
export const HASHED_ASSET_PREFIX = 'assets/';

/** How long the browser refuses plain HTTP for the site after one visit: two years. */
export const STRICT_TRANSPORT_DAYS = 730;

/** Browser features the site never uses, turned off for it and for anything it could embed. */
export const PERMISSIONS_POLICY = 'camera=(), microphone=(), geolocation=(), payment=()';

/**
 * The only hosts a page of the site may talk to. `self` is the site's own files, among them
 * `config.json`, which the page reads to learn the other three.
 */
export interface PageConnections {
  /** The API's origin, `https://api.<domain>`. */
  readonly api: string;
  /** The user pool's regional endpoint, which the page signs in at. */
  readonly cognito: string;
  /** The photo CDN's origin, `https://photos.<domain>`. */
  readonly photos: string;
}

/**
 * The site's content security policy. Nothing loads or runs unless it is named here: scripts,
 * styles, and fonts are the site's own files (no inline script or style, no `eval`), pictures
 * are its own, the photo CDN's, or ones the page made itself (`blob:`), and the page connects
 * only to `PageConnections`, which is also what keeps an injected script from sending a token
 * anywhere else. Nothing may frame the site, post a form, or set a base address, and text can
 * become markup only through a Trusted Types policy.
 */
export function contentSecurityPolicy({ api, cognito, photos }: PageConnections): string {
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "font-src 'self'",
    `img-src 'self' blob: ${photos}`,
    `connect-src 'self' ${api} ${cognito} ${photos}`,
    "worker-src 'self'",
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "require-trusted-types-for 'script'",
    'upgrade-insecure-requests',
  ].join('; ');
}

/**
 * The viewer-request function (CloudFront Functions, JavaScript runtime 2.0): an address whose
 * last part has no dot is a page of the app, so it gets `index.html` and the app's router shows
 * the page; a bookmark of a client's page opens. An address with a dot is a file and is passed
 * on as asked, so a file that does not exist answers as S3 does (403), never as the app.
 */
export const PAGE_ADDRESS_FUNCTION = `async function handler(event) {
  var request = event.request;
  var uri = request.uri;
  var name = uri.substring(uri.lastIndexOf('/') + 1);
  if (name.indexOf('.') === -1) {
    request.uri = '/index.html';
  }
  return request;
}
`;

/**
 * The website's hosting (docs/features/infra.md, The website): a private bucket of the built
 * files and a CloudFront distribution in front of it at `app.<domain>`. It exists only where the
 * deploy target turns the website on, and it refers to no other stack.
 *
 * - The bucket blocks all public access and takes TLS only. Its policy lets this one
 *   distribution read objects (origin access control) and nobody else: there is no open
 *   principal and no ACL. The stack creates it empty; the deploy uploads the files only after
 *   it has seen the API refuse a request without a token (scripts/deploy-personal.sh).
 * - The files are public by design and hold nothing to protect: code, fonts, icons, and one
 *   `config.json` naming the API, the photo host, the region, and the web app client. Everything
 *   about a shop is answered only by the API, to a signed-in request.
 * - Viewers get HTTPS only (HTTP is redirected), TLS 1.2 or later, on Listora's own name. The
 *   certificate is validated in the domain's hosted zone, in the region CloudFront takes
 *   certificates from.
 * - Every answer carries the security headers (`contentSecurityPolicy`, HSTS, no sniffing, no
 *   framing, no referrer, its own browsing context, `PERMISSIONS_POLICY`), set here so they hold
 *   for every file however it was uploaded. They are the set the web app documents
 *   (docs/features/web.md, The page's headers) and its local preview serves
 *   (apps/web/tools/security-headers.ts); a test keeps the two equal.
 * - Hashed files under `assets/` may be kept by the browser for a year; every other file
 *   (`index.html`, `config.json`, fonts) is revalidated on each visit, so a release shows at once.
 */
export class WebStack extends ListoraStack {
  readonly bucket: s3.Bucket;
  readonly distribution: cloudfront.Distribution;
  /** The website's origin, `https://app.<domain>`. */
  readonly origin: string;

  constructor(scope: Construct, id: string, props: ListoraStackProps) {
    super(scope, id, props);
    const { settings, target } = props;
    const origin = webOrigin(target);
    const dns = target.dns;
    // loadDeployTarget requires all three with the website.
    if (origin === undefined || dns === undefined) {
      throw new Error('the web stack needs the website turned on, with a domain');
    }
    if (target.region !== CLOUDFRONT_CERTIFICATE_REGION) {
      throw new Error(`the web stack's certificate must be in ${CLOUDFRONT_CERTIFICATE_REGION}`);
    }
    this.origin = origin;
    const name = `${WEB_SUBDOMAIN}.${dns.domain}`;

    this.bucket = new s3.Bucket(this, 'Site', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      minimumTLSVersion: 1.2,
      // Only built files, which any commit builds again; kept on stack deletion like every
      // bucket, so deleting the stack never fails on a bucket that is not empty.
      removalPolicy: RemovalPolicy.RETAIN,
    });

    const zone = route53.PublicHostedZone.fromHostedZoneAttributes(this, 'Zone', {
      hostedZoneId: dns.hostedZoneId,
      zoneName: dns.domain,
    });
    const certificate = new acm.Certificate(this, 'SiteCertificate', {
      domainName: name,
      validation: acm.CertificateValidation.fromDns(zone),
    });

    const policy = contentSecurityPolicy({
      api: `https://${API_SUBDOMAIN}.${dns.domain}`,
      cognito: `https://cognito-idp.${target.region}.amazonaws.com`,
      photos: `https://${PHOTO_CDN_SUBDOMAIN}.${dns.domain}`,
    });
    const headers = (
      id: string,
      policyName: string,
      cacheControl: string,
    ): cloudfront.ResponseHeadersPolicy =>
      new cloudfront.ResponseHeadersPolicy(this, id, {
        responseHeadersPolicyName: `listora-${target.environment}-${policyName}`,
        comment: `listora-${target.environment} website: security headers, ${cacheControl}`,
        securityHeadersBehavior: {
          contentSecurityPolicy: { contentSecurityPolicy: policy, override: true },
          contentTypeOptions: { override: true },
          frameOptions: { frameOption: cloudfront.HeadersFrameOption.DENY, override: true },
          referrerPolicy: {
            referrerPolicy: cloudfront.HeadersReferrerPolicy.NO_REFERRER,
            override: true,
          },
          strictTransportSecurity: {
            accessControlMaxAge: Duration.days(STRICT_TRANSPORT_DAYS),
            includeSubdomains: true,
            override: true,
          },
        },
        customHeadersBehavior: {
          customHeaders: [
            { header: 'Cross-Origin-Opener-Policy', value: 'same-origin', override: true },
            { header: 'Permissions-Policy', value: PERMISSIONS_POLICY, override: true },
            { header: 'Cache-Control', value: cacheControl, override: true },
          ],
        },
      });
    const pageHeaders = headers('PageHeaders', 'web-pages', 'no-cache');
    const assetHeaders = headers(
      'AssetHeaders',
      'web-assets',
      `public, max-age=${String(Duration.days(365).toSeconds())}, immutable`,
    );

    const pageAddresses = new cloudfront.Function(this, 'PageAddresses', {
      functionName: `listora-${target.environment}-web-page-addresses`,
      comment: 'An address that is not a file gets index.html',
      code: cloudfront.FunctionCode.fromInline(PAGE_ADDRESS_FUNCTION),
      runtime: cloudfront.FunctionRuntime.JS_2_0,
    });

    // Read access to this one distribution only, through origin access control.
    const site = origins.S3BucketOrigin.withOriginAccessControl(this.bucket);
    const behavior = {
      origin: site,
      viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
      allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD,
      cachedMethods: cloudfront.CachedMethods.CACHE_GET_HEAD,
      // No query string, cookie, or header reaches the bucket or splits the cache.
      cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
      compress: true,
    } satisfies cloudfront.BehaviorOptions;
    this.distribution = new cloudfront.Distribution(this, 'SiteCdn', {
      comment: `listora-${target.environment} website`,
      defaultRootObject: 'index.html',
      defaultBehavior: {
        ...behavior,
        responseHeadersPolicy: pageHeaders,
        functionAssociations: [
          { function: pageAddresses, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST },
        ],
      },
      additionalBehaviors: {
        [`${HASHED_ASSET_PREFIX}*`]: { ...behavior, responseHeadersPolicy: assetHeaders },
      },
      httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
      priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
      domainNames: [name],
      certificate,
      minimumProtocolVersion: cloudfront.SecurityPolicyProtocol.TLS_V1_2_2021,
    });

    const alias = {
      zone,
      recordName: WEB_SUBDOMAIN,
      target: route53.RecordTarget.fromAlias(
        new route53Targets.CloudFrontTarget(this.distribution),
      ),
    };
    new route53.ARecord(this, 'SiteAlias', alias);
    new route53.AaaaRecord(this, 'SiteAliasIpv6', alias);

    new CfnOutput(this, WEB_OUTPUTS.url, { value: origin });
    new CfnOutput(this, WEB_OUTPUTS.bucketName, { value: this.bucket.bucketName });
    new CfnOutput(this, WEB_OUTPUTS.bucketDomainName, {
      value: this.bucket.bucketRegionalDomainName,
    });
    new CfnOutput(this, WEB_OUTPUTS.distributionId, { value: this.distribution.distributionId });
    new CfnOutput(this, WEB_OUTPUTS.idleSignOutMinutes, {
      value: String(settings.webSession.idleSignOutMinutes),
    });
  }
}
