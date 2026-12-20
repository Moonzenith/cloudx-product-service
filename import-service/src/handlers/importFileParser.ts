import { S3Event } from 'aws-lambda';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import csv from 'csv-parser';
import { SendMessageCommand, SQSClient } from '@aws-sdk/client-sqs';

const s3 = new S3Client({ requestChecksumCalculation: 'WHEN_REQUIRED' });
const sqs = new SQSClient({});

function parseCsvInteger(raw: unknown): number | undefined {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw.trim())) {
    return undefined;
  }

  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : undefined;
}

export async function handler(event: S3Event) {
  const queueUrl = process.env.CATALOG_QUEUE_URL;

  if (!queueUrl) {
    throw new Error('CATALOG_QUEUE_URL is not set');
  }

  for (const record of event.Records) {
    const bucket = record.s3.bucket.name;
    const key = decodeURIComponent(record.s3.object.key.replace(/\+/g, ' '));

    console.log(`Processing file: ${key} from bucket: ${bucket}`);

    const { Body } = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    if (!(Body instanceof Readable)) {
      throw new Error('S3 did not return a readable stream');
    }

    await pipeline(Body, csv(), async (rows) => {
      let rowNumber = 0;
      for await (const row of rows) {
        rowNumber += 1;
        const { title, description, price, count } = row;
        const parsedPrice = parseCsvInteger(price);
        const parsedCount = parseCsvInteger(count);

        // Mirror createProductSchema: price must be a positive integer, while
        // count may be 0.
        if (
          !title?.trim() ||
          !description?.trim() ||
          parsedPrice === undefined ||
          parsedPrice <= 0 ||
          parsedCount === undefined
        ) {
          console.warn('Skipping invalid CSV row', {
            file: key,
            row: rowNumber,
          });
          continue;
        }

        await sqs.send(new SendMessageCommand({
          QueueUrl: queueUrl,
          MessageBody: JSON.stringify({
            title: title.trim(),
            description: description.trim(),
            price: parsedPrice,
            count: parsedCount,
          }),
        }));

      }
    });
  }
}
