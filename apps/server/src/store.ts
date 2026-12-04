// アカウントと終わった対局の保存。Nodeに入っているSQLiteを、1つのファイルで使う。

import { createHash, randomInt } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { Color, Mode } from '@three-rules/engine';
import { MODES, opposite } from '@three-rules/engine';
import type { Account, GameRecord, Outcome, Profile, Tally } from '@three-rules/protocol';
import { NAME_MAX, STARTER_AVATARS } from '@three-rules/protocol';

const START_RATING = 1500;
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
    rating INTEGER NOT NULL DEFAULT ${START_RATING},
    best INTEGER NOT NULL DEFAULT ${START_RATING},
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

/** 段級位。1500が10級で、級は20点ごと、段は50点ごとに上がる */
export function rankOf(rating: number): string {
  const up = rating - START_RATING;
  if (up < 200) return `${10 - Math.max(0, Math.floor(up / 20))}級`;
  const dan = Math.min(9, 1 + Math.floor((up - 200) / 50));
  return dan === 1 ? '初段' : `${'二三四五六七八九'[dan - 2]}段`;
}

/** 対局後のレーティング（Elo）。初めの20局は大きく動く。score は勝ち1、引き分け0.5、負け0 */
export function newRating(mine: number, rival: number, score: number, played: number): number {
  const expected = 1 / (1 + 10 ** ((rival - mine) / 400));
  return Math.round(mine + (played < 20 ? 40 : 20) * (score - expected));
}

/** 名前から、見えない文字や表示を崩す文字を除く */
const cleanName = (name: string) => [...name.replace(/\p{C}/gu, '').trim()].slice(0, NAME_MAX).join('');

interface Row {
  name: string;
  face: string;
  rating: number;
  best: number;
  rated: number;
}

export class Store {
  private readonly db: DatabaseSync;
  /** 最後に残した対局の時刻。対局の識別にも使うので、同じ時刻を2度使わない */
  private last: number;

  constructor(file = ':memory:') {
    this.db = new DatabaseSync(file);
    this.db.exec(SCHEMA);
    this.last = Number(this.one('SELECT max(at) AS at FROM games').at);
    this.run('DELETE FROM players WHERE seen < ? AND id NOT IN (SELECT player FROM results)', Date.now() - UNUSED_MS);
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

  /** 鍵の持ち主の番号。初めての鍵なら、新しいアカウントを作る */
  login(key: string): number {
    const hash = createHash('sha256').update(key).digest('base64url');
    const name = `プレイヤー${randomInt(1_000, 10_000)}`;
    const face = STARTER_AVATARS[randomInt(STARTER_AVATARS.length)]!;
    const sql = `INSERT INTO players (key, name, face, seen) VALUES (?, ?, ?, ?)
      ON CONFLICT (key) DO UPDATE SET seen = excluded.seen RETURNING id`;
    return this.one(sql, hash, name, face, Date.now()).id as number;
  }

  /** 使えない名前や、持っていないアバターなら、前のままにする */
  rename(id: number, name: string, face: string): void {
    const old = this.account(id);
    this.run(
      'UPDATE players SET name = ?, face = ? WHERE id = ?',
      cleanName(name) || old.name,
      old.avatars.includes(face) ? face : old.face,
      id,
    );
  }

  profile(id: number): Profile {
    const { name, face, rating, best } = this.row(id);
    return { name, face, rating, rank: rankOf(best) };
  }

  account(id: number): Account {
    const extra = this.db.prepare('SELECT avatar FROM avatars WHERE player = ?').all(id);
    return { ...this.profile(id), avatars: [...STARTER_AVATARS, ...extra.map((r) => r.avatar as string)] };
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
        const me = before[color];
        const rating = newRating(me.rating, before[opposite(color)].rating, score, me.rated);
        const sql = 'UPDATE players SET rating = ?, best = ?, rated = rated + 1 WHERE id = ?';
        this.run(sql, rating, Math.max(me.best, rating), players[color]);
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
