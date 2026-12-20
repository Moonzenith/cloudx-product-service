const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const { TransactionCanceledException } = require('@aws-sdk/client-dynamodb');
const {
  DynamoDBDocumentClient,
  TransactWriteCommand,
} = require('@aws-sdk/lib-dynamodb');
const { PublishCommand, SNSClient } = require('@aws-sdk/client-sns');

const PRODUCTS_TABLE = 'products-test';
const STOCK_TABLE = 'stock-test';
const TOPIC_ARN = 'arn:aws:sns:us-east-1:123456789012:create-product-test';

const realDynamoDBSend = DynamoDBDocumentClient.prototype.send;
const realSnsSend = SNSClient.prototype.send;
const realConsoleError = console.error;

let handler;
const previousEnv = {};

// The handler and persistProduct read their configuration when first loaded,
// so the environment has to be in place before the handler is required.
before(() => {
  const testEnv = {
    PRODUCTS_TABLE,
    STOCK_TABLE,
    CREATE_PRODUCT_TOPIC_ARN: TOPIC_ARN,
  };
  for (const [name, value] of Object.entries(testEnv)) {
    previousEnv[name] = process.env[name];
    process.env[name] = value;
  }
  ({ handler } = require('../src/handlers/catalogBatchProcess.ts'));
});

after(() => {
  for (const [name, value] of Object.entries(previousEnv)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  assertRealClientsRestored();
});

function assertRealClientsRestored() {
  assert.equal(DynamoDBDocumentClient.prototype.send, realDynamoDBSend);
  assert.equal(SNSClient.prototype.send, realSnsSend);
  assert.equal(console.error, realConsoleError);
}

function unexpectedCall(service) {
  return async (command) => {
    throw new Error(`Unexpected ${service} call: ${command.constructor.name}`);
  };
}

// Every test replaces both SDK clients, so no test can reach AWS. t.mock
// restores the real methods when the test finishes; the check below proves the
// previous test left nothing behind.
function mockAws(t, { dynamoDB, sns } = {}) {
  assertRealClientsRestored();
  return {
    dynamoDBSend: t.mock.method(
      DynamoDBDocumentClient.prototype,
      'send',
      dynamoDB ?? unexpectedCall('DynamoDB'),
    ),
    snsSend: t.mock.method(
      SNSClient.prototype,
      'send',
      sns ?? unexpectedCall('SNS'),
    ),
    consoleError: t.mock.method(console, 'error', () => {}),
  };
}

function transactionCanceled(codes) {
  return new TransactionCanceledException({
    $metadata: { httpStatusCode: 400 },
    message: `Transaction cancelled, please refer cancellation reasons for specific reasons [${codes.join(', ')}]`,
    CancellationReasons: codes.map((Code) =>
      Code === 'ConditionalCheckFailed'
        ? { Code, Message: 'The conditional request failed' }
        : { Code },
    ),
  });
}

// In-memory stand-in for the two tables that enforces the same
// attribute_not_exists conditions DynamoDB evaluates for the transaction.
function createFakeTables() {
  const keyNames = { [PRODUCTS_TABLE]: 'id', [STOCK_TABLE]: 'product_id' };
  const tables = {
    [PRODUCTS_TABLE]: new Map(),
    [STOCK_TABLE]: new Map(),
  };

  async function send(command) {
    assert.ok(command instanceof TransactWriteCommand);
    const puts = command.input.TransactItems.map(({ Put }) => Put);
    const codes = puts.map(({ TableName, Item, ConditionExpression }) => {
      const keyName = keyNames[TableName];
      assert.equal(ConditionExpression, `attribute_not_exists(${keyName})`);
      return tables[TableName].has(Item[keyName])
        ? 'ConditionalCheckFailed'
        : 'None';
    });
    if (codes.some((code) => code !== 'None')) {
      throw transactionCanceled(codes);
    }
    for (const { TableName, Item } of puts) {
      tables[TableName].set(Item[keyNames[TableName]], structuredClone(Item));
    }
    return {};
  }

  return {
    send,
    products: tables[PRODUCTS_TABLE],
    stock: tables[STOCK_TABLE],
  };
}

function sqsRecord(messageId, body) {
  return {
    messageId,
    receiptHandle: `receipt-${messageId}`,
    body: typeof body === 'string' ? body : JSON.stringify(body),
    attributes: {
      ApproximateReceiveCount: '1',
      SentTimestamp: '1766188800000',
      SenderId: 'AIDAEXAMPLE',
      ApproximateFirstReceiveTimestamp: '1766188800001',
    },
    messageAttributes: {},
    md5OfBody: 'not-checked',
    eventSource: 'aws:sqs',
    eventSourceARN: 'arn:aws:sqs:us-east-1:123456789012:catalog-items-test',
    awsRegion: 'us-east-1',
  };
}

function sqsEvent(...records) {
  return { Records: records };
}

function failures(...messageIds) {
  return {
    batchItemFailures: messageIds.map((itemIdentifier) => ({ itemIdentifier })),
  };
}

function product(overrides = {}) {
  return {
    title: 'Azul',
    description: 'Tile-laying game for two to four players',
    price: 40,
    count: 3,
    ...overrides,
  };
}

function assertTransactWrite(
  command,
  id,
  { title, description, price, count },
) {
  assert.ok(command instanceof TransactWriteCommand);
  assert.deepEqual(command.input, {
    TransactItems: [
      {
        Put: {
          TableName: PRODUCTS_TABLE,
          Item: { id, title, description, price },
          ConditionExpression: 'attribute_not_exists(id)',
        },
      },
      {
        Put: {
          TableName: STOCK_TABLE,
          Item: { product_id: id, count },
          ConditionExpression: 'attribute_not_exists(product_id)',
        },
      },
    ],
  });
}

function assertPublish(command, id, publishedProduct) {
  assert.ok(command instanceof PublishCommand);
  const { Message, ...rest } = command.input;
  assert.deepEqual(rest, { TopicArn: TOPIC_ARN, Subject: 'Product created' });
  assert.deepEqual(JSON.parse(Message), { id, ...publishedProduct });
}

function commandsSent(mockedSend) {
  return mockedSend.mock.calls.map(({ arguments: [command] }) => command);
}

function assertLoggedFailure(call, messageId, errorMatcher) {
  const [message, error] = call.arguments;
  assert.equal(message, `Error processing SQS message ${messageId}:`);
  assert.throws(() => {
    throw error;
  }, errorMatcher);
}

test('persists a product with count 0 and publishes it under the SQS message ID', async (t) => {
  const tables = createFakeTables();
  let persistedBeforePublish;
  const { dynamoDBSend, snsSend, consoleError } = mockAws(t, {
    dynamoDB: tables.send,
    sns: async () => {
      persistedBeforePublish =
        tables.products.has('msg-sold-out') && tables.stock.has('msg-sold-out');
      return { MessageId: 'sns-message-1' };
    },
  });
  const soldOut = product({ count: 0 });

  const response = await handler(sqsEvent(sqsRecord('msg-sold-out', soldOut)));

  assert.deepEqual(response, failures());
  assert.equal(dynamoDBSend.mock.callCount(), 1);
  assertTransactWrite(commandsSent(dynamoDBSend)[0], 'msg-sold-out', soldOut);
  assert.equal(snsSend.mock.callCount(), 1);
  assertPublish(commandsSent(snsSend)[0], 'msg-sold-out', soldOut);
  assert.equal(persistedBeforePublish, true);
  assert.deepEqual([...tables.products.values()], [
    {
      id: 'msg-sold-out',
      title: soldOut.title,
      description: soldOut.description,
      price: soldOut.price,
    },
  ]);
  assert.deepEqual([...tables.stock.values()], [
    { product_id: 'msg-sold-out', count: 0 },
  ]);
  assert.equal(consoleError.mock.callCount(), 0);
});

test('reports malformed JSON as a batch item failure without writing or publishing', async (t) => {
  const { dynamoDBSend, snsSend, consoleError } = mockAws(t);

  const response = await handler(
    sqsEvent(sqsRecord('msg-bad-json', '{"title": "Azul", "price": 40')),
  );

  assert.deepEqual(response, failures('msg-bad-json'));
  assert.equal(dynamoDBSend.mock.callCount(), 0);
  assert.equal(snsSend.mock.callCount(), 0);
  assert.equal(consoleError.mock.callCount(), 1);
  assertLoggedFailure(consoleError.mock.calls[0], 'msg-bad-json', SyntaxError);
});

test('reports schema-invalid products as batch item failures without writing or publishing', async (t) => {
  const { dynamoDBSend, snsSend, consoleError } = mockAws(t);
  const { title, ...missingTitle } = product();
  const invalidRecords = [
    sqsRecord('msg-missing-title', missingTitle),
    sqsRecord('msg-blank-title', product({ title: '   ' })),
    sqsRecord('msg-zero-price', product({ price: 0 })),
    sqsRecord('msg-string-price', product({ price: '40' })),
    sqsRecord('msg-negative-count', product({ count: -1 })),
    sqsRecord('msg-fractional-count', product({ count: 1.5 })),
    sqsRecord('msg-null-body', 'null'),
  ];
  const messageIds = invalidRecords.map(({ messageId }) => messageId);

  const response = await handler(sqsEvent(...invalidRecords));

  assert.deepEqual(response, failures(...messageIds));
  assert.equal(dynamoDBSend.mock.callCount(), 0);
  assert.equal(snsSend.mock.callCount(), 0);
  assert.equal(consoleError.mock.callCount(), messageIds.length);
  consoleError.mock.calls.forEach((call, index) => {
    const messageId = messageIds[index];
    assertLoggedFailure(call, messageId, {
      message: `Invalid product in SQS message ${messageId}`,
    });
  });
});

test('reports a DynamoDB failure as a batch item failure without publishing', async (t) => {
  const throttled = Object.assign(
    new Error('Rate of requests exceeds the allowed throughput'),
    { name: 'ProvisionedThroughputExceededException' },
  );
  const { dynamoDBSend, snsSend, consoleError } = mockAws(t, {
    dynamoDB: async () => {
      throw throttled;
    },
  });
  const azul = product();

  const response = await handler(sqsEvent(sqsRecord('msg-db-down', azul)));

  assert.deepEqual(response, failures('msg-db-down'));
  assert.equal(dynamoDBSend.mock.callCount(), 1);
  assertTransactWrite(commandsSent(dynamoDBSend)[0], 'msg-db-down', azul);
  assert.equal(snsSend.mock.callCount(), 0);
  assert.equal(consoleError.mock.callCount(), 1);
  assertLoggedFailure(
    consoleError.mock.calls[0],
    'msg-db-down',
    (error) => error === throttled,
  );
});

test('does not treat a transaction where only one conditional check failed as a duplicate', async (t) => {
  const partialConflict = transactionCanceled([
    'ConditionalCheckFailed',
    'None',
  ]);
  const { dynamoDBSend, snsSend, consoleError } = mockAws(t, {
    dynamoDB: async () => {
      throw partialConflict;
    },
  });

  const response = await handler(sqsEvent(sqsRecord('msg-partial', product())));

  assert.deepEqual(response, failures('msg-partial'));
  assert.equal(dynamoDBSend.mock.callCount(), 1);
  assert.equal(snsSend.mock.callCount(), 0);
  assertLoggedFailure(
    consoleError.mock.calls[0],
    'msg-partial',
    (error) => error === partialConflict,
  );
});

test('reports an SNS failure after the product was persisted as a batch item failure', async (t) => {
  const tables = createFakeTables();
  const snsDown = Object.assign(
    new Error('Request failed with an internal error'),
    { name: 'InternalErrorException' },
  );
  const { dynamoDBSend, snsSend, consoleError } = mockAws(t, {
    dynamoDB: tables.send,
    sns: async () => {
      throw snsDown;
    },
  });
  const azul = product();

  const response = await handler(sqsEvent(sqsRecord('msg-sns-down', azul)));

  assert.deepEqual(response, failures('msg-sns-down'));
  assert.equal(dynamoDBSend.mock.callCount(), 1);
  assertTransactWrite(commandsSent(dynamoDBSend)[0], 'msg-sns-down', azul);
  assert.deepEqual(tables.products.get('msg-sns-down'), {
    id: 'msg-sns-down',
    title: azul.title,
    description: azul.description,
    price: azul.price,
  });
  assert.deepEqual(tables.stock.get('msg-sns-down'), {
    product_id: 'msg-sns-down',
    count: azul.count,
  });
  assert.equal(snsSend.mock.callCount(), 1);
  assertPublish(commandsSent(snsSend)[0], 'msg-sns-down', azul);
  assert.equal(consoleError.mock.callCount(), 1);
  assertLoggedFailure(
    consoleError.mock.calls[0],
    'msg-sns-down',
    (error) => error === snsDown,
  );
});

test('republishes a redelivered message whose product is already persisted without writing a duplicate', async (t) => {
  const tables = createFakeTables();
  let snsAvailable = false;
  const { dynamoDBSend, snsSend } = mockAws(t, {
    dynamoDB: tables.send,
    sns: async () => {
      if (!snsAvailable) throw new Error('SNS unavailable');
      return { MessageId: 'sns-message-retry' };
    },
  });
  const azul = product();
  const record = sqsRecord('msg-retry', azul);

  // First delivery: the transaction commits, then the publish fails, so SQS
  // will redeliver the same message.
  assert.deepEqual(await handler(sqsEvent(record)), failures('msg-retry'));
  const storedProduct = structuredClone(tables.products.get('msg-retry'));
  const storedStock = structuredClone(tables.stock.get('msg-retry'));

  // Redelivery: both conditional checks fail and the publish is retried.
  snsAvailable = true;
  assert.deepEqual(await handler(sqsEvent(record)), failures());

  assert.equal(dynamoDBSend.mock.callCount(), 2);
  for (const command of commandsSent(dynamoDBSend)) {
    assertTransactWrite(command, 'msg-retry', azul);
  }
  await assert.rejects(dynamoDBSend.mock.calls[1].result, (error) => {
    assert.ok(error instanceof TransactionCanceledException);
    assert.deepEqual(
      error.CancellationReasons.map(({ Code }) => Code),
      ['ConditionalCheckFailed', 'ConditionalCheckFailed'],
    );
    return true;
  });

  assert.equal(tables.products.size, 1);
  assert.equal(tables.stock.size, 1);
  assert.deepEqual(tables.products.get('msg-retry'), storedProduct);
  assert.deepEqual(tables.stock.get('msg-retry'), storedStock);

  assert.equal(snsSend.mock.callCount(), 2);
  for (const command of commandsSent(snsSend)) {
    assertPublish(command, 'msg-retry', azul);
  }
});

test('keeps processing the rest of the batch when individual records fail', async (t) => {
  const tables = createFakeTables();
  const { dynamoDBSend, snsSend, consoleError } = mockAws(t, {
    dynamoDB: async (command) => {
      if (command.input.TransactItems[0].Put.Item.id === 'msg-db-fail') {
        throw new Error('DynamoDB unavailable');
      }
      return tables.send(command);
    },
    sns: async (command) => {
      if (JSON.parse(command.input.Message).id === 'msg-sns-fail') {
        throw new Error('SNS unavailable');
      }
      return { MessageId: `sns-${JSON.parse(command.input.Message).id}` };
    },
  });
  const first = product({ title: 'Azul', count: 2 });
  const dbFail = product({ title: 'Brass', count: 4 });
  const snsFail = product({ title: 'Cascadia', count: 0 });
  const last = product({ title: 'Dominion', count: 7 });

  const response = await handler(
    sqsEvent(
      sqsRecord('msg-ok-1', first),
      sqsRecord('msg-bad-json', '{'),
      sqsRecord('msg-db-fail', dbFail),
      sqsRecord('msg-sns-fail', snsFail),
      sqsRecord('msg-ok-2', last),
    ),
  );

  assert.deepEqual(
    response,
    failures('msg-bad-json', 'msg-db-fail', 'msg-sns-fail'),
  );

  const writes = commandsSent(dynamoDBSend);
  assert.equal(writes.length, 4);
  assertTransactWrite(writes[0], 'msg-ok-1', first);
  assertTransactWrite(writes[1], 'msg-db-fail', dbFail);
  assertTransactWrite(writes[2], 'msg-sns-fail', snsFail);
  assertTransactWrite(writes[3], 'msg-ok-2', last);

  const publishes = commandsSent(snsSend);
  assert.equal(publishes.length, 3);
  assertPublish(publishes[0], 'msg-ok-1', first);
  assertPublish(publishes[1], 'msg-sns-fail', snsFail);
  assertPublish(publishes[2], 'msg-ok-2', last);

  assert.deepEqual(
    [...tables.products.keys()],
    ['msg-ok-1', 'msg-sns-fail', 'msg-ok-2'],
  );
  assert.deepEqual([...tables.stock.values()], [
    { product_id: 'msg-ok-1', count: 2 },
    { product_id: 'msg-sns-fail', count: 0 },
    { product_id: 'msg-ok-2', count: 7 },
  ]);
  assert.deepEqual(
    consoleError.mock.calls.map(({ arguments: [message] }) => message),
    [
      'Error processing SQS message msg-bad-json:',
      'Error processing SQS message msg-db-fail:',
      'Error processing SQS message msg-sns-fail:',
    ],
  );
});
