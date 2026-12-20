import type { SQSEvent, SQSBatchResponse } from 'aws-lambda';
import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { SNSClient, PublishCommand } from '@aws-sdk/client-sns';
import { createProductSchema } from '../schemas/createProduct';
import { persistProduct } from '../services/persistProduct';

const topicArn = process.env.CREATE_PRODUCT_TOPIC_ARN;

if (!topicArn) {
  throw new Error('Set CREATE_PRODUCT_TOPIC_ARN');
}

const snsClient = new SNSClient({});

export async function handler(event: SQSEvent): Promise<SQSBatchResponse> {
  const batchItemFailures: SQSBatchResponse['batchItemFailures'] = [];
  for (const record of event.Records) {
    try {
      const parsed: unknown = JSON.parse(record.body);
      const result = createProductSchema.safeParse(parsed);
      if (!result.success) {
        throw new Error(`Invalid product in SQS message ${record.messageId}`);
      }
      try {
        await persistProduct(record.messageId, result.data);
      } catch (error) {
        const isDuplicate =
          error instanceof TransactionCanceledException &&
          error.CancellationReasons?.length === 2 &&
          error.CancellationReasons.every(
            (reason) => reason.Code === 'ConditionalCheckFailed',
          );

        if (!isDuplicate) throw error;
      }
      await snsClient.send(
        new PublishCommand({
          TopicArn: topicArn,
          Subject: 'Product created',
          Message: JSON.stringify({
            id: record.messageId,
            ...result.data,
          }),
        }),
      );
    } catch (error) {
      console.error(
        `Error processing SQS message ${record.messageId}:`,
        error,
      );
      batchItemFailures.push({ itemIdentifier: record.messageId });
    }
  }
  return { batchItemFailures };
}
