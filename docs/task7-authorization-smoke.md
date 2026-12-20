# Task 7 — Basic authorization

## Architecture

The isolated `task7` authorization and import services run in us-east-1. The importer's REST API uses a TOKEN Lambda authorizer, with caching disabled. The importer signs short-lived S3 PUT URLs and sends valid CSV rows to the existing Task 6 catalog queue. The Task 6 product service persists them and publishes SNS notifications. No changes to earlier API stages are required.

The course's publicly documented `TEST_PASSWORD` is used only by local unit tests. Set a unique random password in the ignored `authorization-service/.env` for a live lab; do not commit credentials or share Basic tokens / presigned URLs. Basic authentication is not suitable as a production identity system. The client stores a base64 token in localStorage only for this exercise.

## Local verification

Run on Node 22:

```bash
cd authorization-service
npm ci
npm test
cd ../product-service
npm ci
npm test
cd ../import-service
npm ci
npm test
```

## Deployment (isolated)

Create the private ignored `authorization-service/.env` with an entry named `Moonzenith` and a unique lab password. Deploy the authorizer from its folder using the existing Serverless v4 CLI:

```bash
../product-service/node_modules/.bin/serverless deploy --aws-profile default --region us-east-1 --stage task7
```

From `import-service`:

```bash
export BASIC_AUTHORIZER_ARN=$(aws cloudformation describe-stacks \
  --stack-name cloudx-authorization-service-task7 \
  --profile default --region us-east-1 \
  --query "Stacks[0].Outputs[?OutputKey=='BasicAuthorizerArn'].OutputValue | [0]" \
  --output text --no-cli-pager)

export CATALOG_QUEUE_URL=$(aws cloudformation describe-stacks \
  --stack-name cloudx-product-service-task6 \
  --profile default --region us-east-1 \
  --query "Stacks[0].Outputs[?OutputKey=='CatalogItemsQueueUrl'].OutputValue | [0]" \
  --output text --no-cli-pager)
export CATALOG_QUEUE_ARN=$(aws sqs get-queue-attributes \
  --queue-url "$CATALOG_QUEUE_URL" --attribute-names QueueArn \
  --profile default --region us-east-1 \
  --query 'Attributes.QueueArn' --output text --no-cli-pager)

[[ "$BASIC_AUTHORIZER_ARN" == *:function:cloudx-authorization-service-task7-basicAuthorizer && "$CATALOG_QUEUE_URL" == */cloudx-product-service-task6-CatalogItemsQueue-* && "$CATALOG_QUEUE_ARN" == *:cloudx-product-service-task6-CatalogItemsQueue-* ]] && \
  ../product-service/node_modules/.bin/serverless deploy --aws-profile default --region us-east-1 --stage task7
```

## API checks

The live import endpoint is `https://4ivt40gq78.execute-api.us-east-1.amazonaws.com/task7/import`. Test with a valid CSV filename. Verify that no Authorization header returns 401, invalid credentials return 403, and valid lab credentials return 200 with a presigned URL. The browser preflight OPTIONS must accept Authorization for the allowed origins; the signed response must include CORS and Cache-Control: no-store.

Use the frontend instructions for the valid-token test; do not print the response body or put the live password on a command line.

## Browser smoke

In the frontend repository (branch task-7), run:

```bash
VITE_CLOUDX_MOCKS=true \
VITE_PRODUCTS_API_URL=https://kyi92aktd6.execute-api.us-east-1.amazonaws.com \
VITE_IMPORT_API_URL=https://4ivt40gq78.execute-api.us-east-1.amazonaws.com/task7 \
npm run build && npx vite preview --host 127.0.0.1
```

Open http://127.0.0.1:4173/ and navigate to the import page. Create a CSV with the header `title,description,price,count` and a unique test title. Remove `authorization_token` from localStorage and attempt upload; the client should show a missing-token alert. Set an invalid Basic token and observe the access-denied alert. Set the valid token using an interactive prompt:

```js
{
  const password = prompt('Lab password');
  if (password) localStorage.setItem('authorization_token', btoa('Moonzenith:' + password));
}
```

Upload again. Basic authentication is sent only to the import API, not to S3. The upload should clear the selected file; processing is asynchronous. Verify the unique title in the Task 6 catalog API or CloudWatch and confirm the SNS notification. Remove the token after testing. Never capture Authorization headers, presigned URLs, or SNS unsubscribe links.

## Observed verification, December 20, 2026

Both permitted origins passed OPTIONS 200, missing auth 401, invalid auth 403, valid auth 200. The signed URL pointed to the Task 7 bucket and had Cache-Control: no-store. A browser upload of `task7-auth-smoke-1797807655.csv` produced exactly one product with price 20 / count 0 and an SNS notification with the same ID:

https://kyi92aktd6.execute-api.us-east-1.amazonaws.com/products/ab7937de-14c3-4c62-83be-7ca1aaf428d8

CloudWatch parser log at 23:03:00.890 UTC reported processing the uploaded file. Repeated delivery is at-least-once; see Task 6 documentation for limitations.
