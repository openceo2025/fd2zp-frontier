import type { TrialSettings } from '@three-rules/engine';

interface ModuleAPI {
  memory: WebAssembly.Memory;
  _initialize: () => void;
  weights: () => number;
  size: () => number;
  prepare: () => void;
  replyRules?: () => number;
  singleFlip?: () => number;
  quietKing?: () => number;
  checkReply?: () => number;
  openGame: (...args: number[]) => number;
  put: (move: number, to: number) => number;
  view: () => number;
  choose: (sims: number) => number;
  reply: (sims: number) => number;
}

/** 半精度の重みは一度だけ単精度に展開。古い端末にも Float16Array を要求しない。 */
function decode(buffer: ArrayBuffer, target: Float32Array) {
  if (buffer.byteLength !== 2 * target.length) throw Error('Incompatible model');
  const source = new DataView(buffer);
  const lut = new Float32Array(65536);
  for (let i = 0; i < 65536; i++) {
    const e = (i >> 10) & 31;
    const m = i & 1023;
    lut[i] = (i < 32768 ? 1 : -1) * (e === 0 ? m * 2 ** -24 : (m + 1024) * 2 ** (e - 25));
  }
  for (let i = 0; i < target.length; i++) {
    const u = source.getUint16(i * 2, true);
    if ((u & 0x7c00) === 0x7c00) throw Error('Invalid model coefficient');
    target[i] = lut[u]!;
  }
}

export async function mobilePlayer(binary: ArrayBuffer, model: ArrayBuffer) {
  // ログやファイルを開く権限を持たせない。WASIの未使用の標準入出力にはエラーを返す。
  const denied = () => 8;
  const { instance } = await WebAssembly.instantiate(binary, {
    wasi_snapshot_preview1: { fd_write: denied, fd_close: denied, fd_seek: denied },
  });
  const api = instance.exports as unknown as ModuleAPI;
  api._initialize();
  decode(model, new Float32Array(api.memory.buffer, api.weights(), api.size()));
  api.prepare();
  return {
    load(rule: TrialSettings, start: number, moves: [number, number | null][], ended = false) {
      const supportsReply = api.replyRules?.() === 1;
      if (!!rule.checkReply !== (api.checkReply?.()===1) ||
        (rule.checkReply && (rule.evenFrom || rule.counter || rule.singleFrom || rule.quietKing ||
          rule.earlyResponse!==1 || !rule.earlyFlip))) throw Error('Incompatible check reply');
      if (rule.evenFrom && !supportsReply) throw Error('This study requires the piece-count engine');
      if (rule.counter && !supportsReply) {
        // 試案Rのリバーシ初手に双方の権利が尽きた棋譜のみ。囲碁中には王を継がず、
        // 宣言後のチェスにも必要枚数と解禁手数は影響しない。これ以外は試案非対応。
        const i = moves.findIndex(t => t[1] !== null);
        if (rule.counter !== 1 || start !== 1 || i < 0 || moves[i]![1] !== 2 || moves[i+1]?.[1] !== 0) {
          throw Error('Only completed immediate replies in the Reversi study can be replayed');
        }
        rule = { ...rule, chessMinimum: 1, secondFrom: 1 };
      }
      if (rule.evenFrom && rule.counter) throw Error('Incompatible reply options');
      const twin = !!rule.quietKing;
      if (twin && (api.quietKing?.() !== 1 || rule.evenFrom !== 3 || rule.singleFrom !== 3 ||
        rule.counter || rule.earlyFlip || rule.earlyResponse)) throw Error('Incompatible king choice');
      if (rule.singleFrom && !twin && (!supportsReply || api.singleFlip?.()!==1 || rule.evenFrom || rule.counter ||
        !Number.isInteger(rule.singleFrom) || rule.singleFrom<1 || rule.singleFrom>31 || !(rule.singleFrom % 2))) {
        throw Error('Incompatible single-flip study');
      }
      const response = rule.checkReply ? 3 : twin ? -603 : rule.singleFrom ? -400-rule.singleFrom : rule.evenFrom ? -rule.evenFrom : rule.counter && supportsReply
        ? rule.counter+3 : rule.earlyResponse ?? 0;
      const ok = api.openGame(start, rule.chessMinimum, +rule.bothSafe, +rule.natural,
        rule.firstFrom, rule.secondFrom, rule.earlyFlip, rule.reversiPoints, rule.komi, response);
      if (!ok) throw Error('Invalid trial');
      // 通常は次を指せる盤を要求。照合用の終局棋譜に限り、末尾でOVER(2)を要求する。
      if (ended && !moves.length) throw Error('Missing terminal move');
      let i=0;
      for (const [move, to] of moves) {
        const expected = ended && ++i===moves.length ? 2 : 0;
        if ((to === 3 && !twin) || api.put(move, to ?? -1) !== expected) throw Error('Position mismatch');
      }
    },
    reply(sims: number) {
      const value = api.reply(sims);
      if (value < 0) throw Error('Move unavailable');
      const mode = value >> 16;
      return { move: value & 65535, to: mode === 0 ? null : mode - 1 };
    },
    // PyTorch 版との照合用。対局画面には局面評価を渡さない。
    verify(sims: number, last?: number) {
      if (last !== undefined && api.put(last, -2) !== 1) throw Error('No declaration');
      const address = api.view();
      if (!address) throw Error('No evaluation');
      const evaluation = new Float32Array(api.memory.buffer, address, 79*64+6).slice();
      return { evaluation, move: api.choose(sims) };
    },
  };
}
