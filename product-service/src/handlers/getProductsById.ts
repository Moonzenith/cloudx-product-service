import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand } from '@aws-sdk/lib-dynamodb';

const productsTable = process.env.PRODUCTS_TABLE;
const stockTable = process.env.STOCK_TABLE;

if (!productsTable) {
  throw new Error('Set PRODUCTS_TABLE');
}

if (!stockTable) {
  throw new Error('Set STOCK_TABLE');
}

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));

export async function handler(event: {
  pathParameters?: { productId?: string };
}) {
  const productId = event.pathParameters?.productId;
  if (!productId?.trim()) {
    return {
      headers: { 'Content-Type': 'application/json' },
      statusCode: 400,
      body: JSON.stringify({ message: 'productId is required' }),
    };
  }

  const [productResult, stockResult] = await Promise.all([
    db.send(
      new GetCommand({
        TableName: productsTable,
        Key: { id: productId },
      }),
    ),
    db.send(
      new GetCommand({
        TableName: stockTable,
        Key: { product_id: productId },
      }),
    ),
  ]);

  const product = productResult.Item;
  const stock = stockResult.Item;

  if (!product) {
    return {
      headers: {
        'Content-Type': 'application/json',
      },
      statusCode: 404,
      body: JSON.stringify({ message: 'Product not found' }),
    };
  }

  return {
    headers: {
      'Content-Type': 'application/json',
    },
    statusCode: 200,
    body: JSON.stringify({ ...product, count: stock?.count ?? 0 }),
  };
}
