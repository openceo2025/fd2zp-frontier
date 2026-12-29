// アカウントと終わった対局の保存。Nodeに入っているSQLiteを、1つのファイルで使う。

import { createHash, randomInt, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { Color, Edition, Mode } from '@three-rules/engine';
import { MODES, OFFICIAL_ID, opposite } from '@three-rules/engine';
import type {
  Account,
  AdminData,
  AdminPlayer,
  AiStudy,
  BetaReply,
  ContactKind,
  GameRecord,
  Outcome,
  Profile,
  RankRow,
  ReportReason,
  Tally,
  TimeControl,
} from '@three-rules/protocol';
import type { BetaTiming } from './room';
import { PLACEMENT_GAMES, STARTER_AVATARS, checkName, nameKey, seasonOf } from '@three-rules/protocol';
import { FRESH, type Glicko, rate, rest } from './glicko';
import { replayAiStudy } from './ai-study';

/** 一度に返す対局の数 */
const PAGE = 20;
const DAY = 86_400_000;
/** 一度も対局していないアカウントを消すまでの長さ */
const UNUSED_MS = 90 * DAY;
/** 途中で抜けた回数がこれに届くと、相手探しを待たせる */
export const STRIKES_TO_WAIT = 3;
/** 待たせる長さ。回数が増えるごとに倍にし、上限で止める */
const WAIT_MS = 5 * 60_000;
const WAIT_MAX = 60 * 60_000;
/** 同じ2人のあいだで、24時間にレーティングが動く対局の数 */
export const PAIR_RATED_PER_DAY = 3;
/** 1日に送れるお問い合わせと通報の数 */
const CONTACTS_PER_DAY = 5;
const REPORTS_PER_DAY = 10;
/** 残しておく画面のエラーの数 */
const ERRORS_KEPT = 1000;
/** ランキングに載る人数と、載るための最後の対局からの長さ */
const RANKING_SIZE = 100;
const RANKING_ACTIVE = 90 * DAY;
/** 退会した人の、棋譜での表示 */
export const LEFT_PROFILE: Profile = { name: '退会したプレイヤー', face: 'kaelhar', kind: 'guest', rating: null, games: 0 };

const SCHEMA = `
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA foreign_keys = ON;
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
  -- 研究用のデータは棋譜と別にし、対局者・観戦者に個人の回答を返さない。
  CREATE TABLE IF NOT EXISTS beta_games (
    at INTEGER PRIMARY KEY REFERENCES games(at) ON DELETE CASCADE, timing TEXT NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS beta_replies (
    at INTEGER NOT NULL REFERENCES beta_games(at) ON DELETE CASCADE,
    color TEXT NOT NULL CHECK(color IN ('W','B')), reply TEXT NOT NULL, PRIMARY KEY (at,color)
  ) STRICT, WITHOUT ROWID;
  -- 両者が指す前に終わった対局は、個人や時刻を持たない件数だけを残す。
  CREATE TABLE IF NOT EXISTS beta_assignments (
    edition TEXT NOT NULL, start TEXT NOT NULL, n INTEGER NOT NULL CHECK(n > 0),
    PRIMARY KEY(edition,start)
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS beta_short (
    edition TEXT NOT NULL, start TEXT NOT NULL, reason TEXT NOT NULL, n INTEGER NOT NULL,
    PRIMARY KEY(edition,start,reason)
  ) STRICT, WITHOUT ROWID;
  -- 本人が選んだ端末内AI戦。レーティング、観戦、対人の調査には利用しない。
  CREATE TABLE IF NOT EXISTS beta_ai (
    player INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    id INTEGER NOT NULL, at INTEGER NOT NULL, study TEXT NOT NULL, PRIMARY KEY(player,id)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS beta_ai_age ON beta_ai(at);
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
  // 2026-12-06: 公開に向けて。運営が止める、途中で抜けた回数、シーズン、問い合わせ・通報、画面のエラー
  `ALTER TABLE players ADD COLUMN banned INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE players ADD COLUMN strikes INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE players ADD COLUMN strike_at INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE players ADD COLUMN wait_until INTEGER NOT NULL DEFAULT 0;
   -- 最後にレーティングの付く対局をした時刻。休んだ分だけ、確からしさを広げる
   ALTER TABLE players ADD COLUMN rated_at INTEGER NOT NULL DEFAULT 0;
   CREATE TABLE seasons (
     player INTEGER NOT NULL,
     season INTEGER NOT NULL,
     peak REAL NOT NULL,
     games INTEGER NOT NULL,
     PRIMARY KEY (player, season)
   ) STRICT, WITHOUT ROWID;
   -- レーティングの付いた対局の組み合わせ。a < b
   CREATE TABLE pairs (at INTEGER NOT NULL, a INTEGER NOT NULL, b INTEGER NOT NULL) STRICT;
   CREATE INDEX pairs_ab ON pairs (a, b, at);
   CREATE TABLE inquiries (
     id INTEGER PRIMARY KEY,
     at INTEGER NOT NULL,
     player INTEGER NOT NULL,
     kind TEXT NOT NULL,
     body TEXT NOT NULL,
     reply TEXT NOT NULL,
     done INTEGER NOT NULL DEFAULT 0
   ) STRICT;
   CREATE TABLE reports (
     id INTEGER PRIMARY KEY,
     at INTEGER NOT NULL,
     reporter INTEGER NOT NULL,
     target INTEGER NOT NULL,
     reason TEXT NOT NULL,
     done INTEGER NOT NULL DEFAULT 0
   ) STRICT;
   CREATE TABLE client_errors (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, message TEXT NOT NULL, place TEXT NOT NULL) STRICT;`,
];

export const hashKey = (key: string) => createHash('sha256').update(key).digest('base64url');

interface Row extends Glicko {
  id: number;
  name: string;
  face: string;
  rated: number;
  google: string | null;
  named: number;
  banned: number;
  strikes: number;
  strike_at: number;
  wait_until: number;
  rated_at: number;
  seen: number;
}

/** Googleでログインしたときに起きたこと */
export type Linked = 'same' | 'linked' | 'switched';

export class Store {
  private readonly db: DatabaseSync;
  /** 最後に残した対局の時刻。対局の識別にも使うので、同じ時刻を2度使わない */
  private last: number;
  /** 運営の画面を開ける Google アカウント */
  private readonly admins: ReadonlySet<string>;
  /** 現在時刻（試験では進められる） */
  readonly now: () => number;

  constructor(file = ':memory:', opts: { admins?: Iterable<string>; now?: () => number } = {}) {
    this.db = new DatabaseSync(file);
    this.admins = new Set(opts.admins ?? []);
    this.now = opts.now ?? Date.now;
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
    this.run('DELETE FROM beta_ai WHERE at < ?', this.now() - 90*DAY);
    this.run(
      'DELETE FROM players WHERE seen < ? AND google IS NULL AND id NOT IN (SELECT player FROM results)',
      this.now() - UNUSED_MS,
    );
  }

  private run(sql: string, ...args: (string | number | null)[]) {
    return this.db.prepare(sql).run(...args);
  }
  private one(sql: string, ...args: (string | number | null)[]) {
    return this.db.prepare(sql).get(...args)!;
  }
  private all(sql: string, ...args: (string | number | null)[]) {
    return this.db.prepare(sql).all(...args);
  }
  private row(id: number): Row {
    return this.one('SELECT * FROM players WHERE id = ?', id) as unknown as Row;
  }
  private transaction(work: () => void) {
    this.db.exec('BEGIN');
    try {
      work();
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  exists(id: number): boolean {
    return !!this.db.prepare('SELECT 1 FROM players WHERE id = ?').get(id);
  }

  /** 鍵の持ち主の番号。初めての鍵なら、ゲストのアカウントを作る */
  login(key: string): number {
    const hash = hashKey(key);
    const device = this.db.prepare('SELECT player FROM devices WHERE hash = ?').get(hash);
    if (device && this.exists(device.player as number)) {
      this.run('UPDATE players SET seen = ? WHERE id = ?', this.now(), device.player as number);
      return device.player as number;
    }
    const name = `ゲスト${randomInt(1_000, 10_000)}`;
    const face = STARTER_AVATARS[randomInt(STARTER_AVATARS.length)]!;
    const sql = `INSERT INTO players (key, name, face, seen) VALUES (?, ?, ?, ?)
      ON CONFLICT (key) DO UPDATE SET seen = excluded.seen RETURNING id`;
    return this.one(sql, hash, name, face, this.now()).id as number;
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
      this.run(
        'UPDATE players SET google = ?, r = ?, rd = ?, vol = ?, rated = 0 WHERE id = ?',
        sub,
        FRESH.r,
        FRESH.rd,
        FRESH.vol,
        id,
      );
      return 'linked';
    }
    // 別のGoogleアカウントで登録してある端末から、初めてのGoogleアカウントで入った
    to ??= this.one(
      'INSERT INTO players (key, name, face, seen, google) VALUES (?, ?, ?, ?, ?) RETURNING id',
      hashKey(randomUUID()),
      `ゲスト${randomInt(1_000, 10_000)}`,
      STARTER_AVATARS[0]!,
      this.now(),
      sub,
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

  /** 運営が止めたアカウントか */
  banned(id: number): boolean {
    return this.row(id).banned === 1;
  }

  /** 相手探しに使う、いまのレーティング。ゲストは null */
  rating(id: number): number | null {
    const { google, r } = this.row(id);
    return google === null ? null : r;
  }

  profile(id: number): Profile {
    const { name, face, r, rated, google } = this.row(id);
    return google === null
      ? { name, face, kind: 'guest', rating: null, games: rated }
      : { name, face, kind: 'member', rating: Math.round(r), games: rated };
  }

  account(id: number): Account {
    const extra = this.all('SELECT avatar FROM avatars WHERE player = ?', id);
    const { named, google } = this.row(id);
    const season = this.db.prepare('SELECT peak FROM seasons WHERE player = ? AND season = ?').get(id, seasonOf(this.now()));
    return {
      ...this.profile(id),
      named: named === 1,
      admin: google !== null && this.admins.has(google),
      peak: season && (season.peak as number) > 0 ? Math.round(season.peak as number) : null,
      avatars: [...STARTER_AVATARS, ...extra.map((r) => r.avatar as string)],
    };
  }

  /** 同じ2人のあいだで、24時間にレーティングが動いた対局の数 */
  pairRated(x: number, y: number): number {
    const [a, b] = x < y ? [x, y] : [y, x];
    return Number(this.one('SELECT count(*) AS n FROM pairs WHERE a = ? AND b = ? AND at > ?', a, b, this.now() - DAY).n);
  }

  /** 終わった対局を残す。rated ならレーティングも動かす */
  finish(players: Record<Color, number>, game: Omit<GameRecord, 'at' | 'me'>, rated: boolean,
         timing?: BetaTiming & { tc: TimeControl; seek: boolean; abandoned: boolean }): number {
    if (rated && game.edition !== OFFICIAL_ID) throw new Error('レーティングを更新できるのは正式ルールの対局だけです');
    const now = this.now();
    this.last = Math.max(now, this.last + 1);
    // 休んでいた分、確からしさを広げてから計算する
    const before = { W: rest(this.row(players.W), now), B: rest(this.row(players.B), now) };
    const { winner, mode } = game.result;
    const season = seasonOf(now);
    this.transaction(() => {
      this.run('INSERT INTO games VALUES (?, ?)', this.last, JSON.stringify({ at: this.last, ...game }));
      if (game.edition && timing)
        this.run('INSERT INTO beta_games VALUES (?, ?)', this.last, JSON.stringify(timing));
      for (const color of ['W', 'B'] as const) {
        const outcome: Outcome = winner === null ? 'draw' : winner === color ? 'win' : 'loss';
        this.run('INSERT INTO results VALUES (?, ?, ?, ?, ?)', players[color], this.last, color, mode, outcome);
        if (!rated) continue;
        const score = { win: 1, draw: 0.5, loss: 0 }[outcome];
        const { r, rd, vol } = rate(before[color], before[opposite(color)], score);
        const id = players[color];
        this.run('UPDATE players SET r = ?, rd = ?, vol = ?, rated = rated + 1, rated_at = ? WHERE id = ?', r, rd, vol, now, id);
        // 認定戦が終わってからの最高を、シーズンの記録にする
        const placed = this.row(id).rated >= PLACEMENT_GAMES;
        this.run(
          `INSERT INTO seasons VALUES (?, ?, ?, 1)
           ON CONFLICT (player, season) DO UPDATE SET games = games + 1, peak = CASE WHEN ? THEN max(peak, excluded.peak) ELSE peak END`,
          id,
          season,
          placed ? r : 0,
          placed ? 1 : 0,
        );
      }
      if (rated) {
        const [a, b] = players.W < players.B ? [players.W, players.B] : [players.B, players.W];
        this.run('INSERT INTO pairs VALUES (?, ?, ?)', now, a, b);
      }
    });
    return this.last;
  }

  /** 再戦成立時に数だけ記録する。指す前の離脱でも、個人や時刻との対応は作らない。 */
  assignBeta(edition: Edition, start: Mode) {
    this.run('INSERT INTO beta_assignments VALUES (?, ?, 1) ON CONFLICT(edition,start) DO UPDATE SET n=n+1',
      edition, start);
  }

  shortBeta(edition: Edition, start: Mode, reason: string) {
    this.run('INSERT INTO beta_short VALUES (?, ?, ?, 1) ON CONFLICT(edition,start,reason) DO UPDATE SET n=n+1',
      edition, start, reason);
  }

  saveAiStudy(player:number, id:number, study:AiStudy) {
    const data = JSON.stringify(study);
    const old = this.db.prepare('SELECT study FROM beta_ai WHERE player=? AND id=?').get(player,id);
    if (old) return old.study === data;
    if (!replayAiStudy(study)) return false;
    this.run('INSERT INTO beta_ai VALUES (?,?,?,?)',player,id,this.now(),data);
    return true;
  }

  /** 回答は本人のものだけ、1色1回。対局の終了後にのみ呼ぶ。 */
  saveBetaReply(player: number, at: number, color: Color, reply: BetaReply): boolean {
    const row = this.db.prepare(
      'SELECT record FROM beta_games JOIN games USING(at) JOIN results USING(at) WHERE at = ? AND player = ? AND color = ?',
    ).get(at, player, color);
    if (!row) return false;
    const game = JSON.parse(row.record as string) as GameRecord;
    if (!game.edition || (reply.settled !== null && reply.settled > game.turns.length)) return false;
    if (reply.changes.some((x) => !game.turns[x.ply - 1]?.change ||
      (x.understood != null && x.understood + x.ply > game.turns.length))) return false;
    return this.run('INSERT OR IGNORE INTO beta_replies VALUES (?, ?, ?)', at, color, JSON.stringify(reply)).changes === 1;
  }

  /** 終わった対局を新しい順に */
  games(id: number, before = Number.MAX_SAFE_INTEGER): { list: GameRecord[]; more: boolean; tally: Tally } {
    const rows = this.all(
      'SELECT color, record FROM results JOIN games USING (at) WHERE player = ? AND at < ? ORDER BY at DESC LIMIT ?',
      id,
      before,
      PAGE + 1,
    );
    const tally = Object.fromEntries(MODES.map((m) => [m, { win: 0, loss: 0, draw: 0 }])) as Tally;
    for (const r of this.all('SELECT mode, outcome, count(*) AS n FROM results WHERE player = ? GROUP BY mode, outcome', id)) {
      tally[r.mode as Mode][r.outcome as Outcome] = r.n as number;
    }
    return {
      list: rows.slice(0, PAGE).map((r) => ({ ...JSON.parse(r.record as string), me: r.color }) as GameRecord),
      more: rows.length > PAGE,
      tally,
    };
  }

  // ------------------------------------------------ 途中で抜ける人

  /** 途中で抜けた。相手探しを待たせる長さを返す（待たせなければ0） */
  strike(id: number): number {
    const now = this.now();
    const { strikes, strike_at } = this.row(id);
    const count = (now - strike_at > DAY ? 0 : strikes) + 1;
    const wait = count >= STRIKES_TO_WAIT ? Math.min(WAIT_MAX, WAIT_MS * 2 ** (count - STRIKES_TO_WAIT)) : 0;
    this.run(
      'UPDATE players SET strikes = ?, strike_at = ?, wait_until = max(wait_until, ?) WHERE id = ?',
      count,
      now,
      now + wait,
      id,
    );
    return wait;
  }

  /** 相手探しを待つ残り（ミリ秒） */
  waitLeft(id: number): number {
    return Math.max(0, this.row(id).wait_until - this.now());
  }

  // ------------------------------------------------ ランキング

  ranking(id: number): { list: RankRow[]; me: number | null; season: number } {
    const where = `google IS NOT NULL AND banned = 0 AND rated >= ${PLACEMENT_GAMES} AND rated_at > ?`;
    const since = this.now() - RANKING_ACTIVE;
    const list = this.all(
      `SELECT name, face, r, rated FROM players WHERE ${where} ORDER BY r DESC, id LIMIT ?`,
      since,
      RANKING_SIZE,
    ).map((r, i): RankRow => ({
      rank: i + 1,
      name: r.name as string,
      face: r.face as string,
      rating: Math.round(r.r as number),
      games: r.rated as number,
    }));
    const mine = this.db.prepare(`SELECT r FROM players WHERE id = ? AND ${where}`).get(id, since);
    const me = mine
      ? Number(this.one(`SELECT count(*) AS n FROM players WHERE ${where} AND r > ?`, since, mine.r as number).n) + 1
      : null;
    return { list, me, season: seasonOf(this.now()) };
  }

  // ------------------------------------------------ お問い合わせ・通報・画面のエラー

  /** お問い合わせを受け付ける。だめなら理由 */
  contact(id: number, kind: ContactKind, body: string, reply: string): string | null {
    const text = body.trim();
    if (!text) return '内容を書いてください';
    const sent = Number(this.one('SELECT count(*) AS n FROM inquiries WHERE player = ? AND at > ?', id, this.now() - DAY).n);
    if (sent >= CONTACTS_PER_DAY) return 'お問い合わせは1日に5回までです。明日またお送りください';
    this.run(
      'INSERT INTO inquiries (at, player, kind, body, reply) VALUES (?, ?, ?, ?, ?)',
      this.now(),
      id,
      kind,
      text,
      reply.trim(),
    );
    return null;
  }

  /** 相手を通報する。だめなら理由 */
  report(by: number, target: number, reason: ReportReason): string | null {
    if (by === target) return '自分は通報できません';
    const since = this.now() - DAY;
    const sent = Number(this.one('SELECT count(*) AS n FROM reports WHERE reporter = ? AND at > ?', by, since).n);
    if (sent >= REPORTS_PER_DAY) return '通報は1日に10回までです';
    const same = this.db
      .prepare('SELECT 1 FROM reports WHERE reporter = ? AND target = ? AND reason = ? AND done = 0')
      .get(by, target, reason);
    if (!same) this.run('INSERT INTO reports (at, reporter, target, reason) VALUES (?, ?, ?, ?)', this.now(), by, target, reason);
    return null;
  }

  /** 画面で起きたエラーを残す。古いものから消す */
  clientError(message: string, place: string): void {
    this.run(
      'INSERT INTO client_errors (at, message, place) VALUES (?, ?, ?)',
      this.now(),
      message.slice(0, 1000),
      place.slice(0, 300),
    );
    this.run('DELETE FROM client_errors WHERE id <= (SELECT max(id) FROM client_errors) - ?', ERRORS_KEPT);
  }

  // ------------------------------------------------ アカウントを消す

  /**
   * アカウントと、それにつながるものを消す。終わった対局は相手の記録でもあるので、
   * 自分の名前を「退会したプレイヤー」に置き換えて残す。相手も退会していれば対局ごと消す
   */
  deleteAccount(id: number): void {
    this.transaction(() => {
      for (const r of this.all('SELECT at, color FROM results WHERE player = ?', id)) {
        const at = r.at as number;
        this.run('DELETE FROM beta_replies WHERE at = ? AND color = ?', at, r.color as string);
        const others = Number(this.one('SELECT count(*) AS n FROM results WHERE at = ? AND player != ?', at, id).n);
        if (!others) {
          this.run('DELETE FROM games WHERE at = ?', at);
          continue;
        }
        const game = JSON.parse(this.one('SELECT record FROM games WHERE at = ?', at).record as string) as GameRecord;
        game.players[r.color as Color] = LEFT_PROFILE;
        this.run('UPDATE games SET record = ? WHERE at = ?', JSON.stringify(game), at);
      }
      for (const sql of [
        'DELETE FROM results WHERE player = ?',
        'DELETE FROM avatars WHERE player = ?',
        'DELETE FROM devices WHERE player = ?',
        'DELETE FROM seasons WHERE player = ?',
        'DELETE FROM inquiries WHERE player = ?',
        'DELETE FROM reports WHERE reporter = ?1 OR target = ?1',
        'DELETE FROM pairs WHERE a = ?1 OR b = ?1',
        'DELETE FROM players WHERE id = ?',
      ]) {
        this.run(sql, id);
      }
    });
  }

  // ------------------------------------------------ 運営

  private adminPlayer(row: Record<string, unknown>): AdminPlayer {
    const r = row as unknown as Row;
    const member = r.google !== null;
    return {
      id: r.id,
      name: r.name,
      kind: member ? 'member' : 'guest',
      rating: member ? Math.round(r.r) : null,
      games: r.rated,
      named: r.named === 1,
      banned: r.banned === 1,
      strikes: this.now() - r.strike_at > DAY ? 0 : r.strikes,
      seen: r.seen,
    };
  }

  /** 運営の画面に出すもの。online と playing はサーバーが数える */
  adminData(live: { online: number; playing: number }, q = '', games: GameRecord[] | null = null): AdminData {
    const count = (sql: string, ...args: number[]) => Number(this.one(sql, ...args).n);
    const name = (id: number) =>
      (this.db.prepare('SELECT name FROM players WHERE id = ?').get(id)?.name as string | undefined) ?? '（退会）';
    const today = this.now() - DAY;
    const found = q.trim()
      ? this.all(
          'SELECT * FROM players WHERE name LIKE ? OR name_key = ? ORDER BY seen DESC LIMIT 30',
          `%${q.trim()}%`,
          nameKey(q),
        ).map((r) => this.adminPlayer(r))
      : [];
    return {
      stats: {
        players: count('SELECT count(*) AS n FROM players'),
        members: count('SELECT count(*) AS n FROM players WHERE google IS NOT NULL'),
        games: count('SELECT count(*) AS n FROM games'),
        today: count('SELECT count(*) AS n FROM games WHERE at > ?', today),
        ...live,
      },
      reports: this.all('SELECT * FROM reports WHERE done = 0 ORDER BY id DESC LIMIT 50')
        .filter((r) => this.exists(r.target as number))
        .map((r) => ({
          id: r.id as number,
          at: r.at as number,
          by: name(r.reporter as number),
          target: this.adminPlayer(this.one('SELECT * FROM players WHERE id = ?', r.target as number)),
          reason: r.reason as ReportReason,
        })),
      inquiries: this.all('SELECT * FROM inquiries WHERE done = 0 ORDER BY id DESC LIMIT 50').map((r) => ({
        id: r.id as number,
        at: r.at as number,
        from: name(r.player as number),
        kind: r.kind as ContactKind,
        body: r.body as string,
        reply: r.reply as string,
      })),
      errors: this.all('SELECT at, message, place FROM client_errors ORDER BY id DESC LIMIT 30').map((r) => ({
        at: r.at as number,
        message: r.message as string,
        where: r.place as string,
      })),
      found,
      games,
    };
  }

  /** 運営が名前を戻す。次に開いたとき、名前を決め直してもらう */
  resetName(id: number): void {
    this.run('UPDATE players SET name = ?, name_key = NULL, named = 0 WHERE id = ?', `プレイヤー${randomInt(1_000, 10_000)}`, id);
    this.run('UPDATE reports SET done = 1 WHERE target = ? AND reason = ?', id, 'name');
  }

  setBanned(id: number, on: boolean): void {
    this.run('UPDATE players SET banned = ? WHERE id = ?', on ? 1 : 0, id);
    if (on) this.run('UPDATE reports SET done = 1 WHERE target = ?', id);
  }

  done(kind: 'report' | 'inquiry', id: number): void {
    this.run(`UPDATE ${kind === 'report' ? 'reports' : 'inquiries'} SET done = 1 WHERE id = ?`, id);
  }

  // ------------------------------------------------ サーバーの更新

  /** 途中の対局を預ける */
  keepTables(tables: readonly unknown[]): void {
    for (const t of tables) this.run('INSERT INTO tables VALUES (?)', JSON.stringify(t));
  }
  /** 預けた対局を受け取る */
  takeTables(): unknown[] {
    return this.all('DELETE FROM tables RETURNING data').map((r) => JSON.parse(r.data as string) as unknown);
  }

  close(): void {
    this.db.close();
  }
}
