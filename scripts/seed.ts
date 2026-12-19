import { products } from '../src/products';
import * as client_dynamodb from '@aws-sdk/client-dynamodb';
import * as client_dynamodb_doc from '@aws-sdk/lib-dynamodb';

const productsTable = process.env.PRODUCTS_TABLE;
const stockTable = process.env.STOCK_TABLE;

if (!productsTable || !stockTable) {
  throw new Error('Set PRODUCTS_TABLE and STOCK_TABLE');
}

const requestItems = {
  [productsTable]: products.map((product) => ({
    PutRequest: {
      Item: product,
    },
  })),
  [stockTable]: products.map((item, index) => ({
    PutRequest: {
      Item: {
        product_id: item.id,
        count: 5 + index,
      },
    },
  })),
};

const db = client_dynamodb_doc.DynamoDBDocumentClient.from(
  new client_dynamodb.DynamoDBClient({}),
);

async function seed() {
  const result = await db.send(
    new client_dynamodb_doc.BatchWriteCommand({ RequestItems: requestItems }),
  );
  if (
    Object.values(result.UnprocessedItems ?? {}).some((items) => items.length)
  ) {
    throw new Error('Seed incomplete: DynamoDB did not process all writes');
  }
  console.log(`Seeded ${products.length} products and stock rows`);
}

seed().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
