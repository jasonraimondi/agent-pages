// Node loads this before a command, because a missing package can prevent the command itself from saying why.
import { requireInstalled } from './installed.ts';

try {
  requireInstalled();
} catch (err) {
  console.error((err as Error).message);
  // Node itself never exits with this code, so install.sh can tell an incomplete install from a Node that fails.
  process.exit(78);
}
