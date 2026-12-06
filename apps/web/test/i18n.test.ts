// 英語の画面に、訳のない日本語が出ないことを確かめる。
// 画面の文と、サーバーやルールエンジンから画面に届く文の、日本語の文字列をすべて集め、訳があるかを見る。

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { EN } from '../src/i18n-en';
import { nameOf, t, useLangForTest } from '../src/i18n';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
/** 画面に出す文を持つ所 */
const SOURCES = [
  'apps/web/src/',
  'packages/protocol/src/index.ts',
  'packages/protocol/src/name.ts',
  'packages/engine/src/game.ts',
  'apps/server/src/server.ts',
  'apps/server/src/store.ts',
];
/** 訳さないもの: 運営だけが見る画面、言葉の名前、題字、訳そのもの */
const SKIP_FILES = ['AdminScreen.tsx', 'i18n-en.ts', 'i18n.ts', 'Logo.tsx'];

const JP = /[ぁ-んァ-ヶ一-龥]/;

function files(path: string): string[] {
  const full = join(ROOT, path);
  if (!path.endsWith('/')) return [full];
  return readdirSync(full, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.tsx?$/.test(f) && !SKIP_FILES.some((s) => f.endsWith(s)))
    .map((f) => join(full, f));
}

/** コメントと、名前に使えない言葉の一覧を除いた、日本語を含む文字列 */
function literals(source: string) {
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"\w])\/\/.*$/gm, '$1')
    .replace(/const BANNED(_WHOLE)? = \[[\s\S]*?\];/g, '');
  const quoted = [...code.matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"/g)]
    .map((m) => m[1] ?? m[2]!)
    .filter((s) => JP.test(s));
  // テンプレートリテラルの中の t('…') は除いて見る
  const templates = [...code.matchAll(/`([^`]*)`/g)].map((m) => m[1]!).filter((s) => JP.test(s.replace(/'[^']*'/g, '')));
  // タグのあいだに、そのまま書いた日本語
  const bare = [...code.matchAll(/>\s*([^<>{}'"`\n]*[ぁ-んァ-ヶ一-龥][^<>{}'"`\n]*)\s*</g)].map((m) => m[1]!.trim());
  return { quoted, templates, bare };
}

test('画面に出る日本語には、すべて英語の訳がある', () => {
  const missing = new Set<string>();
  const templates: string[] = [];
  const bare: string[] = [];
  for (const path of SOURCES) {
    for (const file of files(path)) {
      const found = literals(readFileSync(file, 'utf8'));
      for (const s of found.quoted) if (!(s in EN)) missing.add(s);
      // 画面の文で、日本語の入ったテンプレートリテラルは訳せないので、t('…{n}…', { n }) で書く
      if (path.startsWith('apps/web')) templates.push(...found.templates.map((s) => `${file}: ${s}`));
      bare.push(...found.bare.map((s) => `${file}: ${s}`));
    }
  }
  expect([...missing]).toEqual([]);
  expect(templates).toEqual([]);
  expect(bare).toEqual([]);
});

test('訳の穴（{n} など）は、元の文と同じものがある', () => {
  const holes = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  for (const [ja, en] of Object.entries(EN)) expect([ja, holes(en)]).toEqual([ja, holes(ja)]);
});

test('英語の画面では訳を出し、穴を埋める', () => {
  useLangForTest('en');
  expect(t('投了')).toBe('Resign');
  expect(t('投了|理由')).toBe('Resignation');
  expect(t('{n}人が待っています', { n: 3 })).toBe('3 waiting');
  expect(t('訳のない文')).toBe('訳のない文');
  expect(nameOf('ゲスト1234')).toBe('Guest1234');
  expect(nameOf('プレイヤー1')).toBe('Player1');
  expect(nameOf('退会したプレイヤー')).toBe('Deleted player');
  expect(nameOf('たろう')).toBe('たろう');
  useLangForTest('ja');
  expect(t('{n}人が待っています', { n: 3 })).toBe('3人が待っています');
  expect(t('投了|理由')).toBe('投了');
  expect(nameOf('ゲスト1234')).toBe('ゲスト1234');
});
