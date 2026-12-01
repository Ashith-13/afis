import fs from 'fs';
import path from 'path';
import logger from './logger';

const DEAD_LETTER_PATH = path.resolve(__dirname, '../../logs/audit-dead-letter.jsonl');
const inMemoryDeadLetterQueue: any[] = [];
const MAX_MEM_QUEUE = 1000;

/**
 * Appends an uncommitted audit entry to the emergency dead-letter log.
 * Uses atomic POSIX append mode (O_APPEND).
 * If filesystem writes fail (e.g. disk exhaustion or read-only container),
 * gracefully falls back to an in-memory bounded ring-buffer.
 */
export function appendAuditDeadLetter(entry: Record<string, any>): void {
  try {
    const dir = path.dirname(DEAD_LETTER_PATH);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const line = JSON.stringify(entry) + '\n';
    fs.appendFileSync(DEAD_LETTER_PATH, line, { flag: 'a', encoding: 'utf8' });
  } catch (fsErr: any) {
    logger.error('CRITICAL: Audit dead-letter file write failed, buffering in memory', {
      error: fsErr?.message,
    });
    inMemoryDeadLetterQueue.push(entry);
    if (inMemoryDeadLetterQueue.length > MAX_MEM_QUEUE) {
      inMemoryDeadLetterQueue.shift();
    }
  }
}

export function getInMemoryDeadLetterQueue(): any[] {
  return [...inMemoryDeadLetterQueue];
}

export function clearInMemoryDeadLetterQueue(): void {
  inMemoryDeadLetterQueue.length = 0;
}
