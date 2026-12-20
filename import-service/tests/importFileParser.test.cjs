const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { after, before, test } = require('node:test');
const { GetObjectCommand, S3Client } = require('@aws-sdk/client-s3');
const { SendMessageCommand, SQSClient } = require('@aws-sdk/client-sqs');

const QUEUE_URL =
  'https://sqs.us-east-1.amazonaws.com/123456789012/catalog-items-test';
const BUCKET = 'import-bucket-test';
const KEY = 'uploaded/products.csv';
const HEADER = 'title,description,price,count';

const realS3Send = S3Client.prototype.send;
const realSqsSend = SQSClient.prototype.send;
const realConsoleLog = console.log;
const realConsoleWarn = console.warn;

let handler;
let previousQueueUrl;

before(() => {
  previousQueueUrl = process.env.CATALOG_QUEUE_URL;
  process.env.CATALOG_QUEUE_URL = QUEUE_URL;
  ({ handler } = require('../src/handlers/importFileParser.ts'));
});

after(() => {
  if (previousQueueUrl === undefined) delete process.env.CATALOG_QUEUE_URL;
  else process.env.CATALOG_QUEUE_URL = previousQueueUrl;
  assertRealClientsRestored();
});

function assertRealClientsRestored() {
  assert.equal(S3Client.prototype.send, realS3Send);
  assert.equal(SQSClient.prototype.send, realSqsSend);
  assert.equal(console.log, realConsoleLog);
  assert.equal(console.warn, realConsoleWarn);
}

// Every test replaces both SDK clients, so no test can reach AWS. S3 serves the
// given CSV as a stream of Buffers, as GetObject does; any other command fails
// the test. t.mock restores the real methods when each test finishes.
function mockAws(t, csvLines) {
  assertRealClientsRestored();
  const s3Send = t.mock.method(S3Client.prototype, 'send', async (command) => {
    if (!(command instanceof GetObjectCommand)) {
      throw new Error(`Unexpected S3 call: ${command.constructor.name}`);
    }
    return { Body: Readable.from([Buffer.from(`${csvLines.join('\n')}\n`)]) };
  });
  const sqsSend = t.mock.method(SQSClient.prototype, 'send', async (command) => {
    if (!(command instanceof SendMessageCommand)) {
      throw new Error(`Unexpected SQS call: ${command.constructor.name}`);
    }
    return { MessageId: `sqs-message-${sqsSend.mock.callCount()}` };
  });
  return {
    s3Send,
    sqsSend,
    consoleWarn: t.mock.method(console, 'warn', () => {}),
    consoleLog: t.mock.method(console, 'log', () => {}),
  };
}

function s3Event(key) {
  return {
    Records: [
      {
        eventSource: 'aws:s3',
        eventName: 'ObjectCreated:Put',
        awsRegion: 'us-east-1',
        s3: { bucket: { name: BUCKET }, object: { key } },
      },
    ],
  };
}

function assertReadUploadedObject(s3Send) {
  assert.equal(s3Send.mock.callCount(), 1);
  const [command] = s3Send.mock.calls[0].arguments;
  assert.ok(command instanceof GetObjectCommand);
  assert.deepEqual(command.input, { Bucket: BUCKET, Key: KEY });
}

function queuedMessages(sqsSend) {
  return sqsSend.mock.calls.map(({ arguments: [command] }) => {
    assert.ok(command instanceof SendMessageCommand);
    const { MessageBody, ...rest } = command.input;
    assert.deepEqual(rest, { QueueUrl: QUEUE_URL });
    return JSON.parse(MessageBody);
  });
}

function skippedRows(consoleWarn) {
  return consoleWarn.mock.calls.map(({ arguments: [message, details] }) => {
    assert.equal(message, 'Skipping invalid CSV row');
    assert.equal(details.file, KEY);
    return details.row;
  });
}

test('skips rows whose price is 0 without queueing them', async (t) => {
  const { s3Send, sqsSend, consoleWarn } = mockAws(t, [
    HEADER,
    'Free Game,Price zero is not a valid product price,0,5',
    'Zero Padded Free Game,Zero-padded price is still zero,000,5',
  ]);

  await handler(s3Event(KEY));

  assertReadUploadedObject(s3Send);
  assert.equal(sqsSend.mock.callCount(), 0);
  assert.deepEqual(skippedRows(consoleWarn), [1, 2]);
});

test('queues a row with a valid price and count 0', async (t) => {
  const { s3Send, sqsSend, consoleWarn } = mockAws(t, [
    HEADER,
    '  Sold Out Game  ,  Zero stock is still a valid product  ,25,0',
  ]);

  await handler(s3Event(KEY));

  assertReadUploadedObject(s3Send);
  assert.deepEqual(queuedMessages(sqsSend), [
    {
      title: 'Sold Out Game',
      description: 'Zero stock is still a valid product',
      price: 25,
      count: 0,
    },
  ]);
  assert.equal(consoleWarn.mock.callCount(), 0);
});

test('skips rows with blank or invalid counts and keeps processing the file', async (t) => {
  const { s3Send, sqsSend, consoleWarn } = mockAws(t, [
    HEADER,
    'In Stock Game,Regular row,19,3',
    'Blank Count Game,Count is required,15,',
    'Whitespace Count Game,Count is required,15,   ',
    'Negative Count Game,Count cannot be negative,15,-1',
    'Fractional Count Game,Count must be an integer,15,1.5',
    'Wordy Count Game,Count must be numeric,15,many',
    'Free Game,Price zero is not a valid product price,0,2',
    'Sold Out Game,Zero stock is still a valid product,25,0',
  ]);

  await handler(s3Event(KEY));

  assertReadUploadedObject(s3Send);
  assert.deepEqual(queuedMessages(sqsSend), [
    { title: 'In Stock Game', description: 'Regular row', price: 19, count: 3 },
    {
      title: 'Sold Out Game',
      description: 'Zero stock is still a valid product',
      price: 25,
      count: 0,
    },
  ]);
  assert.deepEqual(skippedRows(consoleWarn), [2, 3, 4, 5, 6, 7]);
});
