// Googleで登録した人の、アカウント名と Google のアカウント番号（sub）を出す。運営の人を決めるとき（ADMIN_GOOGLE）に使う。
//   node --disable-warning=ExperimentalWarning /opt/frontier/current/deploy/members.mjs
import { DatabaseSync } from 'node:sqlite';

const db = new DatabaseSync('/var/lib/frontier/frontier.db', { readOnly: true });
for (const r of db.prepare('SELECT name, google FROM players WHERE google IS NOT NULL ORDER BY id').all()) console.log(`${r.name}\t${r.google}`);
