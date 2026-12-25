#!/usr/bin/env bash
# Run on the PC (profiles private-admin and s33ding). Deploys Lambda galaxy-ops-login in account private:
#   role galaxy-ops-login-lambda (binary-house, bot token/chat id, backoff table, assume the verifier reader)
#   role galaxy-ops-verifier-read in s33ding (reads /draw_cipher/galaxy-ops-login only)
#   tables galaxy-ops-login-backoff + galaxy-ops-alerts (Telegram log, 90 days), function galaxy-ops-login (python3.12, cryptography bundled)
#   role termux-galaxy-ops-login (phone: invoke this function only) + phone profile galaxy-ops
# Re-running updates code and policies.
set -euo pipefail
[[ "${ALLOWED_NAMES:-}${LOCKER_NAMES:-}" =~ ^[A-Za-z0-9_.,-]*$ ]] || { echo 'bad ALLOWED_NAMES/LOCKER_NAMES'; exit 1; }
here="$(cd "$(dirname "$0")" && pwd)"
P=private-admin; S=s33ding; R=us-east-1
FN=galaxy-ops-login
TAGS='Key=project,Value=galaxy-ops'

role() {  # profile name trust policy
  aws iam get-role --profile "$1" --role-name "$2" >/dev/null 2>&1 ||
    aws iam create-role --profile "$1" --role-name "$2" --assume-role-policy-document "file://$here/$3" --tags $TAGS >/dev/null
  aws iam update-assume-role-policy --profile "$1" --role-name "$2" --policy-document "file://$here/$3"
  aws iam put-role-policy --profile "$1" --role-name "$2" --policy-name "$2" --policy-document "file://$here/$4"
}
role $P galaxy-ops-login-lambda lambda_trust.json lambda_policy.json
sleep 10   # the verifier trust names the Lambda role, which must exist first
role $S galaxy-ops-verifier-read verifier_trust.json verifier_policy.json

aws dynamodb describe-table --profile $P --region $R --table-name galaxy-ops-login-backoff >/dev/null 2>&1 || {
  aws dynamodb create-table --profile $P --region $R --table-name galaxy-ops-login-backoff --billing-mode PAY_PER_REQUEST \
    --attribute-definitions AttributeName=name,AttributeType=S --key-schema AttributeName=name,KeyType=HASH --tags $TAGS >/dev/null
  aws dynamodb wait table-exists --profile $P --region $R --table-name galaxy-ops-login-backoff
}
aws dynamodb describe-table --profile $P --region $R --table-name galaxy-ops-alerts >/dev/null 2>&1 || {
  aws dynamodb create-table --profile $P --region $R --table-name galaxy-ops-alerts --billing-mode PAY_PER_REQUEST \
    --attribute-definitions AttributeName=pk,AttributeType=S AttributeName=ts,AttributeType=N \
    --key-schema AttributeName=pk,KeyType=HASH AttributeName=ts,KeyType=RANGE --tags $TAGS >/dev/null
  aws dynamodb wait table-exists --profile $P --region $R --table-name galaxy-ops-alerts
  aws dynamodb update-time-to-live --profile $P --region $R --table-name galaxy-ops-alerts \
    --time-to-live-specification Enabled=true,AttributeName=expires >/dev/null
}
aws logs create-log-group --profile $P --region $R --log-group-name /aws/lambda/$FN 2>/dev/null || true
aws logs put-retention-policy --profile $P --region $R --log-group-name /aws/lambda/$FN --retention-in-days 30

build="$(mktemp -d)"; trap 'rm -rf "$build"' EXIT
pip install -q --target "$build" --platform manylinux2014_x86_64 --implementation cp --python-version 3.12 \
  --only-binary=:all: cryptography
cp "$here/lambda_function.py" "$build/"
(cd "$build" && zip -qr9 fn.zip . -x '*.pyc' -x '*__pycache__*')

ENV="{\"Variables\":{\"VERIFIER_ROLE\":\"arn:aws:iam::408411726795:role/galaxy-ops-verifier-read\",\"ALLOWED_NAMES\":\"${ALLOWED_NAMES:-galaxy-ops-login}\",\"LOCKER_NAMES\":\"${LOCKER_NAMES:-galaxy-ops-gpg}\"}}"
if aws lambda get-function --profile $P --region $R --function-name $FN >/dev/null 2>&1; then
  aws lambda update-function-code --profile $P --region $R --function-name $FN --zip-file "fileb://$build/fn.zip" >/dev/null
  aws lambda wait function-updated --profile $P --region $R --function-name $FN
  aws lambda update-function-configuration --profile $P --region $R --function-name $FN --environment "$ENV" >/dev/null
else
  sleep 10   # new role propagation
  aws lambda create-function --profile $P --region $R --function-name $FN --runtime python3.12 --architectures x86_64 \
    --role arn:aws:iam::061364001327:role/galaxy-ops-login-lambda --handler lambda_function.lambda_handler \
    --memory-size 256 --timeout 20 --zip-file "fileb://$build/fn.zip" --environment "$ENV" --tags project=galaxy-ops >/dev/null
fi
aws lambda wait function-active-v2 --profile $P --region $R --function-name $FN
aws lambda put-function-concurrency --profile $P --region $R --function-name $FN --reserved-concurrent-executions 2 \
  >/dev/null 2>&1 || echo "note: reserved concurrency not set (account limit)"

role $P termux-galaxy-ops-login phone_trust.json phone_policy.json
aws iam put-user-policy --profile $S --user-name termux --policy-name termux-galaxy-ops-login \
  --policy-document "file://$here/termux_user_invoke.json"
ssh termux "python - <<PY
import configparser, os
p = os.path.expanduser('~/.aws/config'); c = configparser.ConfigParser(); c.read(p)
c['profile galaxy-ops'] = {'role_arn': 'arn:aws:iam::061364001327:role/termux-galaxy-ops-login',
                           'source_profile': 'default', 'region': 'us-east-1'}
c.write(open(p, 'w')); os.chmod(p, 0o600)
PY"
echo "deployed $FN"
