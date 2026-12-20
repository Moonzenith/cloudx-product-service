import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import type { CreateProductInput } from '../schemas/createProduct';

const productsTable = process.env.PRODUCTS_TABLE;
const stockTable = process.env.STOCK_TABLE;

if (!productsTable) {
  throw new Error('Set PRODUCTS_TABLE');
}

if (!stockTable) {
  throw new Error('Set STOCK_TABLE');
}

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));

export async function persistProduct(id: string, product: CreateProductInput) {
  const { title, description, price, count } = product;
  const productItem = { id, title, description, price };
  const stockItem = { product_id: id, count };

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

  return { ...productItem, count };
}
