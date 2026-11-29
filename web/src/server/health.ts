import 'server-only';
import { db, lastBackup } from './db';
import { userCount } from './users';

export function health() {
  try {
    db().prepare('SELECT 1').get();
    return { ok: true, accounts: userCount(), lastBackup: lastBackup() };
  } catch {
    return { ok: false, accounts: 0, lastBackup: null };
  }
}
