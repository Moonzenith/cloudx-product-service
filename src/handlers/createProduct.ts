import { randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import { z } from 'zod';

const productsTable = process.env.PRODUCTS_TABLE;
const stockTable = process.env.STOCK_TABLE;

if (!productsTable) {
  throw new Error('Set PRODUCTS_TABLE');
}

if (!stockTable) {
  throw new Error('Set STOCK_TABLE');
}

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));

const createProductSchema = z.object({
  title: z.string().trim().min(1),
  description: z.string().trim().min(1),
  price: z.number().int().positive(),
  count: z.number().int().nonnegative(),
  image: z.url().optional(),
});

function jsonResponse(statusCode: number, body: unknown) {
  return {
    headers: { 'Content-Type': 'application/json' },
    statusCode,
    body: JSON.stringify(body),
  };
}

export async function handler(event: { body?: string }) {
  if (!event.body) {
    return jsonResponse(400, { message: 'Request body is required' });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(event.body);
  } catch {
    return jsonResponse(400, { message: 'Invalid JSON in request body' });
  }

  const result = createProductSchema.safeParse(parsed);
  if (!result.success) {
    return jsonResponse(400, {
      message: 'Invalid product data',
      errors: result.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    });
  }

  const { title, description, price, count } = result.data;
  const id = randomUUID();

  const productItem = { id, title, description, price };
  const stockItem = { product_id: id, count };

  try {
    await db.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Put: {
              TableName: productsTable,
              Item: productItem,
              ConditionExpression: 'attribute_not_exists(id)',
            },
          },
          {
            Put: {
              TableName: stockTable,
              Item: stockItem,
              ConditionExpression: 'attribute_not_exists(product_id)',
            },
          },
        ],
      }),
    );

    return jsonResponse(201, { ...productItem, count });
  } catch (error) {
    console.error('Error creating product:', error);
    return jsonResponse(500, { message: 'Internal server error' });
  }
}
