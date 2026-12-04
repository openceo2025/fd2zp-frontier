// アカウントと対局の控えを取る。曜日ごとに上書きするので、1週間分が残る。cron から毎日動く。
import { mkdirSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const dir = '/var/backups/frontier';
const file = `${dir}/${new Date().getDay()}.db`;
mkdirSync(dir, { recursive: true, mode: 0o700 });
rmSync(file, { force: true });
new DatabaseSync('/var/lib/frontier/frontier.db', { readOnly: true }).exec(`VACUUM INTO '${file}'`);
