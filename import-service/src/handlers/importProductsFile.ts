import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

const s3 = new S3Client({ requestChecksumCalculation: 'WHEN_REQUIRED' });
const isValidCsvName = /^[a-z0-9][a-z0-9_-]{0,99}\.csv$/i;

export async function handler(event: {
  queryStringParameters?: { name?: string };
  headers?: Record<string, string | undefined>;
}) {
  const allowedOrigins = [
    'https://dc8qooyhbilib.cloudfront.net',
    'http://127.0.0.1:4173',
  ];
  const origin = event.headers?.origin ?? event.headers?.Origin;
  const headers = {
    'Content-Type': 'text/plain',
    'Cache-Control': 'no-store',
    Vary: 'Origin',
    ...(origin && allowedOrigins.includes(origin)
      ? { 'Access-Control-Allow-Origin': origin }
      : {}),
  };

  const name = event.queryStringParameters?.name;
  const bucket = process.env.IMPORT_BUCKET_NAME;

  if (!name || !isValidCsvName.test(name)) {
    return { statusCode: 400, headers, body: 'Expected a CSV filename, e.g. games.csv' };
  }

  if (!bucket) {
    console.error('IMPORT_BUCKET_NAME environment variable is not set');
    return {
      statusCode: 500,
      headers,
      body: 'Internal server error',
    };
  }

  const command = new PutObjectCommand({
    Bucket: bucket,
    Key: `uploaded/${name}`,
  });
  try {
    const url = await getSignedUrl(s3, command, { expiresIn: 120 });
    return {
      headers,
      statusCode: 200,
      body: url,
    };
  } catch (error) {
    console.error('Failed to generate signed URL for S3 upload:', error);
    return {
      headers,
      statusCode: 500,
      body: 'Internal server error',
    };
  }
}
