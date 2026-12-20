# Task 6: async import smoke test

This guide deploys and smoke-tests the two existing `task6` stacks in `us-east-1`, and covers this pipeline:

```text
signed GET /import ──▶ presigned S3 PUT (uploaded/*.csv)
  ──▶ importFileParser ──▶ CatalogItemsQueue (SQS)
  ──▶ catalogBatchProcess ──▶ DynamoDB (products + stock) ──▶ CreateProductTopic (SNS email)
  ──▶ GET /products, GET /products/{id}
```

| Stack (CloudFormation)        | Directory          | Stage   |
| ----------------------------- | ------------------ | ------- |
| `cloudx-product-service-task6` | `product-service/` | `task6` |
| `cloudx-import-service-task6`  | `import-service/`  | `task6` |

> **Keep secrets out of files, chat, tickets and commits.** Never paste or save AWS credentials, presigned S3 URLs, SNS confirmation links or unsubscribe links. Anyone who has a presigned URL can write to the bucket until it expires. Anyone who has an unsubscribe link (or the subscription ARN inside it) can unsubscribe the address. The commands below keep these values in shell variables and never print them. Wherever you see `<notification-email>`, put in your own address.

## 1. Prerequisites

- Node.js 22, the same as the Lambda runtime `nodejs22.x`. For example, `nvm use 22`.
- AWS CLI v2 recent enough to have `aws login`. Check with `aws login help`.
- `curl` 8.3 or later, for `--variable` and `--aws-sigv4`. Check with `curl --version`.
- `jq`.
- Serverless Framework v4, already signed in from earlier tasks. Only `product-service` installs it locally, and the import-service deploy below reuses that binary.

Run the local checks from the repository root before deploying. None of these call AWS.

```bash
(cd product-service && npm ci && npm test)
(cd import-service && npm ci && npm test)
(cd product-service && npx -p typescript@5 tsc -p tsconfig.json)
(cd import-service && npx -p typescript@5 tsc -p tsconfig.json)
```

## 2. Shell session

Run every command below from the repository root, in one shell.

```bash
export AWS_PROFILE=default
export AWS_REGION=us-east-1 AWS_DEFAULT_REGION=us-east-1

PRODUCT_STACK=cloudx-product-service-task6
IMPORT_STACK=cloudx-import-service-task6
SLS="$PWD/product-service/node_modules/.bin/serverless"

stack_output() {
  aws cloudformation describe-stacks --stack-name "$1" \
    --query "Stacks[0].Outputs[?OutputKey=='$2'].OutputValue | [0]" --output text
}

aws sts get-caller-identity --query Arn --output text   # make sure you are signed in
```

If `get-caller-identity` fails, run `aws login --profile default` (see section 3.1) and try again.

## 3. Deploy

### 3.1 product-service (queue, topic, email subscription, `catalogBatchProcess`)

`product-service/serverless.yml` does not pin a stage, so `--stage task6` is required. Without it, Serverless creates a separate `dev` stack instead of updating `cloudx-product-service-task6`.

```bash
export CATALOG_NOTIFICATION_EMAIL='<notification-email>'

(cd product-service && "$SLS" deploy --stage task6 --region us-east-1)
```

**If the deploy fails while CloudFormation validates the template URL**, refresh the CLI session for the `default` profile and run the same deploy again:

```bash
aws login --profile default          # add --remote on a machine without a browser
aws sts get-caller-identity --query Arn --output text
(cd product-service && "$SLS" deploy --stage task6 --region us-east-1)
```

Running the deploy again is safe. Serverless updates the existing `task6` stack in place.

### 3.2 Confirm the SNS email subscription

The first deploy with a new address sends an email titled **AWS Notification - Subscription Confirmation** to `<notification-email>`. Open it in your own mail client and select **Confirm subscription**. Do not copy, forward or paste that link anywhere.

SNS delivers nothing to an unconfirmed address, and it does not resend messages published while the subscription was pending. Confirm the subscription before you run the smoke test.

```bash
TOPIC_ARN="$(aws cloudformation describe-stack-resource \
  --stack-name "$PRODUCT_STACK" --logical-resource-id CreateProductTopic \
  --query StackResourceDetail.PhysicalResourceId --output text)"

# Prints only the protocol and the status, never the address or the subscription ARN.
aws sns list-subscriptions-by-topic --topic-arn "$TOPIC_ARN" --output json \
  | jq -r '.Subscriptions[] | "\(.Protocol): \(if .SubscriptionArn == "PendingConfirmation" then "pending confirmation" else "confirmed" end)"'
```

Expected output: `email: confirmed`.

### 3.3 import-service (`importFileParser` sends rows to the queue)

`import-service` reads the queue URL and ARN from the environment at deploy time.

```bash
export CATALOG_QUEUE_URL="$(stack_output "$PRODUCT_STACK" CatalogItemsQueueUrl)"
export CATALOG_QUEUE_ARN="$(aws sqs get-queue-attributes --queue-url "$CATALOG_QUEUE_URL" \
  --attribute-names QueueArn --query Attributes.QueueArn --output text)"

(cd import-service && "$SLS" deploy --stage task6 --region us-east-1)
```

If this deploy hits the same template URL validation error, use the `aws login --profile default` step from section 3.1.

## 4. Live smoke test

### 4.1 Resolve endpoints and write a CSV

The run ID makes this run's titles unique, so they are easy to find afterwards. One row has `count` 0 on purpose: zero stock is valid and must still be persisted and published.

```bash
PRODUCT_API_URL="$(stack_output "$PRODUCT_STACK" HttpApiUrl)"
IMPORT_API_URL="$(stack_output "$IMPORT_STACK" ServiceEndpoint)"
IMPORT_BUCKET="$(stack_output "$IMPORT_STACK" ImportBucketName)"

RUN_ID="$(date -u +%Y%m%dT%H%M%SZ)"
CSV_NAME="smoke-$RUN_ID.csv"
CSV_FILE="$(mktemp --suffix=.csv)"
cat > "$CSV_FILE" <<EOF
title,description,price,count
Smoke In Stock $RUN_ID,Task 6 async smoke row,19,3
Smoke Sold Out $RUN_ID,Task 6 async smoke row with zero stock,25,0
EOF
```

### 4.2 Signed import request

`GET /import` uses an IAM authorizer, so the request must be signed with SigV4. The block exports temporary credentials for the `default` profile, but only inside the `$( … )` subshell, and it stops there if the export fails. curl reads the credentials from the environment with `--variable`, so they never appear on the command line, in the shell history or in the parent shell.

The response is a presigned S3 PUT URL, and the block **fails closed**. It keeps the response only if all of these hold:

- curl succeeded.
- The URL points at this run's object in the import bucket.
- The URL carries an `X-Amz-Signature`.
- The URL contains no whitespace, quotes or backslashes. Step 4.3 hands the URL to curl as a config line, so these characters must be ruled out.

Otherwise the block discards the response without printing it. `--fail` stops curl from writing an error body. curl still prints a one-line error with the HTTP status, which contains neither the URL nor the body.

```bash
# Accept only a presigned PUT URL for this run's object in the import bucket.
signed_url_ok() {
  [[ $1 == "https://$IMPORT_BUCKET.s3.us-east-1.amazonaws.com/uploaded/$CSV_NAME?"* ]] &&
    [[ $1 == *'X-Amz-Signature='* && $1 != *[[:space:]\"\\]* ]]
}

SIGNED_URL="$(
  # `exit` here leaves only this subshell; the credentials never reach the parent shell.
  creds="$(aws configure export-credentials --profile default --format env)" || exit 1
  eval "$creds"
  curl --silent --show-error --fail \
    --variable %AWS_ACCESS_KEY_ID \
    --variable %AWS_SECRET_ACCESS_KEY \
    --variable %AWS_SESSION_TOKEN \
    --aws-sigv4 'aws:amz:us-east-1:execute-api' \
    --expand-user '{{AWS_ACCESS_KEY_ID}}:{{AWS_SECRET_ACCESS_KEY}}' \
    --expand-header 'x-amz-security-token: {{AWS_SESSION_TOKEN}}' \
    "$IMPORT_API_URL/import?name=$CSV_NAME"
)"
SIGN_STATUS=$?

if [ "$SIGN_STATUS" -eq 0 ] && signed_url_ok "$SIGNED_URL"; then
  echo 'Presigned upload URL validated (kept in $SIGNED_URL, not printed).'
else
  unset SIGNED_URL
  echo "Signed import request failed (exit $SIGN_STATUS) or returned an unexpected response; response discarded, nothing to upload." >&2
fi
```

A `403` here usually means the CLI session expired. Run `aws login --profile default` and repeat this step.

### 4.3 PUT the CSV

The presigned URL expires **120 seconds** after it was issued. The PUT runs only if step 4.2 left a validated URL behind.

`printf` is a shell builtin, so the URL reaches curl only through stdin, as a `--config -` line. It never appears in curl's argument list, where `ps` and `/proc` would show it, or in the shell history. `--fail` and `--output /dev/null` keep S3's response body out of the terminal, because an S3 signature error body echoes the signed query string, security token included.

If the PUT fails with HTTP 403, the URL has most likely expired, so repeat step 4.2. Do not add `-v` or `--trace` to debug this step: both print the URL.

```bash
if [ -n "${SIGNED_URL:-}" ] && signed_url_ok "$SIGNED_URL"; then
  if printf 'url = "%s"\n' "$SIGNED_URL" | curl --config - \
      --silent --show-error --fail --output /dev/null \
      -H 'Content-Type: text/csv' \
      --upload-file "$CSV_FILE"; then
    echo 'CSV uploaded.'
  else
    echo 'CSV upload failed; response body not shown. If 120 seconds have passed, repeat step 4.2.' >&2
  fi
else
  echo 'No validated presigned URL; run step 4.2 first.' >&2
fi
unset SIGNED_URL
```

### 4.4 Verify the products through the GET endpoints

The product `id` is the SQS message ID that `catalogBatchProcess` received, so it is not known in advance. The commands look the products up by this run's titles.

```bash
for attempt in $(seq 1 24); do
  SMOKE_PRODUCTS="$(curl --silent --show-error --fail "$PRODUCT_API_URL/products" \
    | jq --arg run "$RUN_ID" '[.[] | select(.title | contains($run))]')"
  [ "$(jq length <<<"$SMOKE_PRODUCTS")" -ge 2 ] && break
  sleep 5
done
jq . <<<"$SMOKE_PRODUCTS"

for id in $(jq -r '.[].id' <<<"$SMOKE_PRODUCTS"); do
  curl --silent --show-error --fail "$PRODUCT_API_URL/products/$id" | jq .
done
```

Expected results:

- `GET /products` returns exactly two items for this run: `Smoke In Stock <RUN_ID>` with `count: 3` and `Smoke Sold Out <RUN_ID>` with `count: 0`.
- `GET /products/{id}` returns `200` for each item, with the same `id`, `title`, `description`, `price` and `count`.
- More than two items for this run means the import ran more than once (see section 5). The `catalogBatchProcess` logs will not show an error in that case.

### 4.5 Verify the email notifications

`<notification-email>` receives one email titled **Product created** per product. The body is JSON with the same `id`, `title`, `description`, `price` and `count` that the GET endpoints return. Under at-least-once delivery (section 5), you may get the same `id` more than once. Do not forward these emails as evidence: each one carries an unsubscribe link. Check only the subject, `id` and fields.

### 4.6 Optional: logs and queue

```bash
aws logs tail /aws/lambda/cloudx-import-service-task6-importFileParser --since 15m
aws logs tail /aws/lambda/cloudx-product-service-task6-catalogBatchProcess --since 15m

aws sqs get-queue-attributes --queue-url "$CATALOG_QUEUE_URL" \
  --attribute-names ApproximateNumberOfMessages ApproximateNumberOfMessagesNotVisible \
  --query Attributes
```

`importFileParser` logs `Processing file: uploaded/<CSV_NAME> ...`. `catalogBatchProcess` should log no `Error processing SQS message ...` lines. Once processing finishes, both queue counters return to `0`. The counters are approximate and can take a minute to settle.

### 4.7 Optional: clean up the smoke data

This removes only the rows and the file from this run.

```bash
PRODUCTS_TABLE="$(stack_output "$PRODUCT_STACK" ProductsTableName)"
STOCK_TABLE="$(stack_output "$PRODUCT_STACK" StockTableName)"

for id in $(jq -r '.[].id' <<<"$SMOKE_PRODUCTS"); do
  aws dynamodb delete-item --table-name "$PRODUCTS_TABLE" \
    --key "$(jq -nc --arg id "$id" '{id: {S: $id}}')"
  aws dynamodb delete-item --table-name "$STOCK_TABLE" \
    --key "$(jq -nc --arg id "$id" '{product_id: {S: $id}}')"
done
aws s3 rm "s3://$IMPORT_BUCKET/uploaded/$CSV_NAME"
rm -f "$CSV_FILE"
```

## 5. Caveat: at-least-once delivery

Each hop in this pipeline can deliver the same event more than once:

- S3 event notifications to `importFileParser`.
- Lambda retries of failed asynchronous invocations.
- SQS standard queue deliveries to `catalogBatchProcess`.

The handlers are only partly idempotent:

- **A redelivered SQS message does not create a duplicate product.** `catalogBatchProcess` uses the SQS message ID as the product ID. It writes the product and its stock in one DynamoDB transaction, with `attribute_not_exists` conditions on both items. When the same message arrives again, both conditions fail and the handler treats the record as already persisted.
- **A redelivered SQS message does publish again.** In that already-persisted case, the handler still publishes to SNS. This covers the case where the first delivery saved the product and then failed to publish. As a side effect, subscribers can get the same `Product created` notification more than once, for example when a publish succeeded but the invocation still failed or timed out afterwards. Consumers should dedupe on `id`.
- **A re-run import creates new products.** If `importFileParser` runs again for the same object, every row is sent again as a new SQS message with a new message ID. That happens with a duplicate S3 event, a retry after a partial failure, or uploading the same CSV again. Each new message creates a new product with a different `id`. Rows have no natural key to dedupe on.
- **Partial conditional failures are retried.** A transaction where only one of the two `attribute_not_exists` conditions failed is not treated as a duplicate. The handler reports the record in `batchItemFailures`, and SQS delivers it again. If the mismatch is permanent, every retry fails the same way until the message expires (see the next point). An example is a stock row with no matching product.
- **Failed records are retried, with no dead-letter queue.** Records that fail are reported through `batchItemFailures`. Only those records come back, after the queue's 60-second visibility timeout. `CatalogItemsQueue` has no redrive policy, so a message that can never succeed is retried until the queue's retention period expires (4 days by default).
- **CSV uploads should not produce such messages.** The CSV parser already skips any row `createProductSchema` would reject, and logs `Skipping invalid CSV row` for it. That covers a blank title or description, a price that is not a positive integer, and a count that is not a non-negative integer. A message that reaches the queue some other way can still fail forever, for example one sent by hand with malformed JSON or `"price": 0`.

For smoke testing, the GET endpoints are the source of truth for what was persisted. The email count is not.
