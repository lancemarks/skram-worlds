import * as fs from 'fs-extra';
import { randomBytes } from 'node:crypto';
import * as os from 'node:os';
import * as path from 'node:path';
import { writeWorldArchive } from './bedrock-export.files';

describe('a world archive an import would refuse', () => {
  let mcData: string;
  const write = (limits: Parameters<typeof writeWorldArchive>[3]) => writeWorldArchive(mcData, 'island', path.join(mcData, 'out.mcworld'), limits);

  beforeEach(async () => {
    mcData = await fs.mkdtemp(path.join(os.tmpdir(), 'minepanel-world-limits-'));
    await fs.outputFile(path.join(mcData, 'worlds', 'island', 'level.dat'), 'dat');
    await fs.outputFile(path.join(mcData, 'worlds', 'island', 'db', '1.ldb'), randomBytes(4096));
  });

  afterEach(async () => {
    await fs.remove(mcData);
  });

  it.each([
    ['one file is too big', { entry: 100, count: 10, archive: 1e6 }],
    ['there are too many files', { entry: 1e6, count: 1, archive: 1e6 }],
    ['the finished file is too big', { entry: 1e6, count: 10, archive: 1000 }],
  ])('is not written as ready when %s', async (_case, limits) => {
    await expect(write(limits)).rejects.toMatchObject({ response: { reason: 'big' } });
  });

  it('is written when everything fits', async () => {
    await write({ entry: 4096, count: 2, archive: 1e6 });
  });
});
