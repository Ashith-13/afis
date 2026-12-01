/**
 * Verification script for MongoMemoryReplSet and multi-document transactions.
 * Uses standard Mongoose and mongodb-memory-server APIs without monkey-patching.
 */

import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose, { Schema } from 'mongoose';

const TestItemSchema = new Schema({
  name: { type: String, required: true },
  value: { type: Number, required: true },
});

const TestItem = mongoose.models.TestItem || mongoose.model('TestItem', TestItemSchema);

export async function verifyReplicaSetAndTransactions(): Promise<{
  replicaSetUri: string;
  transactionCommitted: boolean;
  transactionAborted: boolean;
}> {
  console.log('1. Starting MongoMemoryReplSet (1 member)...');
  const replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1 },
  });

  const uri = replSet.getUri();
  console.log('2. Replica set running at:', uri);

  console.log('3. Connecting Mongoose to replica set...');
  await mongoose.connect(uri);
  await TestItem.createCollection();

  // Test committed transaction
  console.log('4. Testing committed multi-document transaction...');
  const session1 = await mongoose.startSession();
  session1.startTransaction();

  await TestItem.create([{ name: 'itemA', value: 100 }], { session: session1 });
  await TestItem.create([{ name: 'itemB', value: 200 }], { session: session1 });

  await session1.commitTransaction();
  await session1.endSession();

  const countAfterCommit = await TestItem.countDocuments();
  if (countAfterCommit !== 2) {
    throw new Error(`Expected 2 items after commit, found ${countAfterCommit}`);
  }
  console.log('   Committed transaction verified (2 items present).');

  // Test aborted transaction (rollback)
  console.log('5. Testing aborted transaction (atomicity & rollback)...');
  const session2 = await mongoose.startSession();
  session2.startTransaction();

  await TestItem.create([{ name: 'itemC', value: 300 }], { session: session2 });
  await session2.abortTransaction();
  await session2.endSession();

  const countAfterAbort = await TestItem.countDocuments();
  if (countAfterAbort !== 2) {
    throw new Error(`Expected still 2 items after abort, found ${countAfterAbort}`);
  }
  console.log('   Aborted transaction verified (rollback succeeded, count still 2).');

  // Cleanup
  await mongoose.disconnect();
  await replSet.stop();
  console.log('6. Replica set stopped cleanly.');

  return {
    replicaSetUri: uri,
    transactionCommitted: true,
    transactionAborted: true,
  };
}

if (require.main === module) {
  verifyReplicaSetAndTransactions()
    .then((res) => {
      console.log('SUCCESS: MongoMemoryReplSet and transactions fully verified!', res);
      process.exit(0);
    })
    .catch((err) => {
      console.error('FAILURE: Verification failed:', err);
      process.exit(1);
    });
}
