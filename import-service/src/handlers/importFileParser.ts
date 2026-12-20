import { S3Event } from 'aws-lambda';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import csv from 'csv-parser';

const s3 = new S3Client({ requestChecksumCalculation: 'WHEN_REQUIRED' });

export async function handler(event: S3Event) {
  for (const record of event.Records) {
    const bucket = record.s3.bucket.name;
    const key = decodeURIComponent(record.s3.object.key.replace(/\+/g, ' '));

    console.log(`Processing file: ${key} from bucket: ${bucket}`);

    const { Body } = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    if (!(Body instanceof Readable)) {
      throw new Error('S3 did not return a readable stream');
    }

    await pipeline(Body, csv(), async (rows) => {
      for await (const row of rows) {
        console.log('Parsed row:', row);
        // Here you can process each row, e.g., save to a database
      }
    });
  }
}
