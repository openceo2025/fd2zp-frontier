// アカウントと終わった対局の保存。Nodeに入っているSQLiteを、1つのファイルで使う。

import { createHash, randomInt, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { Color, Mode } from '@three-rules/engine';
import { MODES, opposite } from '@three-rules/engine';
import type { Account, GameRecord, Outcome, Profile, Tally } from '@three-rules/protocol';
import { STARTER_AVATARS, checkName, nameKey } from '@three-rules/protocol';
import { FRESH, type Glicko, rate } from './glicko';

/** 一度に返す対局の数 */
const PAGE = 20;
/** 一度も対局していないアカウントを消すまでの長さ */
const UNUSED_MS = 90 * 86_400_000;

const SCHEMA = `
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  CREATE TABLE IF NOT EXISTS players (
    id INTEGER PRIMARY KEY,
    key TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    face TEXT NOT NULL,
    rating INTEGER NOT NULL DEFAULT 1500,
    best INTEGER NOT NULL DEFAULT 1500,
    rated INTEGER NOT NULL DEFAULT 0,
    seen INTEGER NOT NULL
  ) STRICT;
  -- 全員が持っているもの以外の、持っているアバター
  CREATE TABLE IF NOT EXISTS avatars (
    player INTEGER NOT NULL,
    avatar TEXT NOT NULL,
    PRIMARY KEY (player, avatar)
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS games (at INTEGER PRIMARY KEY, record TEXT NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS results (
    player INTEGER NOT NULL,
    at INTEGER NOT NULL,
    color TEXT NOT NULL,
    mode TEXT NOT NULL,
    outcome TEXT NOT NULL,
    PRIMARY KEY (player, at)
  ) STRICT, WITHOUT ROWID;
  -- サーバーを更新するあいだ、途中の対局を置いておく
  CREATE TABLE IF NOT EXISTS tables (data TEXT NOT NULL) STRICT;
`;

/** 版ごとの作り替え。PRAGMA user_version に、済んだ数を残す */
const MIGRATIONS = [
  // 2026-12-05: Googleでの登録とアカウント名、Glicko-2。rating と best は使わなくなった。
  // それまでのレーティングは、ゲストどうしのお試しの対局だったので数え直す
  `ALTER TABLE players ADD COLUMN google TEXT;
   ALTER TABLE players ADD COLUMN named INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE players ADD COLUMN name_key TEXT;
   ALTER TABLE players ADD COLUMN r REAL NOT NULL DEFAULT ${FRESH.r};
   ALTER TABLE players ADD COLUMN rd REAL NOT NULL DEFAULT ${FRESH.rd};
   ALTER TABLE players ADD COLUMN vol REAL NOT NULL DEFAULT ${FRESH.vol};
   UPDATE players SET rated = 0;
   CREATE UNIQUE INDEX players_google ON players (google) WHERE google IS NOT NULL;
   CREATE UNIQUE INDEX players_name ON players (name_key) WHERE named = 1;
   -- Googleで前に登録したアカウントに、ほかの端末から入ったときの鍵
   CREATE TABLE devices (hash TEXT PRIMARY KEY, player INTEGER NOT NULL) STRICT, WITHOUT ROWID;`,
];

export const hashKey = (key: string) => createHash('sha256').update(key).digest('base64url');

interface Row extends Glicko {
  name: string;
  face: string;
  rated: number;
  google: string | null;
  named: number;
}

/** Googleでログインしたときに起きたこと */
export type Linked = 'same' | 'linked' | 'switched';

export class Store {
  private readonly db: DatabaseSync;
  /** 最後に残した対局の時刻。対局の識別にも使うので、同じ時刻を2度使わない */
  private last: number;

  constructor(file = ':memory:') {
    this.db = new DatabaseSync(file);
    this.db.exec(SCHEMA);
    const done = Number(this.one('PRAGMA user_version').user_version);
    for (const [i, sql] of MIGRATIONS.entries()) {
      if (i < done) continue;
      this.db.exec('BEGIN');
      this.db.exec(sql);
      this.db.exec(`PRAGMA user_version = ${i + 1}`);
      this.db.exec('COMMIT');
    }
    this.last = Number(this.one('SELECT max(at) AS at FROM games').at);
    this.run('DELETE FROM players WHERE seen < ? AND google IS NULL AND id NOT IN (SELECT player FROM results)', Date.now() - UNUSED_MS);
  }

  private run(sql: string, ...args: (string | number)[]) {
    return this.db.prepare(sql).run(...args);
  }
  private one(sql: string, ...args: (string | number)[]) {
    return this.db.prepare(sql).get(...args)!;
  }
  private row(id: number): Row {
    return this.one('SELECT * FROM players WHERE id = ?', id) as unknown as Row;
  }

  /** 鍵の持ち主の番号。初めての鍵なら、ゲストのアカウントを作る */
  login(key: string): number {
    const hash = hashKey(key);
    const device = this.db.prepare('SELECT player FROM devices WHERE hash = ?').get(hash);
    if (device) {
      this.run('UPDATE players SET seen = ? WHERE id = ?', Date.now(), device.player as number);
      return device.player as number;
    }
    const name = `ゲスト${randomInt(1_000, 10_000)}`;
    const face = STARTER_AVATARS[randomInt(STARTER_AVATARS.length)]!;
    const sql = `INSERT INTO players (key, name, face, seen) VALUES (?, ?, ?, ?)
      ON CONFLICT (key) DO UPDATE SET seen = excluded.seen RETURNING id`;
    return this.one(sql, hash, name, face, Date.now()).id as number;
  }

  /**
   * Googleでログインした。そのGoogleアカウントで前に登録していれば、この端末の鍵をそちらにつなぎ替える。
   * まだなら、いまのゲストのアカウントを登録したアカウントにする（それまでの成績は引き継ぐ）
   */
  linkGoogle(id: number, key: string, sub: string): Linked {
    const owner = this.db.prepare('SELECT id FROM players WHERE google = ?').get(sub)?.id as number | undefined;
    if (owner === id) return 'same';
    let to = owner;
    if (to === undefined && this.row(id).google === null) {
      this.run('UPDATE players SET google = ?, r = ?, rd = ?, vol = ?, rated = 0 WHERE id = ?', sub, FRESH.r, FRESH.rd, FRESH.vol, id);
      return 'linked';
    }
    // 別のGoogleアカウントで登録してある端末から、初めてのGoogleアカウントで入った
    to ??= this.one(
      'INSERT INTO players (key, name, face, seen, google) VALUES (?, ?, ?, ?, ?) RETURNING id',
      hashKey(randomUUID()), `ゲスト${randomInt(1_000, 10_000)}`, STARTER_AVATARS[0]!, Date.now(), sub,
    ).id as number;
    this.run('INSERT OR REPLACE INTO devices VALUES (?, ?)', hashKey(key), to);
    return 'switched';
  }

  /** 登録した人のアカウント名を決める。使えなければ理由を返す */
  setName(id: number, name: string): string | null {
    if (this.row(id).google === null) return 'ログインすると、アカウント名を決められます';
    const error = checkName(name);
    if (error) return error;
    const key = nameKey(name);
    const taken = this.db.prepare('SELECT id FROM players WHERE named = 1 AND name_key = ? AND id != ?').get(key, id);
    if (taken) return 'その名前は、もう使われています';
    this.run('UPDATE players SET name = ?, name_key = ?, named = 1 WHERE id = ?', name.normalize('NFKC').trim(), key, id);
    return null;
  }

  /** 持っていないアバターなら、前のままにする */
  setFace(id: number, face: string): void {
    if (this.account(id).avatars.includes(face)) this.run('UPDATE players SET face = ? WHERE id = ?', face, id);
  }

  /** 登録した人どうしか。レーティングが動くのは、このときだけ */
  members(...ids: number[]): boolean {
    return ids.every((id) => this.row(id).google !== null);
  }

  profile(id: number): Profile {
    const { name, face, r, rated, google } = this.row(id);
    return google === null
      ? { name, face, kind: 'guest', rating: null, games: rated }
      : { name, face, kind: 'member', rating: Math.round(r), games: rated };
  }

  account(id: number): Account {
    const extra = this.db.prepare('SELECT avatar FROM avatars WHERE player = ?').all(id);
    const named = this.row(id).named === 1;
    return { ...this.profile(id), named, avatars: [...STARTER_AVATARS, ...extra.map((r) => r.avatar as string)] };
  }

  /** 終わった対局を残す。rated ならレーティングも動かす */
  finish(players: Record<Color, number>, game: Omit<GameRecord, 'at' | 'me'>, rated: boolean): void {
    this.last = Math.max(Date.now(), this.last + 1);
    const before = { W: this.row(players.W), B: this.row(players.B) };
    const { winner, mode } = game.result;
    this.db.exec('BEGIN');
    try {
      this.run('INSERT INTO games VALUES (?, ?)', this.last, JSON.stringify({ at: this.last, ...game }));
      for (const color of ['W', 'B'] as const) {
        const outcome: Outcome = winner === null ? 'draw' : winner === color ? 'win' : 'loss';
        this.run('INSERT INTO results VALUES (?, ?, ?, ?, ?)', players[color], this.last, color, mode, outcome);
        if (!rated) continue;
        const score = { win: 1, draw: 0.5, loss: 0 }[outcome];
        const { r, rd, vol } = rate(before[color], before[opposite(color)], score);
        this.run('UPDATE players SET r = ?, rd = ?, vol = ?, rated = rated + 1 WHERE id = ?', r, rd, vol, players[color]);
      }
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  /** 終わった対局を新しい順に */
  games(id: number, before = Number.MAX_SAFE_INTEGER): { list: GameRecord[]; more: boolean; tally: Tally } {
    const rows = this.db
      .prepare('SELECT color, record FROM results JOIN games USING (at) WHERE player = ? AND at < ? ORDER BY at DESC LIMIT ?')
      .all(id, before, PAGE + 1);
    const tally = Object.fromEntries(MODES.map((m) => [m, { win: 0, loss: 0, draw: 0 }])) as Tally;
    const counts = this.db.prepare('SELECT mode, outcome, count(*) AS n FROM results WHERE player = ? GROUP BY mode, outcome');
    for (const r of counts.all(id)) tally[r.mode as Mode][r.outcome as Outcome] = r.n as number;
    return {
      list: rows.slice(0, PAGE).map((r) => ({ ...JSON.parse(r.record as string), me: r.color }) as GameRecord),
      more: rows.length > PAGE,
      tally,
    };
  }

  /** 途中の対局を預ける */
  keepTables(tables: readonly unknown[]): void {
    for (const t of tables) this.run('INSERT INTO tables VALUES (?)', JSON.stringify(t));
  }
  /** 預けた対局を受け取る */
  takeTables(): unknown[] {
    return this.db
      .prepare('DELETE FROM tables RETURNING data')
      .all()
      .map((r) => JSON.parse(r.data as string) as unknown);
  }

  close(): void {
    this.db.close();
  }
}
