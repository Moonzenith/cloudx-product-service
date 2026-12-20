import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

const s3 = new S3Client({ requestChecksumCalculation: 'WHEN_REQUIRED' });
const isValidCsvName = /^[a-z0-9][a-z0-9_-]{0,99}\.csv$/i;

export async function handler(event: {
  queryStringParameters?: { name?: string };
}) {
  const name = event.queryStringParameters?.name;
  const bucket = process.env.IMPORT_BUCKET_NAME;

  if (!name || !isValidCsvName.test(name)) {
    return { statusCode: 400, body: 'Expected a CSV filename, e.g. games.csv' };
  }

  if (!bucket) {
    console.error('IMPORT_BUCKET_NAME environment variable is not set');
    return {
      statusCode: 500,
      body: 'Internal server error'
    }
  }

  const command = new PutObjectCommand({
    Bucket: bucket,
    Key: `uploaded/${name}`,
  });
  try {
    const url = await getSignedUrl(s3, command, { expiresIn: 120 });
    return {
      headers: {
        'Content-Type': 'text/plain',
        'Cache-Control': 'no-store',
      },
      statusCode: 200,
      body: url
    }
  } catch(error) {
    console.error('Failed to generate signed URL for S3 upload:', error);
    return {
      statusCode: 500,
      body: 'Internal server error',
    };
  }
}
