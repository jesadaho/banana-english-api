import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { PrismaClient } from '@prisma/client';
import { buildYearRecap, type CompetitionBoard } from '../src/year-recap/year-recap.snapshot';

function parseBoards(value: unknown): CompetitionBoard[] {
  if (!Array.isArray(value)) throw new Error('Expected an array of finalized leaderboards');
  const ids = new Set<string>();
  for (const board of value) {
    if (!board || typeof board.id !== 'string' || !board.id.trim() || ids.has(board.id)
      || typeof board.name !== 'string' || !board.name.trim() || board.name.length > 80
      || (board.kind !== 'event' && board.kind !== 'minigame')
      || typeof board.closedAt !== 'string' || !Array.isArray(board.scores)) {
      throw new Error('Invalid or duplicate finalized leaderboard');
    }
    ids.add(board.id);
    for (const entry of board.scores) {
      if (!entry || typeof entry.userId !== 'string' || !entry.userId.trim() || typeof entry.score !== 'number'
        || !Number.isFinite(entry.score)) throw new Error('Invalid finalized leaderboard row');
    }
  }
  return value as CompetitionBoard[];
}

async function main() {
  const { values } = parseArgs({ options: { publish: { type: 'boolean' }, competitions: { type: 'string' } } });
  const boards = values.competitions
    ? parseBoards(JSON.parse(await readFile(values.competitions, 'utf8')))
    : [];
  const prisma = new PrismaClient();
  try {
    console.log(JSON.stringify(await buildYearRecap(prisma, boards, values.publish ?? false), null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
