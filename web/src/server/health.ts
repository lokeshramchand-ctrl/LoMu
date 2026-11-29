import 'server-only';
import { db, lastBackup } from './db';

export function health() {
  try {
    db().prepare('SELECT 1').get();
    return { ok: true, lastBackup: lastBackup() };
  } catch {
    return { ok: false, lastBackup: null };
  }
}
