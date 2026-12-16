import { CfnOutput, Duration, RemovalPolicy } from 'aws-cdk-lib';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import type { Construct } from 'constructs';

import { ListoraStack, type ListoraStackProps } from './common.ts';

/** The sender of the sign-in emails: `no-reply@<domain>` with a domain, else the owner. */
export const SIGN_IN_SENDER_LOCAL_PART = 'no-reply';

/**
 * Outputs the deploy prints for the iPhone app's Prod configuration (apps/ios/README.md), and
 * the web app client's id, which the deploy writes into the website's `config.json`.
 */
export const AUTH_OUTPUTS = {
  userPoolId: 'UserPoolId',
  appClientId: 'AppClientId',
  webClientId: 'WebClientId',
} as const;

/**
 * Seconds a refresh token of the web client still works after it was used, so a refresh whose
 * answer was lost on the way can be asked for again. After that only the new one works.
 */
export const WEB_REFRESH_GRACE_SECONDS = 10;

/** The longest the web client's ID and access tokens may last (docs/features/infra.md). */
export const WEB_TOKEN_MINUTES_MAX = 60;

/**
 * The owner pool (`signIn.via === 'owner-pool'`, docs/features/auth.md): a Cognito user pool
 * whose users sign in with a one-time code emailed to them. Nobody can sign up on their own
 * (self sign-up is off and the app client offers no hosted UI), so its users are the deploy
 * target's `ownerEmail`, whom this stack creates, and the people the owner invites, whom the API
 * creates when they redeem an invite (docs/features/invites.md).
 *
 * - Email one-time codes need the Essentials feature plan and SES (`DEVELOPER`) sending. The
 *   email stack holds the owner's address as an SES identity; without a domain the codes come
 *   from that address, with one from `no-reply@<domain>` (its verified domain identity).
 * - The owner is created without a password and without an invitation, verified, so the first
 *   sign-in is an emailed code like every later one. No one-time code without a password means
 *   no password reset either (`AccountRecovery.NONE`).
 * - The iPhone app's client is public (no secret), signs in with `USER_AUTH` only (and
 *   refreshes its tokens), and keeps ID and access tokens for an hour and the refresh token for
 *   30 days. The API refuses tokens older than a day, so neither may exceed that.
 *
 * - Where the environment hosts the website (`web`), the pool has a second client, the web
 *   app's, which a browser signs in with. It is public too and signs in the same way, so the
 *   same person is the same Listora account in the app and on the website. It differs where a
 *   browser is the weaker place to hold a sign-in: its tokens last minutes (`webSession`), its
 *   refresh token is replaced on every use (rotation, so a copied one stops working, and so
 *   `REFRESH_TOKEN_AUTH` is off and the page refreshes with `GetTokensFromRefreshToken`), and it
 *   is its own client, so removing it signs every browser out and leaves the app alone.
 *
 * Users are state: the pool keeps deletion protection and is retained in a protected
 * environment, since a new pool means a new `sub`, and so a new, empty Listora account.
 */
export class AuthStack extends ListoraStack {
  readonly userPool: cognito.UserPool;
  readonly appClient: cognito.UserPoolClient;
  /** The web app's client, where the environment hosts the website; absent elsewhere. */
  readonly webClient: cognito.UserPoolClient | undefined;

  constructor(scope: Construct, id: string, props: ListoraStackProps) {
    super(scope, id, props);
    const { settings, target } = props;
    const owner = target.ownerEmail;
    if (owner === undefined) throw new Error('the auth stack needs the owner email');
    const domain = target.dns?.domain;

    this.userPool = new cognito.UserPool(this, 'UserPool', {
      userPoolName: `listora-${target.environment}`,
      featurePlan: cognito.FeaturePlan.ESSENTIALS,
      selfSignUpEnabled: false,
      signInAliases: { email: true },
      signInCaseSensitive: false,
      autoVerify: { email: true },
      signInPolicy: { allowedFirstAuthFactors: { password: true, emailOtp: true } },
      mfa: cognito.Mfa.OFF,
      accountRecovery: cognito.AccountRecovery.NONE,
      email: cognito.UserPoolEmail.withSES({
        fromEmail: domain === undefined ? owner : `${SIGN_IN_SENDER_LOCAL_PART}@${domain}`,
        fromName: 'Listora',
        sesRegion: target.region,
        ...(domain === undefined ? {} : { sesVerifiedDomain: domain }),
      }),
      deletionProtection: settings.protectData,
      removalPolicy: settings.protectData ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
    });

    this.appClient = this.userPool.addClient('IPhoneApp', {
      userPoolClientName: 'iphone-app',
      generateSecret: false,
      authFlows: { user: true },
      disableOAuth: true,
      preventUserExistenceErrors: true,
      enableTokenRevocation: true,
      // Signed-in people may not change their own attributes, above all their email, which
      // names them to invites and revocation (docs/features/invites.md). Without the setting
      // every standard attribute is writable, and an empty list can reach Cognito as no setting,
      // so the one writable attribute is `locale`, which Listora never reads.
      writeAttributes: new cognito.ClientAttributes().withStandardAttributes({ locale: true }),
      idTokenValidity: Duration.minutes(60),
      accessTokenValidity: Duration.minutes(60),
      refreshTokenValidity: Duration.days(30),
      // Time to open the email and type the code before the sign-in has to start over.
      authSessionValidity: Duration.minutes(10),
    });

    if (target.web === 'on') {
      const { tokenMinutes, refreshTokenHours } = settings.webSession;
      // Cognito's own limits are wider; these are Listora's for a sign-in held by a browser.
      if (tokenMinutes < 5 || tokenMinutes > WEB_TOKEN_MINUTES_MAX) {
        throw new Error(
          `webSession.tokenMinutes must be 5 to ${String(WEB_TOKEN_MINUTES_MAX)}, not ${String(tokenMinutes)}`,
        );
      }
      if (refreshTokenHours < 1) {
        throw new Error(
          `webSession.refreshTokenHours must be at least 1, not ${String(refreshTokenHours)}`,
        );
      }
      this.webClient = this.userPool.addClient('WebApp', {
        userPoolClientName: 'web-app',
        generateSecret: false,
        authFlows: { user: true },
        disableOAuth: true,
        preventUserExistenceErrors: true,
        enableTokenRevocation: true,
        // As for the iPhone app's client: no signed-in person may change their own email.
        writeAttributes: new cognito.ClientAttributes().withStandardAttributes({ locale: true }),
        idTokenValidity: Duration.minutes(tokenMinutes),
        accessTokenValidity: Duration.minutes(tokenMinutes),
        refreshTokenValidity: Duration.hours(refreshTokenHours),
        // Rotation: CDK leaves ALLOW_REFRESH_TOKEN_AUTH out with it, as Cognito requires.
        refreshTokenRotationGracePeriod: Duration.seconds(WEB_REFRESH_GRACE_SECONDS),
        authSessionValidity: Duration.minutes(10),
      });
      new CfnOutput(this, AUTH_OUTPUTS.webClientId, {
        value: this.webClient.userPoolClientId,
      });
    }

    new cognito.CfnUserPoolUser(this, 'Owner', {
      userPoolId: this.userPool.userPoolId,
      username: owner,
      userAttributes: [
        { name: 'email', value: owner },
        { name: 'email_verified', value: 'true' },
      ],
      messageAction: 'SUPPRESS',
    });

    new CfnOutput(this, AUTH_OUTPUTS.userPoolId, { value: this.userPool.userPoolId });
    new CfnOutput(this, AUTH_OUTPUTS.appClientId, { value: this.appClient.userPoolClientId });
  }
}
