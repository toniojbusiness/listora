#!/usr/bin/env bash
# One-command deploy of the personal environment (infra/README.md, Deploying the personal
# environment). Run from a clean checkout of the commit to deploy; the image is tagged with it.
#
# Usage: scripts/deploy-personal.sh --profile <aws profile> [--code-only] [--dry-run]
#                                   [--anthropic-env <file>]
#        scripts/deploy-personal.sh --ci [--dry-run]
#
#   --profile        AWS CLI profile of the personal account (or AWS_PROFILE). Passed to every
#                    aws and cdk command; the script never exports credentials.
#   --ci             Run by .github/workflows/deploy-personal.yml: the full deploy with the
#                    ambient AWS credentials (the GitHub deploy role, assumed through OIDC), no
#                    profile and no Anthropic key file. It checks Listora's bootstrap, its
#                    execution policy, and the role boundary without changing them, needs the
#                    owner's address already verified by SES (it cannot wait for a click), and
#                    keeps the stored Anthropic key. Changing any of those is the deploy from a
#                    Mac, with --profile.
#   --code-only      The fast path, for a commit that changes no infrastructure: build and push
#                    the images, run the migrations only when there are new ones, and move the
#                    services to the new images directly, without CloudFormation. It first
#                    compares every synthesized template, the execution policy, and the
#                    Anthropic key with what is deployed, and refuses (changing nothing) when
#                    anything differs: that needs the full deploy.
#   --dry-run        Run every offline check (tools, synthesis with the real settings, the
#                    restricted execution policy, template invariants) and print each step
#                    and command without calling AWS.
#   --anthropic-env  File with the ANTHROPIC_API_KEY=... line (default
#                    ~/.config/listora/anthropic.env). The key is never printed.
#
# Required, from the environment: LISTORA_OWNER_EMAIL, the address the owner signs in to the app
# with (the user pool's owner, who invites the others; docs/features/auth.md).
#
# Optional settings, from the environment (.env.example): LISTORA_AWS_REGION (us-east-1),
# LISTORA_AVAILABILITY_ZONES, LISTORA_ALARM_EMAIL, LISTORA_DOMAIN with LISTORA_HOSTED_ZONE_ID,
# and LISTORA_CONTAINER_CLI (docker).
#
# The website (infra/README.md, The website) is off unless LISTORA_WEB=on, which needs
# LISTORA_DOMAIN: off, nothing of it exists (no web stack, no web app client, no allowed
# origin). On, the order is fixed: the hosting is deployed with no file in it; the API is
# deployed allowing the website's origin; the smoke test sees the API refuse that origin's page
# without a token (401 with WWW-Authenticate: Bearer) and the bucket's own address refuse a
# stranger; only then are the files uploaded, with the config.json the deploy writes; and the
# live site is checked. The files are apps/web's build (npm run web:build), or the built folder
# LISTORA_WEB_DIST, and either must pass the web app's bundle guard.
# Once an environment hosts the website, a deploy that leaves LISTORA_WEB unset stops: say on
# to keep it, or off to switch it off on purpose.
#
# A release that fails the health check or the smoke test is rolled back: every service moves
# back to the task definition it ran before the deploy (old tasks serve until the new ones are
# healthy, as in every rollout), the health check runs again, and the deploy fails.
#
# Steps: verify the account; check the zones and the existing stacks; synthesize offline; make
# sure the restricted CDK bootstrap is in place (create or update the role boundary and the
# execution policy, and bootstrap with Listora's template when the account has none or an older
# one of Listora's, refuse one with another execution policy); deploy the registry; build and push the
# image; deploy the state stacks and the migration task; wait until SES has verified the
# owner's address (the first deploy emails them a link to click); deploy the user pool; store
# the Anthropic key; run the migrations; deploy the services and alarms; wait for health; run
# the smoke test; with the website on, its steps above; print the API URL and the command that
# signs the app's settings file (docs/features/server-discovery.md). It never deletes or
# replaces anything that already exists: a stack in a failed state or a bootstrap it did not
# make stops it with the reason. With --code-only, the steps after the bootstrap check are:
# compare with what is deployed; build and push the images; run the migrations if the commit
# adds any; register task definition revisions with the new images and move the services to
# them; then the same health wait and smoke test.
set -euo pipefail

# The captain's personal AWS account, its 12 digits. Deploying anywhere else is refused.
readonly EXPECTED_ACCOUNT=078827808566
# Twelve zeros are no account: they hold the place until the account exists, and until the line
# above names it every deploy is refused.
readonly UNPINNED_ACCOUNT=000000000000
readonly ENVIRONMENT=personal

cd "$(dirname "${BASH_SOURCE[0]}")/.."
readonly ASSEMBLY=cdk.out/deploy-$ENVIRONMENT
# The schema migrations the image carries (docs/architecture.md, Migrations).
readonly MIGRATIONS=packages/db/migrations
# Everything both images copy (the Dockerfile and its build context); tests are not copied. When
# none changed since the deployed commit, the deployed images are tagged again, not rebuilt.
readonly IMAGE_INPUTS=(
  Dockerfile .dockerignore .npmrc package.json package-lock.json
  apps/api apps/worker apps/admin infra/package.json packages
  apps/ios/Packages/Features/Sources/PhoneExecutionFeature/Resources/phone-runtime.js
  ':(exclude,glob)**/*.test.ts'
)

dry_run=false
code_only=false
ci=false
profile=${AWS_PROFILE:-}
anthropic_env="$HOME/.config/listora/anthropic.env"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) dry_run=true ;;
    --code-only) code_only=true ;;
    --ci) ci=true ;;
    --profile)
      profile=${2:?--profile needs a value}
      shift
      ;;
    --anthropic-env)
      anthropic_env=${2:?--anthropic-env needs a value}
      shift
      ;;
    -h | --help)
      sed -n '2,/^set -euo/p' "$0" | sed '$d; s/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "deploy-personal: unknown argument $1 (see --help)" >&2
      exit 2
      ;;
  esac
  shift
done

readonly region=${LISTORA_AWS_REGION:-us-east-1}
readonly container_cli=${LISTORA_CONTAINER_CLI:-docker}
readonly policy_name="listora-$ENVIRONMENT-cdk-execution"
readonly policy_arn="arn:aws:iam::$EXPECTED_ACCOUNT:policy/$policy_name"
readonly boundary_name="listora-$ENVIRONMENT-role-boundary"
readonly boundary_arn="arn:aws:iam::$EXPECTED_ACCOUNT:policy/$boundary_name"
readonly registry="$EXPECTED_ACCOUNT.dkr.ecr.$region.amazonaws.com"
readonly api_log_group="/listora/$ENVIRONMENT/api"
# The website: on, off, or not said (off, unless the environment already hosts it: step 3).
readonly web=${LISTORA_WEB:-}
case "$web" in
  on | off | "") ;;
  *)
    echo "deploy-personal: LISTORA_WEB must be on or off" >&2
    exit 2
    ;;
esac
readonly web_origin="https://app.${LISTORA_DOMAIN:-}"
stacks=(registry network secrets data storage email auth migrate compute observability)
[[ "$web" != on ]] || stacks+=(web)
readonly stacks
owner_email=$(tr '[:upper:]' '[:lower:]' <<<"${LISTORA_OWNER_EMAIL:-}")
readonly owner_email
readonly code_only ci
if [[ "$ci" == true ]]; then
  [[ -z "$profile" ]] || { echo "deploy-personal: --ci uses the ambient credentials; drop --profile" >&2; exit 2; }
  [[ "$code_only" == false ]] || { echo "deploy-personal: --ci runs the full deploy; drop --code-only" >&2; exit 2; }
fi
# Checks only, never changes: the bootstrap and its policies, which only an administrator updates.
verify_only=false
[[ "$code_only" == false && "$ci" == false ]] || verify_only=true
readonly verify_only
# How to deploy what this run refuses to change.
if [[ "$ci" == true ]]; then
  full_deploy="deploy from a Mac with administrator credentials: scripts/deploy-personal.sh --profile <profile>"
else
  full_deploy="deploy in full (without --code-only)"
fi
readonly full_deploy

workdir=$(mktemp -d)
trap 'rm -rf "$workdir"' EXIT

step_number=0
step() {
  step_number=$((step_number + 1))
  printf '\n==> %d. %s\n' "$step_number" "$*"
}
info() { printf '    %s\n' "$*"; }
would() { printf '    would run: %s\n' "$*"; }
fail() {
  printf '\ndeploy-personal: FAILED: %s\n' "$*" >&2
  # GitHub Actions shows ::error:: lines as annotations of the run.
  [[ -z "${GITHUB_ACTIONS:-}" ]] || printf '::error::deploy-personal: %s\n' "$*" >&2
  exit 1
}

# Every AWS call names the profile and region; nothing is exported. With --ci there is no
# profile: the ambient credentials (the deploy role's session) are used as they are.
profile_args=()
aws_env=(AWS_REGION="$region")
if [[ -n "$profile" ]]; then
  profile_args=(--profile "$profile")
  aws_env+=(AWS_PROFILE="$profile")
fi
readonly profile_args aws_env
aws_() { aws ${profile_args[@]+"${profile_args[@]}"} --region "$region" "$@"; }
# cdk reads an SSO profile's cached access token, which lasts about an hour, and cannot renew
# it, while the AWS CLI keeps working from its own cached role credentials. So cdk gets its
# credentials from the CLI: a private AWS config in the work directory (removed on exit) holds
# one profile whose credential_process asks the CLI for the profile's credentials. Nothing is
# exported or written to disk but that config, which holds no credentials.
readonly cdk_profile=listora-deploy-cdk
cdk_config() {
  local source_config=${AWS_CONFIG_FILE:-$HOME/.aws/config}
  (umask 077 && printf '[profile %s]\ncredential_process = env AWS_CONFIG_FILE="%s" aws configure export-credentials --profile %s --format process\nregion = %s\n' \
    "$cdk_profile" "$source_config" "$profile" "$region" >"$workdir/aws-config")
}
cdk_() {
  if [[ "$ci" == true ]]; then
    aws_ sts get-caller-identity >/dev/null || fail "the deploy role's session has expired"
    (cd infra && npx cdk "$@" --no-notices --no-version-reporting)
    return
  fi
  aws_ sts get-caller-identity >/dev/null ||
    fail "the sign-in of profile $profile has expired; run aws sso login --profile $profile and run this again"
  [[ -e "$workdir/aws-config" ]] || cdk_config
  (cd infra && AWS_CONFIG_FILE="$workdir/aws-config" npx cdk "$@" --profile "$cdk_profile" --no-notices --no-version-reporting)
}

# --- 1. Local checks --------------------------------------------------------------------------
step "Local checks"
for tool in node npx jq aws git; do
  command -v "$tool" >/dev/null || fail "$tool is not installed"
done
if [[ "$dry_run" == false ]]; then
  [[ -n "$profile" || "$ci" == true ]] || fail "name the AWS profile of account $EXPECTED_ACCOUNT with --profile"
  command -v "$container_cli" >/dev/null ||
    fail "$container_cli is not installed (or set LISTORA_CONTAINER_CLI)"
  "$container_cli" info >/dev/null 2>&1 || fail "$container_cli is not running"
fi
dirty=$(git status --porcelain)
if [[ -n "$dirty" ]]; then
  [[ "$dry_run" == true ]] || fail "the checkout has uncommitted changes; the image tag must name the deployed code"
  info "warning: uncommitted changes (a real deploy refuses this)"
fi
image_tag=$(git rev-parse HEAD)
readonly image_tag
if [[ "$ci" == true ]]; then
  info "commit $image_tag, region $region, the ambient credentials (--ci)"
else
  info "commit $image_tag, region $region, profile ${profile:-(none)}"
fi

[[ -n "$owner_email" ]] ||
  fail "set LISTORA_OWNER_EMAIL to the email address you sign in to the app with (the only account the deployed app accepts)"
# The run's log is public in a public repository: GitHub masks the address (as written here,
# lowercase) wherever it would appear.
[[ -z "${GITHUB_ACTIONS:-}" ]] || echo "::add-mask::$owner_email"
info "owner (who invites everyone else): $owner_email"

# The website's files: a folder already built (LISTORA_WEB_DIST), or apps/web, built below.
web_dist=${LISTORA_WEB_DIST:-}
if [[ "$web" == on ]]; then
  [[ -n "${LISTORA_DOMAIN:-}" && -n "${LISTORA_HOSTED_ZONE_ID:-}" ]] ||
    fail "LISTORA_WEB=on needs LISTORA_DOMAIN and LISTORA_HOSTED_ZONE_ID: the website is app.<domain>"
  [[ -f apps/web/tools/bundle-guard.ts ]] || fail "LISTORA_WEB=on, but this checkout has no web app (apps/web)"
  if [[ -n "$web_dist" ]]; then
    [[ -f "$web_dist/index.html" ]] || fail "LISTORA_WEB_DIST ($web_dist) has no index.html: it is not a built website"
    info "website: on, at $web_origin, from the built folder $web_dist"
  else
    info "website: on, at $web_origin, built from apps/web"
  fi
else
  info "website: off (LISTORA_WEB is not on): no web stack, no web app client, no allowed origin"
fi

anthropic_key=""
if [[ "$ci" == true ]]; then
  info "Anthropic key: the one stored in listora/$ENVIRONMENT/anthropic-api-key is kept (--ci)"
else
  [[ -r "$anthropic_env" ]] || fail "no Anthropic key file at $anthropic_env"
  anthropic_key=$(sed -n 's/^ANTHROPIC_API_KEY=//p' "$anthropic_env" | tail -n 1 | sed -e 's/^["'\'']//' -e 's/["'\'']$//')
  [[ -n "$anthropic_key" ]] || fail "$anthropic_env has no ANTHROPIC_API_KEY= line"
  info "Anthropic key found in $anthropic_env (${#anthropic_key} characters, not shown)"
fi

# --- 2. Account ------------------------------------------------------------------------------
step "Verify the AWS account is $EXPECTED_ACCOUNT"
[[ "$EXPECTED_ACCOUNT" =~ ^[0-9]{12}$ ]] ||
  fail "EXPECTED_ACCOUNT in scripts/deploy-personal.sh must be the account's 12 digits, not '$EXPECTED_ACCOUNT'"
[[ "$EXPECTED_ACCOUNT" != "$UNPINNED_ACCOUNT" ]] ||
  info "warning: no account is pinned yet, so a real deploy refuses every account; set EXPECTED_ACCOUNT in scripts/deploy-personal.sh to the account's 12 digits and commit"
if [[ "$dry_run" == true ]]; then
  if [[ "$ci" == true ]]; then
    would "aws sts get-caller-identity  (refuse unless $EXPECTED_ACCOUNT)"
  else
    would "aws sts get-caller-identity --profile ${profile:-<profile>}  (refuse unless $EXPECTED_ACCOUNT)"
  fi
else
  credentials="profile $profile"
  [[ "$ci" == false ]] || credentials="the ambient credentials"
  hint=" (sign in first, for example aws sso login --profile $profile)"
  [[ "$ci" == false ]] || hint=""
  account=$(aws_ sts get-caller-identity --query Account --output text) ||
    fail "cannot read the identity of $credentials$hint"
  [[ "$account" == "$EXPECTED_ACCOUNT" ]] ||
    fail "$credentials is account $account, not $EXPECTED_ACCOUNT (EXPECTED_ACCOUNT in scripts/deploy-personal.sh); refusing to deploy"
  info "$credentials is account $account"
fi

# --- 3. Zones and existing stacks ------------------------------------------------------------
step "Check the availability zones and the existing stacks"
zones=${LISTORA_AVAILABILITY_ZONES:-}
compute_existed=false
# The email stack creates the owner's SES identity unless the account already has one that no
# Listora stack owns (CloudFormation refuses to create an identity that exists, and the script
# never takes over or changes a resource it did not make).
owner_identity=${LISTORA_OWNER_EMAIL_IDENTITY:-create}
if [[ "$dry_run" == true ]]; then
  would "aws ec2 describe-availability-zones  (refuse a zone without API Gateway VPC links, use1-az3)"
  would "aws sesv2 get-email-identity --email-identity $owner_email  (an identity no Listora stack owns is left alone: ownerEmailIdentity=existing)"
  would "aws cloudformation describe-stacks --stack-name listora-$ENVIRONMENT-<each stack>  (refuse a failed or busy stack)"
else
  zone_table=$(aws_ ec2 describe-availability-zones --filters Name=state,Values=available \
    --query 'AvailabilityZones[].[ZoneName,ZoneId]' --output text)
  if [[ -z "$zones" ]]; then
    first_two=$(head -n 2 <<<"$zone_table")
    if grep -q 'use1-az3' <<<"$first_two"; then
      suggestion=$(awk '$2 != "use1-az3" { print $1 }' <<<"$zone_table" | head -n 2 | paste -sd, -)
      fail "the region's first two zones include use1-az3, which has no API Gateway VPC links; set LISTORA_AVAILABILITY_ZONES=$suggestion (and keep it for every later deploy)"
    fi
    info "zones: the region's first two ($(awk '{ print $1 "=" $2 }' <<<"$first_two" | paste -sd' ' -))"
  else
    for zone in ${zones//,/ }; do
      id=$(awk -v name="$zone" '$1 == name { print $2 }' <<<"$zone_table")
      [[ -n "$id" ]] || fail "zone $zone is not an available zone of $region"
      [[ "$id" != use1-az3 ]] || fail "zone $zone is use1-az3, which has no API Gateway VPC links"
    done
    info "zones: $zones"
  fi
  # All at once (each call takes a second or two), then checked in order.
  pids=()
  for name in "${stacks[@]}"; do
    aws_ cloudformation describe-stacks --stack-name "listora-$ENVIRONMENT-$name" --output json \
      >"$workdir/stack-$name.json" 2>"$workdir/stack-$name.err" &
    pids+=("$!")
  done
  for index in "${!stacks[@]}"; do
    name=${stacks[$index]}
    stack="listora-$ENVIRONMENT-$name"
    if ! wait "${pids[$index]}"; then
      grep -q 'does not exist' "$workdir/stack-$name.err" || fail "cannot describe $stack: $(cat "$workdir/stack-$name.err")"
      [[ "$code_only" == false ]] ||
        fail "$stack does not exist yet, so --code-only has nothing to update; deploy in full (without --code-only)"
      continue
    fi
    status=$(jq -r '.Stacks[0].StackStatus' "$workdir/stack-$name.json")
    case "$status" in
      *_IN_PROGRESS) fail "$stack is $status; wait for it to finish, then run this again" ;;
      ROLLBACK_COMPLETE | *_FAILED)
        fail "$stack is $status and needs a person to look at it (infra/README.md, Rollback); nothing was changed"
        ;;
    esac
    [[ "$name" != compute ]] || compute_existed=true
    info "$stack: $status"
  done
  # The website is never taken down by leaving a setting out: without LISTORA_WEB=on this deploy
  # would remove the web app client and the allowed origin of an environment that hosts it. An
  # environment hosts it when its user pool has the web app client (the auth stack's WebClientId
  # output), which is read from the description fetched above: a deploy without the website
  # asks AWS nothing it did not ask before there was one.
  if [[ "$web" != on && -s "$workdir/stack-auth.json" ]]; then
    hosted_client=$(jq -r '[.Stacks[0].Outputs // [] | .[] | select(.OutputKey == "WebClientId") | .OutputValue][0] // empty' "$workdir/stack-auth.json")
    if [[ -n "$hosted_client" ]]; then
      [[ "$web" == off ]] ||
        fail "this environment hosts the website (listora-$ENVIRONMENT-auth has its app client), but LISTORA_WEB is not set: set LISTORA_WEB=on (with LISTORA_DOMAIN and LISTORA_HOSTED_ZONE_ID) to keep the website, or LISTORA_WEB=off to switch it off on purpose (infra/README.md, The website); nothing was changed"
      info "this environment hosts the website and LISTORA_WEB=off: this deploy removes the web app client and the allowed origin, so nobody can sign in on the website; the web stack and its files stay until they are deleted by hand"
    fi
  fi
  if aws_ sesv2 get-email-identity --email-identity "$owner_email" >/dev/null 2>"$workdir/err"; then
    owned=$(aws_ cloudformation list-stack-resources --stack-name "listora-$ENVIRONMENT-email" \
      --query "StackResourceSummaries[?ResourceType=='AWS::SES::EmailIdentity'].PhysicalResourceId" \
      --output text 2>/dev/null || true)
    if grep -qx "$owner_email" <<<"${owned//$'\t'/$'\n'}"; then
      owner_identity=create
      info "SES identity $owner_email: managed by listora-$ENVIRONMENT-email"
    else
      owner_identity=existing
      info "SES identity $owner_email: already in the account outside Listora's stacks; left alone"
    fi
  else
    grep -q 'NotFoundException' "$workdir/err" || fail "cannot read the SES identity $owner_email: $(cat "$workdir/err")"
  fi
fi

# --- 4. Offline synthesis and template checks ------------------------------------------------
step "Synthesize the stacks offline with the real settings"
context=(--context "env=$ENVIRONMENT" --context "account=$EXPECTED_ACCOUNT" --context "region=$region"
  --context "imageTag=$image_tag" --context "ownerEmail=$owner_email"
  --context "ownerEmailIdentity=$owner_identity")
[[ -z "$zones" ]] || context+=(--context "availabilityZones=$zones")
[[ -z "${LISTORA_ALARM_EMAIL:-}" ]] || context+=(--context "alarmEmail=$LISTORA_ALARM_EMAIL")
[[ -z "${LISTORA_DOMAIN:-}" ]] || context+=(--context "domain=$LISTORA_DOMAIN")
[[ -z "${LISTORA_HOSTED_ZONE_ID:-}" ]] || context+=(--context "hostedZoneId=$LISTORA_HOSTED_ZONE_ID")
[[ "$web" != on ]] || context+=(--context "web=on")
# As npm run infra:synth does: no AWS credentials or configuration, so nothing can call AWS.
(cd infra && env -i PATH="$PATH" HOME="$HOME" AWS_CONFIG_FILE=/dev/null \
  AWS_SHARED_CREDENTIALS_FILE=/dev/null AWS_EC2_METADATA_DISABLED=true \
  npx cdk synth --quiet --no-notices --no-version-reporting --output "$ASSEMBLY" "${context[@]}") \
  >"$workdir/synth.log" 2>&1 || { cat "$workdir/synth.log" >&2; fail "cdk synth failed"; }
info "synthesized to infra/$ASSEMBLY (deployed as is, so what is checked here is what deploys)"
template() { echo "infra/$ASSEMBLY/listora-$ENVIRONMENT-$1.template.json"; }
for name in "${stacks[@]}"; do
  count=$(jq '.Resources | length' "$(template "$name")")
  types=$(jq -r '[.Resources[].Type | sub("^AWS::"; "")] | group_by(.) | map("\(length) \(.[0])") | join(", ")' "$(template "$name")")
  info "listora-$ENVIRONMENT-$name: $count resources ($types)"
done

container_env() {
  jq -r --arg container "$1" --arg key "$2" '.Resources[] | select(.Type == "AWS::ECS::TaskDefinition")
    | .Properties.ContainerDefinitions[] | select(.Name == $container)
    | .Environment[]? | select(.Name == $key) | .Value' "$(template compute)" | head -n 1
}
auth_driver=$(container_env api AUTH_DRIVER)
ai_provider=$(container_env api AI_PROVIDER)
# The dev driver writes sign-in codes to the API log and lets anyone ask for one, so it never
# runs here: personal signs in only with its user pool (docs/features/auth.md).
[[ "$auth_driver" == cognito ]] ||
  fail "the api container would run AUTH_DRIVER '$auth_driver'; personal signs in only with its Cognito user pool"
[[ "$(jq '[.Resources[] | select(.Type == "AWS::Cognito::UserPool") | .Properties.AdminCreateUserConfig.AllowAdminCreateUserOnly] == [true]' "$(template auth)")" == true ]] ||
  fail "the user pool would allow self sign-up"
[[ "$(jq -r '[.Resources[] | select(.Type == "AWS::Cognito::UserPoolUser") | .Properties.Username] | join(",")' "$(template auth)")" == "$owner_email" ]] ||
  fail "the user pool's only user the stack creates must be $owner_email"
# Everyone else joins only through an invite the owner made (docs/features/invites.md).
[[ "$(container_env api SIGN_UP)" == invite && "$(container_env api SIGN_UP_OWNER_EMAIL)" == "$owner_email" ]] ||
  fail "the api container must allow sign-up only through invites, with $owner_email the owner"
info "sign-in: the Cognito user pool, no self sign-up, $owner_email the owner, others by invite only"
[[ "$ai_provider" != fake && -n "$ai_provider" ]] || fail "the api container would run the fake AI provider"
[[ "$(container_env worker AI_PROVIDER)" == "$ai_provider" ]] || fail "the worker's AI_PROVIDER differs from the api's"
info "api: AUTH_DRIVER=$auth_driver, AI_PROVIDER=$ai_provider (the fake AI is off)"
[[ "$(jq '[.Resources[] | select(.Type == "AWS::RDS::DBInstance") | .Properties.DeletionProtection] | all' "$(template data)")" == true ]] ||
  fail "the database would deploy without deletion protection"
info "database: deletion protection on"
# The website: the API answers its exact origin and no pattern, and the bucket of its files
# answers nobody but its own distribution. Off, the API answers no page at all.
allowed_origins=$(container_env api WEB_ORIGINS)
if [[ "$web" == on ]]; then
  [[ "$allowed_origins" == "$web_origin" ]] ||
    fail "the api container would answer the origins '$allowed_origins', not exactly $web_origin"
  # The API refuses to start with a web origin unless it is told which tokens are a browser's.
  [[ -n "$(container_env api COGNITO_WEB_CLIENT_IDS)" ]] ||
    fail "the api container would answer the website's origin without naming the web app client (COGNITO_WEB_CLIENT_IDS)"
  jq -e '[.Resources[] | select(.Type == "AWS::S3::Bucket") | .Properties.PublicAccessBlockConfiguration
      | (.BlockPublicAcls and .BlockPublicPolicy and .IgnorePublicAcls and .RestrictPublicBuckets)]
    | length == 1 and all' "$(template web)" >/dev/null ||
    fail "the website bucket would deploy without all public access blocked"
  jq -e '[.Resources[] | select(.Type == "AWS::S3::BucketPolicy") | .Properties.PolicyDocument.Statement[]
      | select(.Effect == "Allow")]
    | length == 1 and .[0].Action == "s3:GetObject"
      and .[0].Principal == {"Service": "cloudfront.amazonaws.com"}
      and (.[0].Condition.StringEquals["AWS:SourceArn"] | tostring | test("distribution/"))' \
    "$(template web)" >/dev/null ||
    fail "the website bucket's policy would let more than its own distribution read it"
  info "website: $web_origin; its bucket blocks all public access and only its distribution reads it; the API answers that origin only"
else
  [[ -z "$allowed_origins" && -z "$(container_env api COGNITO_WEB_CLIENT_IDS)" ]] ||
    fail "the api container would answer the origins '$allowed_origins' or accept a web app client, but the website is off"
fi

node infra/src/deploy/execution-policy.ts "$ENVIRONMENT" "$EXPECTED_ACCOUNT" >"$workdir/policy.json"
info "restricted CDK execution policy $policy_name: $(jq '.Statement | length' "$workdir/policy.json") statements, $(jq -c '[.Statement[0].Action[] | sub(":\\*$"; "")]' "$workdir/policy.json")"
node infra/src/deploy/execution-policy.ts "$ENVIRONMENT" "$EXPECTED_ACCOUNT" boundary >"$workdir/boundary.json"
# Every role a deploy creates carries the boundary, or the execution policy refuses it mid-deploy.
for name in "${stacks[@]}"; do
  jq -e --arg boundary ":policy/$boundary_name" \
    '[.Resources[] | select(.Type == "AWS::IAM::Role") | .Properties.PermissionsBoundary | tostring | contains($boundary)] | all' \
    "$(template "$name")" >/dev/null ||
    fail "a role of listora-$ENVIRONMENT-$name would deploy without the role boundary $boundary_name"
done
info "role boundary $boundary_name: on every role of the stacks, no IAM"
node infra/src/deploy/bootstrap-template.ts "$ENVIRONMENT" >"$workdir/bootstrap.yaml"
template_hash=$(node infra/src/deploy/bootstrap-template.ts "$ENVIRONMENT" hash)
readonly template_hash
info "bootstrap template $template_hash: the deploy role changes only listora-$ENVIRONMENT-* stacks"

# What may be uploaded as the website: only a folder the web app's own bundle guard passes
# (docs/features/web.md, What must never be in the built files): no source map, no dev sign-in,
# no key, no data file, and nothing loaded from another site. The build runs the guard too; the
# deploy runs it on the very folder it uploads.
check_web_files() {
  node apps/web/tools/bundle-guard.ts "$1" ||
    fail "the web app's bundle guard refused $1 (see above), so it is not uploaded; nothing was changed"
}
if [[ "$web" == on ]]; then
  # Here, before this run changes anything in AWS, so a build that fails changes nothing.
  step "Build the website's files"
  if [[ -n "$web_dist" ]]; then
    info "the built folder $web_dist (LISTORA_WEB_DIST) is uploaded as it is"
  elif [[ "$dry_run" == true ]]; then
    would "npm run web:build  (the production build into apps/web/dist, without the dev sign-in, then the bundle guard on it)"
    would "node apps/web/tools/bundle-guard.ts apps/web/dist  (refuse a source map, the dev sign-in, a key, a data file, or anything loaded from another site)"
  else
    npm run web:build || fail "the website build failed; nothing was changed"
    web_dist=apps/web/dist
  fi
  [[ -z "$web_dist" ]] || check_web_files "$web_dist"
fi

# --- 5. Restricted CDK bootstrap -------------------------------------------------------------
# Listora's own bootstrap (infra/src/bootstrap.ts; infra/cdk.json makes every cdk command use
# it), so the account's default CDKToolkit and the apps that use it are never touched. Its
# template (infra/src/deploy/bootstrap-template.ts) lets the deploy role change only this
# environment's stacks; its execution policy requires the role boundary on every role.
readonly qualifier=listora
readonly toolkit=CDKToolkit-listora
step "Make sure Listora's CDK bootstrap ($toolkit) is its own template with the restricted execution policy"
bootstrap_flags="--qualifier $qualifier --toolkit-stack-name $toolkit --cloudformation-execution-policies $policy_arn --termination-protection"
# shellcheck disable=SC2206 # the flags above have no spaces inside a value
bootstrap=(cdk_ bootstrap "aws://$EXPECTED_ACCOUNT/$region" --app "$ASSEMBLY" --template "$workdir/bootstrap.yaml" $bootstrap_flags)
# The bootstrap template a deployed toolkit stack was made from (empty: the CDK default).
deployed_template() {
  jq -r '.Stacks[0].Outputs[]? | select(.OutputKey == "ListoraBootstrapTemplate") | .OutputValue' <<<"$1"
}
# Makes the managed policy $1 (ARN $2) the document in file $3, creating it with description $4.
ensure_policy() {
  local name=$1 arn=$2 document=$3 description=$4
  if aws_ iam get-policy --policy-arn "$arn" --output json >"$workdir/existing-policy.json" 2>"$workdir/err"; then
    local version versions
    version=$(jq -r '.Policy.DefaultVersionId' "$workdir/existing-policy.json")
    aws_ iam get-policy-version --policy-arn "$arn" --version-id "$version" \
      --query PolicyVersion.Document --output json >"$workdir/current.json"
    if [[ "$(jq -S . "$workdir/current.json")" == "$(jq -S . "$document")" ]]; then
      info "$name is up to date ($version)"
      return
    fi
    [[ "$verify_only" == false ]] ||
      fail "$name differs from the committed document (infra/src/deploy/execution-policy.ts); to update it, $full_deploy"
    versions=$(aws_ iam list-policy-versions --policy-arn "$arn" --query 'length(Versions)' --output text)
    [[ "$versions" -lt 5 ]] ||
      fail "$name already has 5 versions; delete an old non-default one, then run this again"
    aws_ iam create-policy-version --policy-arn "$arn" \
      --policy-document "file://$document" --set-as-default >/dev/null
    info "$name updated to the committed document"
  else
    grep -q 'NoSuchEntity' "$workdir/err" || fail "cannot read $arn: $(cat "$workdir/err")"
    [[ "$verify_only" == false ]] || fail "$name does not exist yet; $full_deploy"
    aws_ iam create-policy --policy-name "$name" --description "$description" \
      --policy-document "file://$document" --tags Key=project,Value=listora >/dev/null
    info "created $name"
  fi
}
if [[ "$dry_run" == true && "$verify_only" == true ]]; then
  would "aws cloudformation describe-stacks --stack-name $toolkit; aws iam get-policy-version --policy-arn $policy_arn; aws iam get-policy-version --policy-arn $boundary_arn  (refuse unless all are current: $([[ "$ci" == true ]] && echo --ci || echo --code-only) changes none)"
elif [[ "$dry_run" == true ]]; then
  would "aws iam create-policy --policy-name $boundary_name --policy-document file://<the boundary above>  (or a new default version when it differs)"
  would "aws iam create-policy --policy-name $policy_name --policy-document file://<the policy above>  (or a new default version when it differs)"
  would "npx cdk bootstrap aws://$EXPECTED_ACCOUNT/$region --profile <profile> --template <the template above> $bootstrap_flags  (when $toolkit does not exist, or with --force when it is another template; refuse one with another policy)"
else
  # First, before changing anything: an existing bootstrap must be this restricted one.
  bootstrapped=false
  template_current=false
  if toolkit_stack=$(aws_ cloudformation describe-stacks --stack-name "$toolkit" --output json 2>"$workdir/err"); then
    policies=$(jq -r '.Stacks[0].Parameters[]? | select(.ParameterKey == "CloudFormationExecutionPolicies") | .ParameterValue' <<<"$toolkit_stack")
    [[ "$policies" == "$policy_arn" ]] ||
      fail "$toolkit runs CloudFormation with '${policies:-AdministratorAccess (the default)}', not $policy_arn; re-bootstrap it on purpose: npx cdk bootstrap aws://$EXPECTED_ACCOUNT/$region --profile $profile --template <(node src/deploy/bootstrap-template.ts $ENVIRONMENT) --force $bootstrap_flags"
    bootstrapped=true
    deployed_hash=$(deployed_template "$toolkit_stack")
    if [[ "$deployed_hash" == "$template_hash" ]]; then
      template_current=true
    else
      [[ "$verify_only" == false ]] ||
        fail "$toolkit is not Listora's current bootstrap template ($template_hash; deployed: ${deployed_hash:-the CDK default}); to update it, $full_deploy"
    fi
  else
    grep -q 'does not exist' "$workdir/err" || fail "cannot describe $toolkit: $(cat "$workdir/err")"
    [[ "$verify_only" == false ]] || fail "$toolkit does not exist yet; $full_deploy"
  fi
  # The boundary first: the execution policy requires it on every role it creates or changes.
  ensure_policy "$boundary_name" "$boundary_arn" "$workdir/boundary.json" \
    "Listora $ENVIRONMENT: the permissions boundary of every role the stacks create (infra/src/deploy/execution-policy.ts)"
  ensure_policy "$policy_name" "$policy_arn" "$workdir/policy.json" \
    "Listora $ENVIRONMENT: what CloudFormation may change in CDK deploys (infra/src/deploy/execution-policy.ts)"

  if [[ "$template_current" == true ]]; then
    info "$toolkit uses $policy_arn and Listora's bootstrap template ($template_hash)"
  else
    # cdk skips, with only a warning, a toolkit stack made from another template unless forced.
    if [[ "$bootstrapped" == true ]]; then
      "${bootstrap[@]}" --force || fail "cdk bootstrap failed"
    else
      "${bootstrap[@]}" || fail "cdk bootstrap failed"
    fi
    toolkit_stack=$(aws_ cloudformation describe-stacks --stack-name "$toolkit" --output json) ||
      fail "cannot describe $toolkit after the bootstrap"
    [[ "$(deployed_template "$toolkit_stack")" == "$template_hash" ]] ||
      fail "cdk bootstrap did not make $toolkit Listora's bootstrap template ($template_hash)"
    info "bootstrapped $toolkit with $policy_arn and Listora's bootstrap template ($template_hash)"
  fi
fi

deploy_stacks() {
  local names=()
  for name in "$@"; do names+=("listora-$ENVIRONMENT-$name"); done
  if [[ "$dry_run" == true ]]; then
    would "npx cdk deploy --app $ASSEMBLY --require-approval never ${names[*]}"
  else
    cdk_ deploy --app "$ASSEMBLY" --require-approval never "${names[@]}" || fail "cdk deploy of ${names[*]} failed (CloudFormation rolled the failed stack back; see infra/README.md, Rollback)"
  fi
}

# --- The deployed services, read and moved directly (ECS) --------------------------------------
stack_output() {
  aws_ cloudformation describe-stacks --stack-name "listora-$ENVIRONMENT-$1" \
    --query "Stacks[0].Outputs[?OutputKey=='$2'].OutputValue" --output text
}
compute_output() { stack_output compute "$1"; }
# The task definition CloudFormation made for the stack's one task, the migrate stack's.
stack_task_definition() {
  aws_ cloudformation list-stack-resources --stack-name "listora-$ENVIRONMENT-$1" \
    --query "StackResourceSummaries[?ResourceType=='AWS::ECS::TaskDefinition'].PhysicalResourceId" \
    --output text
}
# One "<service> <task definition>" line per service of the compute stack, with the task
# definition CloudFormation made for it: the synthesized template names each service and the
# logical id of its task definition, and the stack's resources give that id's ARN.
service_task_definitions() {
  aws_ cloudformation list-stack-resources --stack-name "listora-$ENVIRONMENT-compute" \
    --query "StackResourceSummaries[?ResourceType=='AWS::ECS::TaskDefinition'].[LogicalResourceId,PhysicalResourceId]" \
    --output json >"$workdir/task-definitions.json" || return 1
  jq -r --slurpfile ids "$workdir/task-definitions.json" '
    ($ids[0] | map({key: .[0], value: .[1]}) | from_entries) as $arns
    | .Resources[] | select(.Type == "AWS::ECS::Service")
    | "\(.Properties.ServiceName) \($arns[.Properties.TaskDefinition.Ref] // "unknown")"' "$(template compute)"
}
running_task_definition() {
  aws_ ecs describe-services --cluster "$cluster" --services "$1" \
    --query 'services[0].taskDefinition' --output text
}
# The image tags a task definition runs, one per line (the commit's tag, for every container).
image_tags() {
  aws_ ecs describe-task-definition --task-definition "$1" \
    --query 'taskDefinition.containerDefinitions[].image' --output text |
    tr '\t' '\n' | sed 's/.*://' | sort -u
}
# The commit the services run now, from their images (empty when they run several, or before
# the first deploy). A --code-only deploy compares the migrations against it, and the build
# reuses its images' layers.
deployed_commit() {
  local tags="" service definition
  while read -r service definition <&3; do
    tags+=$(image_tags "$(running_task_definition "$service")")$'\n'
  done 3<<<"$(service_task_definitions)"
  tags=$(sort -u <<<"$tags" | sed '/^$/d')
  [[ "$tags" == *$'\n'* ]] || echo "$tags"
}
# Registers a revision of task definition $1 that runs this commit's images; everything else
# (roles, environment, secrets, sizes, health checks, logging, tags) stays as CloudFormation
# made it. Prints the new revision's ARN.
register_revision() {
  aws_ ecs describe-task-definition --task-definition "$1" --include TAGS --output json \
    >"$workdir/definition.json" || return 1
  jq --arg repositories "$registry/listora/" --arg tag "$image_tag" '
    .tags as $tags
    | .taskDefinition
    | del(.taskDefinitionArn, .revision, .status, .requiresAttributes, .compatibilities,
        .registeredAt, .registeredBy, .deregisteredAt)
    | .containerDefinitions |= map(
        if (.image | startswith($repositories)) then .image |= sub(":[^:]+$"; ":" + $tag) else . end)
    | if ($tags | length) > 0 then .tags = $tags else . end' "$workdir/definition.json" \
    >"$workdir/revision.json"
  aws_ ecs register-task-definition --cli-input-json "file://$workdir/revision.json" \
    --query taskDefinition.taskDefinitionArn --output text
}
# Waits until service $1 runs task definition $2 and nothing else (its rollout COMPLETED), 10
# minutes at most. When the circuit breaker rolls the deployment back, this fails: a deploy
# never reports tasks that did not start as deployed.
wait_for_rollout() {
  local state=""
  for _ in $(seq 120); do
    state=$(aws_ ecs describe-services --cluster "$cluster" --services "$1" --output json | jq -r --arg arn "$2" '
      (.services[0].deployments // []) as $all
      | ($all | map(select(.status == "PRIMARY")) | .[0]) as $primary
      | if $primary == null then "missing"
        elif $primary.taskDefinition != $arn then
          "rolled-back \($all | map(select(.taskDefinition == $arn)) | .[0].rolloutStateReason // "no reason given")"
        elif $primary.rolloutState == "FAILED" then "failed \($primary.rolloutStateReason // "no reason given")"
        elif $primary.rolloutState == "COMPLETED" and ($all | length) == 1 then "done"
        else "waiting (\($primary.runningCount) of \($primary.desiredCount) tasks running)" end') ||
      fail "cannot read the $1 service"
    case "$state" in
      done) return 0 ;;
      missing) fail "the $1 service has no deployment" ;;
      rolled-back*) fail "ECS rolled the $1 service back to its previous task definition: ${state#rolled-back } (logs: /listora/$ENVIRONMENT/<container>)" ;;
      failed*) fail "the $1 service's deployment failed: ${state#failed }" ;;
    esac
    sleep 5
  done
  fail "the $1 service has not finished its deployment after 10 minutes: $state"
}
start_rollout() {
  aws_ ecs update-service --cluster "$cluster" --service "$1" --task-definition "$2" >/dev/null ||
    fail "cannot update the $1 service"
}

# --- Health and rollback ------------------------------------------------------------------------
# Polls <ApiUrl>/health/ready every 5 seconds, $1 times at most, until it answers 200 with the
# database ok; leaves the last answer in $ready.
ready=""
wait_ready() {
  ready=""
  for _ in $(seq "$1"); do
    if ready=$(curl --silent --fail --max-time 10 "$api_url/health/ready"); then break; fi
    sleep 5
  done
  [[ "$ready" == *'"database":"ok"'* ]]
}
# "<service> <task definition>" lines: what each service ran just before this release moved it,
# recorded so that a release that fails its health check can be put back. Empty before the
# first deploy, which has nothing to go back to.
previous_definitions=""
record_previous() {
  local service definition
  previous_definitions=""
  while read -r service definition <&3; do
    previous_definitions+="$service $(running_task_definition "$service")"$'\n'
  done 3<<<"$(service_task_definitions)"
}
# The release failed its health check or smoke test ($1): moves every service back to the task
# definition it ran before (a rollout like any other: the release's tasks serve until the
# previous ones are healthy), checks health again, and fails either way, so a rolled-back
# release is never reported as deployed. The stacks keep describing this commit; the next
# deploy replaces what the services run (infra/README.md, Rollback).
release_failed() {
  local reason=$1 service definition moved=()
  [[ -n "$previous_definitions" ]] ||
    fail "$reason; this is the first release, so there is none to roll back to"
  info "$reason; rolling back to the task definitions the services ran before this deploy"
  while read -r service definition <&3; do
    [[ -n "$service" && "$(running_task_definition "$service")" != "$definition" ]] || continue
    start_rollout "$service" "$definition"
    moved+=("$service" "$definition")
  done 3<<<"$previous_definitions"
  ((${#moved[@]} > 0)) ||
    fail "$reason; the services already ran these task definitions before this deploy, so there is nothing to roll back to"
  for ((index = 0; index < ${#moved[@]}; index += 2)); do
    wait_for_rollout "${moved[$index]}" "${moved[$((index + 1))]}"
    info "${moved[$index]}: back on ${moved[$((index + 1))]##*/}"
  done
  if wait_ready 60; then
    fail "$reason; rolled back: the services run the previous release again, which is healthy ($ready)"
  fi
  fail "$reason; rolled back, but the previous release is not healthy either: ${ready:-no answer} (logs: $api_log_group)"
}

deployed_tag=""
if [[ "$code_only" == true ]]; then
  # --- 6. What is deployed --------------------------------------------------------------------
  step "Compare with what is deployed (--code-only deploys no infrastructure change)"
  if [[ "$dry_run" == true ]]; then
    would "aws cloudformation get-template --stack-name listora-$ENVIRONMENT-<each stack>  (refuse unless each equals the synthesized one but for the image tag)"
    would "aws secretsmanager get-secret-value --secret-id listora/$ENVIRONMENT/anthropic-api-key  (refuse a new key)"
    would "aws ecs describe-services --cluster <ClusterName> --services <each service>  (the commit they run)"
  else
    # The image tag (the commit) is the one difference code makes to the templates.
    normalize='walk(if type == "string" and test("^:[0-9a-f]{40}$") then ":<image tag>" else . end)'
    pids=()
    for name in "${stacks[@]}"; do
      aws_ cloudformation get-template --stack-name "listora-$ENVIRONMENT-$name" --template-stage Original \
        --query TemplateBody --output json >"$workdir/deployed-$name.json" 2>"$workdir/deployed-$name.err" &
      pids+=("$!")
    done
    changed=()
    for index in "${!stacks[@]}"; do
      name=${stacks[$index]}
      wait "${pids[$index]}" ||
        fail "cannot read the template of listora-$ENVIRONMENT-$name: $(cat "$workdir/deployed-$name.err")"
      [[ "$(jq -S "$normalize" "$workdir/deployed-$name.json")" == "$(jq -S "$normalize" "$(template "$name")")" ]] ||
        changed+=("listora-$ENVIRONMENT-$name")
    done
    reasons=()
    ((${#changed[@]} == 0)) || reasons+=("the infrastructure differs from what is deployed in ${changed[*]}")
    current=$(aws_ secretsmanager get-secret-value --secret-id "listora/$ENVIRONMENT/anthropic-api-key" \
      --query SecretString --output text) || fail "cannot read listora/$ENVIRONMENT/anthropic-api-key"
    [[ "$current" == "$anthropic_key" ]] || reasons+=("the Anthropic key in $anthropic_env is new")
    unset current
    if ((${#reasons[@]} > 0)); then
      for reason in "${reasons[@]}"; do info "$reason"; done
      fail "this commit needs the full deploy (nothing was changed): scripts/deploy-personal.sh --profile $profile"
    fi
    info "every stack matches the synthesized templates but for the image tag, and the Anthropic key is unchanged"
    cluster=$(compute_output ClusterName)
    deployed_tag=$(deployed_commit) || fail "cannot read the services of $cluster"
    info "the services run ${deployed_tag:-several commits}"
  fi
fi

# --- 7. Registry and image -------------------------------------------------------------------
if [[ "$code_only" == false ]]; then
  step "Deploy the image repository"
  deploy_stacks registry
  if [[ "$dry_run" == false && "$compute_existed" == true ]]; then
    cluster=$(compute_output ClusterName)
    deployed_tag=$(deployed_commit) || deployed_tag=""
  fi
fi

# Tags the deployed image of repository listora/$1 with this commit, without pulling or pushing
# a layer. Fails (and the caller builds) when that image is gone, such as expired from the
# repository.
retag_image() {
  local manifest
  manifest=$(aws_ ecr batch-get-image --repository-name "listora/$1" --image-ids "imageTag=$deployed_tag" \
    --query 'images[0].[imageManifestMediaType,imageManifest]' --output text 2>/dev/null) || return 1
  local media_type=${manifest%%$'\t'*}
  manifest=${manifest#*$'\t'}
  [[ -n "$manifest" && "$manifest" != None ]] || return 1
  local media=()
  [[ "$media_type" == None ]] || media=(--image-manifest-media-type "$media_type")
  aws_ ecr put-image --repository-name "listora/$1" --image-tag "$image_tag" \
    --image-manifest "$manifest" ${media[@]+"${media[@]}"} >/dev/null
}

step "Build and push the application and browser runner images"
# The Dockerfile's `app` stage (api, worker, migrations) and `runner` stage (the same sources with
# headless Chromium), each in its own repository, as .github/workflows/deploy.yml builds them.
# ECS runs the tasks on X86_64 (infra/src/stacks/compute-stack.ts), whatever this machine is.
# Each image carries its layer cache (inline), and a build reuses the deployed images' layers as
# well as the builder's own cache, so only the layers whose inputs changed are built and pushed.
# When no image input changed since the commit the services run, both images are the deployed
# ones: ECR tags them with this commit too (the same digest, so no new image is stored).
images_unchanged=false
if [[ "$dry_run" == false && -n "$deployed_tag" ]] && git cat-file -e "$deployed_tag^{commit}" 2>/dev/null &&
  git diff --quiet "$deployed_tag" HEAD -- "${IMAGE_INPUTS[@]}"; then
  images_unchanged=true
  info "no image input changed since ${deployed_tag:0:12}, which the services run"
fi
[[ "$dry_run" == true ]] || aws_ ecr get-login-password |
  "$container_cli" login --username AWS --password-stdin "$registry" >/dev/null ||
  fail "cannot log in to $registry"
for target in app runner; do
  target_image="$registry/listora/$target:$image_tag"
  cache=(--cache-to type=inline)
  if [[ -n "$deployed_tag" ]]; then
    cache+=(--cache-from "type=registry,ref=$registry/listora/$target:$deployed_tag")
    [[ "$target" == app ]] || cache+=(--cache-from "type=registry,ref=$registry/listora/app:$deployed_tag")
  fi
  if [[ "$dry_run" == true ]]; then
    would "aws ecr describe-images --repository-name listora/$target --image-ids imageTag=$image_tag  (skip the build when it exists)"
    would "git diff --quiet <the deployed commit> HEAD -- <the image inputs>  (none changed: aws ecr put-image tags the deployed $target image with this commit instead of building)"
    would "$container_cli build --platform linux/amd64 --target $target --tag $target_image ${cache[*]} [--cache-from <the deployed $target image>] ."
    would "$container_cli push $target_image"
  elif aws_ ecr describe-images --repository-name "listora/$target" --image-ids "imageTag=$image_tag" >/dev/null 2>&1; then
    info "$target_image already exists; reusing it"
  elif [[ "$images_unchanged" == true ]] && retag_image "$target"; then
    info "$target: tagged the deployed image ${deployed_tag:0:12} with $image_tag (nothing to build)"
  else
    "$container_cli" build --platform linux/amd64 --target "$target" --tag "$target_image" "${cache[@]}" . ||
      fail "the $target image build failed"
    "$container_cli" push "$target_image" || fail "the $target image push failed"
  fi
done

if [[ "$code_only" == true ]]; then
  # --- 8. Migrations, only new ones ---------------------------------------------------------
  step "Run the schema migrations if the commit changes any"
  if [[ "$dry_run" == true ]]; then
    would "git diff --quiet <the deployed commit> HEAD -- $MIGRATIONS  (skip when none changed)"
    would "aws ecs register-task-definition  (the migrate stack's task definition with this commit's image)"
    would "${aws_env[*]} scripts/run-migrations.sh $ENVIRONMENT deploy-personal-${image_tag:0:12} <that revision>"
  elif [[ -n "$deployed_tag" ]] && git cat-file -e "$deployed_tag^{commit}" 2>/dev/null &&
    git diff --quiet "$deployed_tag" HEAD -- "$MIGRATIONS"; then
    info "no migration changed since ${deployed_tag:0:12}, which the services run; skipped"
  else
    if [[ -z "$deployed_tag" ]]; then
      info "the services run several commits, so the migrations run"
    elif ! git cat-file -e "$deployed_tag^{commit}" 2>/dev/null; then
      info "this checkout does not have ${deployed_tag:0:12}, which the services run, so the migrations run"
    else
      info "$MIGRATIONS changed since ${deployed_tag:0:12}, which the services run"
    fi
    migrate_definition=$(stack_task_definition migrate) || fail "cannot read listora-$ENVIRONMENT-migrate"
    migrate_revision=$(register_revision "$migrate_definition") ||
      fail "cannot register a revision of $migrate_definition"
    info "migrate task: ${migrate_revision##*/}"
    env "${aws_env[@]}" scripts/run-migrations.sh "$ENVIRONMENT" "deploy-personal-${image_tag:0:12}" "$migrate_revision" ||
      fail "the schema migrations failed; no new service task started (logs: /listora/$ENVIRONMENT/migrate)"
  fi

  # --- 9. Services ----------------------------------------------------------------------------
  step "Move the services to the new images (ECS directly; CloudFormation is not involved)"
  if [[ "$dry_run" == true ]]; then
    would "aws ecs register-task-definition  (each service's task definition from the compute stack, with this commit's images)"
    would "aws ecs update-service --cluster <ClusterName> --service <each service> --task-definition <its new revision>"
    would "aws ecs describe-services  (until each service runs only its new revision, 10 minutes at most; a rollback fails the deploy)"
  else
    definitions=$(service_task_definitions) || fail "cannot read the services of listora-$ENVIRONMENT-compute"
    record_previous
    moved=()
    while read -r service definition <&3; do
      [[ "$definition" != unknown ]] || fail "listora-$ENVIRONMENT-compute has no task definition for the $service service"
      if [[ "$(image_tags "$(running_task_definition "$service")")" == "$image_tag" ]]; then
        info "$service: already runs $image_tag"
        continue
      fi
      revision=$(register_revision "$definition") || fail "cannot register a revision of $definition"
      start_rollout "$service" "$revision"
      info "$service: rolling out ${revision##*/}"
      moved+=("$service" "$revision")
    done 3<<<"$definitions"
    for ((index = 0; index < ${#moved[@]}; index += 2)); do
      wait_for_rollout "${moved[$index]}" "${moved[$((index + 1))]}"
      info "${moved[$index]}: runs only ${moved[$((index + 1))]##*/}"
    done
  fi
else
  # --- 8. State stacks, the Anthropic key, and migrations ---------------------------------------
  step "Deploy the state stacks and the migration task"
  deploy_stacks network secrets registry data storage email migrate

  if [[ "$web" == on ]]; then
    # First, and empty the first time: no file is uploaded until the API has been seen to refuse
    # a stranger (the website steps at the end).
    step "Deploy the website's hosting (a private bucket and its CloudFront distribution; this uploads no file)"
    deploy_stacks web
  fi

  # The user pool emails the sign-in codes through SES, which (in its sandbox) sends only to
  # verified addresses. The email stack made the owner's address an SES identity, and SES emailed
  # them a link; until it is clicked, no code can reach them. With a domain, the codes come from
  # no-reply@<domain>, whose DKIM records verify the domain within minutes.
  identities=("$owner_email")
  [[ -z "${LISTORA_DOMAIN:-}" ]] || identities+=("$LISTORA_DOMAIN")
  step "Wait until SES has verified ${identities[*]} (the sign-in codes are emailed through SES)"
  if [[ "$dry_run" == true && "$ci" == true ]]; then
    would "aws sesv2 get-email-identity --email-identity <each of ${identities[*]}>  (refuse unless verified: --ci cannot wait for the link to be clicked)"
  elif [[ "$dry_run" == true ]]; then
    would "aws sesv2 get-email-identity --email-identity <each of ${identities[*]}>  (until it is verified, 30 minutes at most)"
  else
    for identity in "${identities[@]}"; do
      verified=false
      for attempt in $(seq 180); do
        status=$(aws_ sesv2 get-email-identity --email-identity "$identity" \
          --query VerifiedForSendingStatus --output text) || fail "cannot read the SES identity $identity"
        if [[ "$status" == True || "$status" == true ]]; then
          verified=true
          break
        fi
        # Nobody is there to click the link: the first deploy, which waits for it, is the one
        # from a Mac.
        [[ "$ci" == false ]] ||
          fail "SES has not verified $identity; the first deploy (which waits for the owner to click SES's link) runs from a Mac: scripts/deploy-personal.sh --profile <profile>"
        if [[ "$attempt" == 1 && "$identity" == "$owner_email" ]]; then
          info "waiting for you: open the email \"Amazon Web Services - Email Address Verification Request\" sent to $owner_email and click its link"
          info "(not there? resend it: aws ses verify-email-identity --email-address $owner_email --profile $profile --region $region)"
        fi
        sleep 10
      done
      [[ "$verified" == true ]] ||
        fail "SES has not verified $identity yet; click the verification link (or wait for the domain's DKIM records), then run this again"
      info "$identity: verified"
    done
  fi

  step "Deploy the user pool (sign-in for $owner_email only)"
  deploy_stacks auth

  step "Store the Anthropic key in Secrets Manager (listora/$ENVIRONMENT/anthropic-api-key)"
  secret_changed=false
  if [[ "$ci" == true ]]; then
    # The deploy role can neither read nor write the app's secrets.
    info "kept as stored (--ci); a new key is stored by the deploy from a Mac"
  elif [[ "$dry_run" == true ]]; then
    would "aws secretsmanager put-secret-value --secret-id listora/$ENVIRONMENT/anthropic-api-key --secret-string file://<private temp file>  (only when it differs; never printed)"
  else
    current=$(aws_ secretsmanager get-secret-value --secret-id "listora/$ENVIRONMENT/anthropic-api-key" \
      --query SecretString --output text) || fail "cannot read listora/$ENVIRONMENT/anthropic-api-key"
    if [[ "$current" == "$anthropic_key" ]]; then
      info "already set"
    else
      (umask 077 && printf '%s' "$anthropic_key" >"$workdir/anthropic")
      aws_ secretsmanager put-secret-value --secret-id "listora/$ENVIRONMENT/anthropic-api-key" \
        --secret-string "file://$workdir/anthropic" >/dev/null
      rm -f "$workdir/anthropic"
      secret_changed=true
      info "stored (not shown)"
    fi
    unset current
  fi

  step "Run the schema migrations"
  # The migrate stack's own task definition: after a --code-only deploy the family's newest
  # revision runs that deploy's image, which may not be this commit's.
  if [[ "$dry_run" == true ]]; then
    would "${aws_env[*]} scripts/run-migrations.sh $ENVIRONMENT deploy-personal-${image_tag:0:12} <the migrate stack's task definition>"
  else
    migrate_definition=$(stack_task_definition migrate) || fail "cannot read listora-$ENVIRONMENT-migrate"
    env "${aws_env[@]}" scripts/run-migrations.sh "$ENVIRONMENT" "deploy-personal-${image_tag:0:12}" "$migrate_definition" ||
      fail "the schema migrations failed; no new service task started (logs: /listora/$ENVIRONMENT/migrate)"
  fi

  # --- 9. Services ----------------------------------------------------------------------------
  step "Deploy the services and alarms"
  if [[ "$dry_run" == true ]]; then
    would "aws ecs describe-services --cluster <ClusterName> --services <each service>  (the task definitions to roll back to)"
  elif [[ "$compute_existed" == true ]]; then
    record_previous
  fi
  deploy_stacks compute observability
  if [[ "$dry_run" == false && "$compute_existed" == true ]]; then
    cluster=$(compute_output ClusterName)
    # CloudFormation updates a service only when its template changes, so after a --code-only
    # deploy, deploying the commit it last deployed (a rollback) would leave the service on the
    # newer images: point each service back at the task definition the stack made for it.
    definitions=$(service_task_definitions) || fail "cannot read the services of listora-$ENVIRONMENT-compute"
    moved=()
    while read -r service definition <&3; do
      [[ "$definition" != unknown && "$(running_task_definition "$service")" != "$definition" ]] || continue
      start_rollout "$service" "$definition"
      moved+=("$service" "$definition")
    done 3<<<"$definitions"
    for ((index = 0; index < ${#moved[@]}; index += 2)); do
      wait_for_rollout "${moved[$index]}" "${moved[$((index + 1))]}"
      info "${moved[$index]}: back on the stack's task definition ${moved[$((index + 1))]##*/}"
    done
    if [[ "$secret_changed" == true ]]; then
      # Tasks read secrets when they start, so running tasks need replacing to see the new key.
      for service in $(aws_ ecs list-services --cluster "$cluster" --query 'serviceArns[]' --output text); do
        aws_ ecs update-service --cluster "$cluster" --service "$service" --force-new-deployment >/dev/null
        aws_ ecs wait services-stable --cluster "$cluster" --services "$service"
      done
      info "restarted the services so they read the new Anthropic key"
    fi
  fi
fi

# --- 10. Health and smoke test ---------------------------------------------------------------
step "Wait for the API to be healthy"
if [[ "$dry_run" == true ]]; then
  would "aws cloudformation describe-stacks --stack-name listora-$ENVIRONMENT-compute  (the ApiUrl output)"
  would "curl <ApiUrl>/health/ready until it answers 200 with the database ok (10 minutes at most)"
  would "on a failed health check or smoke test: aws ecs update-service --cluster <ClusterName> --service <each service> --task-definition <what it ran before>, then the health check again; the deploy fails"
else
  api_url=$(compute_output ApiUrl)
  [[ "$api_url" == https://* ]] || fail "the compute stack has no ApiUrl output"
  wait_ready 120 || release_failed "$api_url never reported ready: ${ready:-no answer} (logs: $api_log_group)"
  info "$api_url/health/ready: $ready"
fi

# The owner pool has no smoke user, so the signed-in steps (create and delete an item) run only
# with LISTORA_SMOKE_ID_TOKEN, an ID token of the owner's (infra/README.md).
step "Smoke test (health, no access without a token, the dev sign-in off; with LISTORA_SMOKE_ID_TOKEN, create and delete an item)"
smoke=(node infra/src/deploy/smoke.ts --api-url)
smoke_auth=(--auth cognito)
# With the website: its page is refused without a token like anyone, in an answer it can read,
# and no other site's page is answered. A release that fails this is rolled back like any other.
[[ "$web" != on ]] || smoke_auth+=(--web-origin "$web_origin")
if [[ "$dry_run" == true ]]; then
  would "${aws_env[*]} ${smoke[*]} <ApiUrl> ${smoke_auth[*]}"
  [[ "$code_only" == true ]] ||
    would "aws cloudformation describe-stacks --stack-name listora-$ENVIRONMENT-<auth, storage>  (the UserPoolId, AppClientId, and PhotoCdnDomain outputs, to print the command that signs the app's settings file: node scripts/app-config/app-config.ts sign)"
else
  env "${aws_env[@]}" "${smoke[@]}" "$api_url" "${smoke_auth[@]}" ||
    release_failed "the smoke test failed against $api_url (see above)"
fi

# --- The website: denial first, then the files ---------------------------------------------------
# The order is fixed (docs/features/infra.md, The website). The hosting was deployed with no file
# in it, the API allows the website's origin, and the smoke test above saw the API refuse that
# origin's page without a token. Here the bucket's own address must refuse a stranger too; only
# then are the files uploaded; then the live site is checked. A failure at any point stops the
# deploy, which is then not reported as deployed.
if [[ "$web" == on ]]; then
  site_smoke=(node infra/src/deploy/smoke.ts --site)
  step "Website: see the bucket refuse a stranger, before any file is uploaded"
  if [[ "$dry_run" == true ]]; then
    would "aws cloudformation describe-stacks --stack-name listora-$ENVIRONMENT-web  (the WebUrl, WebBucketName, WebBucketDomainName, WebDistributionId, and WebIdleSignOutMinutes outputs)"
    would "${site_smoke[*]} before-upload --bucket-url https://<WebBucketDomainName>  (refuse to upload unless it answers 403 AccessDenied)"
  else
    web_bucket=$(stack_output web WebBucketName) || fail "cannot read listora-$ENVIRONMENT-web"
    web_bucket_host=$(stack_output web WebBucketDomainName)
    web_distribution=$(stack_output web WebDistributionId)
    web_idle_minutes=$(stack_output web WebIdleSignOutMinutes)
    for value in "$web_bucket" "$web_bucket_host" "$web_distribution" "$web_idle_minutes"; do
      [[ -n "$value" && "$value" != None ]] || fail "listora-$ENVIRONMENT-web lacks an output the upload needs"
    done
    [[ "$(stack_output web WebUrl)" == "$web_origin" ]] ||
      fail "listora-$ENVIRONMENT-web serves another address than $web_origin; no file was uploaded"
    # The page may reach only what its content security policy names: api.<domain>.
    [[ "$api_url" == "https://api.$LISTORA_DOMAIN" ]] ||
      fail "the API answers at $api_url, not https://api.$LISTORA_DOMAIN, which the website's pages are allowed to call; no file was uploaded"
    "${site_smoke[@]}" before-upload --bucket-url "https://$web_bucket_host" ||
      fail "the website bucket did not refuse a stranger (see above); no file was uploaded"
  fi

  step "Website: upload the files and config.json, and clear the distribution's cache"
  if [[ "$dry_run" == true ]]; then
    would "aws s3 sync ${web_dist:-apps/web/dist} s3://<WebBucketName> --delete --exclude config.json --exclude '*.map' --no-follow-symlinks"
    would "aws s3 cp <config.json: apiBaseUrl, photoBaseUrl, signIn (cognito, the region, the WebClientId output), idleSignOutMinutes> s3://<WebBucketName>/config.json"
    would "aws cloudfront create-invalidation --distribution-id <WebDistributionId> --paths '/*'  (and wait until it is done)"
  else
    photo_host=$(stack_output storage PhotoCdnDomain) || fail "cannot read listora-$ENVIRONMENT-storage"
    web_client_id=$(stack_output auth WebClientId) || fail "cannot read listora-$ENVIRONMENT-auth"
    [[ -n "$web_client_id" && "$web_client_id" != None ]] || fail "listora-$ENVIRONMENT-auth has no web app client; no file was uploaded"
    # Public settings only, in the shape the page reads (docs/features/web.md, config.json):
    # where the API and the photos are, and the pool's public client to sign in with.
    jq -n --arg api "$api_url" --arg photos "https://$photo_host" --arg region "$region" \
      --arg client "$web_client_id" --argjson idle "$web_idle_minutes" \
      '{apiBaseUrl: $api, photoBaseUrl: $photos, signIn: {driver: "cognito", region: $region, clientId: $client}, idleSignOutMinutes: $idle}' \
      >"$workdir/config.json" || fail "cannot write the website's config.json"
    aws_ s3 sync "$web_dist" "s3://$web_bucket" --delete --exclude config.json --exclude '*.map' \
      --no-follow-symlinks --only-show-errors || fail "the upload of the website's files failed"
    aws_ s3 cp "$workdir/config.json" "s3://$web_bucket/config.json" --content-type application/json \
      --only-show-errors || fail "the upload of the website's config.json failed"
    invalidation=$(aws_ cloudfront create-invalidation --distribution-id "$web_distribution" --paths '/*' \
      --query Invalidation.Id --output text) || fail "cannot clear the website distribution's cache"
    aws_ cloudfront wait invalidation-completed --distribution-id "$web_distribution" --id "$invalidation" ||
      fail "the website distribution's cache was not cleared in time"
    info "uploaded $web_dist and config.json to s3://$web_bucket, and cleared $web_distribution's cache"
  fi

  step "Website: check the live site (the app with its security headers, config.json, and the bucket still closed)"
  if [[ "$dry_run" == true ]]; then
    would "${site_smoke[*]} live --bucket-url https://<WebBucketDomainName> --site-url $web_origin --config <the config.json uploaded>"
  else
    "${site_smoke[@]}" live --bucket-url "https://$web_bucket_host" --site-url "$web_origin" \
      --config "$workdir/config.json" ||
      fail "the website's files are uploaded, but the live site failed its check (see above)"
  fi
fi

elapsed="$((SECONDS / 60))m $((SECONDS % 60))s"
if [[ "$dry_run" == true ]]; then
  if [[ "$ci" == true ]]; then
    printf '\ndeploy-personal: dry run ok; nothing was sent to AWS. Deploy with: scripts/deploy-personal.sh --ci\n'
  else
    printf '\ndeploy-personal: dry run ok; nothing was sent to AWS. Deploy with: scripts/deploy-personal.sh --profile <profile>%s\n' \
      "$([[ "$code_only" == false ]] || echo ' --code-only')"
  fi
elif [[ "$code_only" == true ]]; then
  printf '\ndeploy-personal: deployed %s (code only) in %s\n\n  API URL: %s\n' "$image_tag" "$elapsed" "$api_url"
  [[ "$web" != on ]] || printf '  Website: %s\n' "$web_origin"
else
  printf '\ndeploy-personal: deployed %s in %s\n\n  API URL: %s\n\n' "$image_tag" "$elapsed" "$api_url"
  # The release app carries no server address: it finds this one in a signed settings file
  # (docs/features/server-discovery.md). The command below writes and signs that file from the
  # stacks' outputs; none of them is a secret.
  user_pool_id=$(stack_output auth UserPoolId)
  app_client_id=$(stack_output auth AppClientId)
  photo_cdn_domain=$(stack_output storage PhotoCdnDomain)
  for value in "$user_pool_id" "$app_client_id" "$photo_cdn_domain"; do
    [[ -n "$value" && "$value" != None ]] ||
      fail "deployed, but a stack output the app's settings file needs is missing (UserPoolId and AppClientId of listora-$ENVIRONMENT-auth, PhotoCdnDomain of listora-$ENVIRONMENT-storage)"
  done
  printf 'Point the app at it: sign its settings file, from the repository root on the Mac that\n'
  printf 'holds the signing key (docs/features/server-discovery.md):\n\n'
  printf '  node scripts/app-config/app-config.ts sign \\\n'
  printf '    --api %s \\\n' "$api_url"
  printf '    --region %s --pool-id %s --client-id %s \\\n' "$region" "$user_pool_id" "$app_client_id"
  printf '    --media https://%s\n\n' "$photo_cdn_domain"
  printf 'It prints the git commands that publish the file. Then check what the app will read:\n\n'
  printf '  node scripts/app-config/app-config.ts verify --published\n\n'
  printf 'No new build is needed: an installed app picks the file up the next time it comes forward.\n'
  printf 'Sign in with %s: the app emails you a one-time code.\n' "$owner_email"
  [[ "$web" != on ]] || printf '\nThe website is at %s: the same sign-in, with a code each time.\n' "$web_origin"
fi
