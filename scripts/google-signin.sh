#!/usr/bin/env bash
# Prints what to enter at Google so people can "Continue with Google". Changes nothing.
#   AWS_PROFILE=platform scripts/google-signin.sh
set -euo pipefail
REGION="${AWS_REGION:-ap-south-1}"
ACCOUNT="$(aws sts get-caller-identity --query Account --output text)"
# Same sum as SignInSuffix in infra/platform/stack.go.
SUFFIX="$(printf 'alphaqhard:%s' "$ACCOUNT" | shasum -a 256 | cut -c1-10)"
SITE="https://alphaqhard-$SUFFIX.auth.$REGION.amazoncognito.com"
cat <<TEXT
For AWS account $ACCOUNT

1. Open https://console.cloud.google.com/auth/clients and create a project if asked.
2. Branding: app name AlphaQHard, your email. Audience: External, then "Publish app"
   (otherwise only test users you list can sign in). Scopes: only email and openid.
3. Clients > Create client > Web application, with
     Authorised JavaScript origin:  $SITE
     Authorised redirect URI:       $SITE/oauth2/idpresponse
4. Put the two values Google shows into .env (never in git or a chat):
     GOOGLE_CLIENT_ID=...
     GOOGLE_CLIENT_SECRET=...
5. Deploy. Both sign-in and sign-up pages then offer Google.
TEXT
