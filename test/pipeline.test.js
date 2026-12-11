import assert from 'node:assert/strict';
import test from 'node:test';
import {assemble, decode, wordHex} from '../core/isa.js';
import {examples} from '../core/examples.js';
import {MAX_RETIRED, POLICIES, simulate} from '../core/pipeline.js';
import {interpret} from '../core/oracle.js';

function conform(source) {
  const program = assemble(source);
  const expected = interpret(program.map(({word}) => word), MAX_RETIRED);
  const results = new Map();
  for (const forwarding of [true, false]) {
    for (const predictor of Object.keys(POLICIES)) {
      const result = simulate(program, {forwarding, predictor});
      assert.deepEqual(result.architecture, expected, JSON.stringify({source, forwarding, predictor}));
      results.set(`${forwarding}/${predictor}`, result);
    }
  }
  return {expected, results};
}

test('known RV32I words decode real register and immediate fields', () => {
  const samples = [
    ['addi x1, x0, -1', '0xfff00093', {op: 'addi', rd: 1, sources: [0], imm: -1}],
    ['sub x3, x5, x4', '0x404281b3', {op: 'sub', rd: 3, sources: [5, 4]}],
    ['lw x4, -4(sp)', '0xffc12203', {op: 'lw', rd: 4, sources: [2], imm: -4}],
    ['sw x4, -4(sp)', '0xfe412e23', {op: 'sw', sources: [2, 4], imm: -4}],
    ['beq x1, x2, -4', '0xfe208ee3', {op: 'beq', sources: [1, 2], imm: -4}],
    ['jal x5, 8', '0x008002ef', {op: 'jal', rd: 5, sources: [], imm: 8}],
    ['ebreak', '0x00100073', {op: 'ebreak', sources: []}],
  ];
  for (const [text, hex, decoded] of samples) {
    const [item] = assemble(text);
    assert.equal(wordHex(item.word), hex);
    assert.deepEqual(decode(item.word), decoded);
  }
  const distant = [2048, -2048, 4094, -4096];
  for (const imm of distant) assert.equal(decode(assemble(`bne x3, x4, ${imm}`)[0].word).imm, imm);
  for (const imm of [1_048_574, -1_048_576, 4096, -4096]) {
    assert.equal(decode(assemble(`jal x31, ${imm}`)[0].word).imm, imm);
  }
});

test('assembler line errors, labels, aliases, and empty programs are deliberate', () => {
  const sample = assemble('entry: begin: addi a0, zero, +0x10 # comment\n  jal ra, entry');
  assert.equal(decode(sample[1].word).imm, -4);
  assert.equal(sample[0].line, 1);
  assert.throws(() => assemble('label: nop\nlabel: nop'), /Line 2.*duplicate label/);
  assert.throws(() => assemble('nop\naddi x32, x0, 1'), /Line 2/);
  assert.throws(() => assemble('beq x1, x0, absent'), /Unknown label/);
  assert.throws(() => assemble('lw x1, (x2)'), /word operand/);
  assert.throws(() => assemble('addi x1, x0, 2048'), /signed 12 bits/);
  assert.throws(() => assemble('beq x1, x0, 3'), /divisible by 2/);
  assert.throws(() => assemble('nop\n'.repeat(129)), /128 instructions/);
  assert.equal(conform('# comment').expected.status.kind, 'end');
});

test('one instruction crosses five stages and immediate RAW stalls follow the configured bypass', () => {
  const one = conform('addi x1, x0, 5');
  const single = one.results.get('true/twoBit');
  assert.equal(single.stats.cycles, 5);
  assert.deepEqual(single.cycles.map(({stages}) => Object.keys(stages).find((stage) => stages[stage])), ['IF', 'ID', 'EX', 'MEM', 'WB']);
  assert.equal(single.architecture.registers[1], 5);
  const two = conform('addi x1, x0, 7\naddi x2, x1, 5');
  assert.equal(two.results.get('true/twoBit').stats.cycles, 6);
  assert.equal(two.results.get('true/twoBit').stats.forwards, 1);
  assert.equal(two.results.get('false/twoBit').stats.cycles, 8);
  assert.equal(two.results.get('false/twoBit').stats.stalls, 2);
});

test('forward queues prioritize the youngest writer and a load-use dependency inserts one bubble', () => {
  const {expected, results} = conform(examples.dependencies.source);
  assert.deepEqual(expected.registers.slice(0, 5), [0, 12, 24, 24, 20]);
  assert.deepEqual(expected.memory, [[12, 24]]);
  const fast = results.get('true/twoBit');
  assert.equal(fast.stats.stalls, 1);
  assert.ok(fast.cycles.some(({events}) => events.some((event) => event.kind === 'stall' && event.cause === 'load-use')));
  assert.ok(fast.cycles.some(({events}) => events.some((event) => event.kind === 'forward' && event.from === 'WB' && event.register === 3)));
  assert.equal(results.get('false/twoBit').stats.forwards, 0);
});

test('predictor learning is reproducible on a backward loop with a forward jump', () => {
  const {expected, results} = conform(examples.loop.source);
  assert.equal(expected.retired.length, 25);
  assert.equal(expected.registers[4], 42);
  assert.deepEqual(expected.memory, [[0, 21]]);
  const a = results.get('true/twoBit');
  const b = results.get('false/notTaken');
  assert.deepEqual([a.stats.cycles, a.stats.stalls, a.stats.redirects], [35, 1, 2]);
  assert.deepEqual([b.stats.cycles, b.stats.stalls, b.stats.redirects], [58, 18, 5]);
  const history = a.cycles.flatMap(({events}) => events.filter(({kind, pc}) => kind === 'branch' && pc === 16));
  assert.deepEqual(history.map(({before, after}) => [before, after]), [[1, 2], [2, 3], [3, 3], [3, 3], [3, 3], [3, 2]]);
  assert.deepEqual(history.map(({redirected}) => redirected), [true, false, false, false, false, true]);
  assert.equal(results.get('true/backward').stats.redirects, 1);
});

test('wrong-path work is discarded and a genuine fault commits only the older prefix', () => {
  const wrong = conform(examples.flush.source);
  const flush = wrong.results.get('true/notTaken').cycles.flatMap(({events}) => events).find(({kind}) => kind === 'flush');
  assert.deepEqual(flush.discarded.map(({pc}) => pc), [8, 12]);
  assert.deepEqual(wrong.expected.memory, [[0, 9]]);
  assert.equal(wrong.expected.status.kind, 'breakpoint');
  const fault = conform(examples.fault.source);
  assert.deepEqual(fault.expected.status, {kind: 'data_misaligned', pc: 8, address: 2});
  assert.deepEqual(fault.expected.memory, [[0, 23]]);
  assert.equal(fault.expected.retired.length, 2);
  assert.equal(fault.expected.registers[3], 0);
  assert.equal(fault.results.get('true/notTaken').cycles.flatMap(({events}) => events).filter(({kind, reason}) => kind === 'fault' && reason === 'data_misaligned').length, 1);
});

test('alignment, signed arithmetic, jump links, sparse memory and retire bounds match the oracle', () => {
  const multiply = 'addi x1, x0, -1\n' + 'add x1, x1, x1\n'.repeat(31) + 'addi x2, x1, -1\nsw x2, 1020(x0)\n';
  const wrapped = conform(multiply).expected;
  assert.equal(wrapped.registers[1], -2147483648);
  assert.equal(wrapped.registers[2], 2147483647);
  assert.deepEqual(wrapped.memory, [[1020, 2147483647]]);
  const access = conform('lw x1, -4(x0)\nebreak').expected;
  assert.deepEqual(access.status, {kind: 'data_access_fault', pc: 0, address: 4294967292});
  const aligned = conform('addi x1, x0, 1\nbeq x1, x0, 2\nebreak').expected;
  assert.equal(aligned.status.kind, 'breakpoint');
  assert.deepEqual(conform('beq x0, x0, 2').expected.status, {kind: 'instruction_misaligned', pc: 0, address: 2});
  const out = conform('jal x1, -4').expected;
  assert.deepEqual(out.status, {kind: 'instruction_access_fault', pc: 4294967292, address: 4294967292});
  assert.equal(out.registers[1], 4);
  const endless = conform('loop: addi x1, x1, 1\nbeq x0, x0, loop').expected;
  assert.equal(endless.status.kind, 'retirement_limit');
  assert.equal(endless.retired.length, MAX_RETIRED);
});

test('generated branch-heavy programs agree across every valid timing configuration', () => {
  let seed = 0x67abec32;
  const pick = (count) => {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    return (seed >>> 12) % count;
  };
  const alu = ['add', 'sub', 'and', 'or', 'xor'];
  for (let fixture = 0; fixture < 30; fixture++) {
    const program = [`addi x28, x0, ${pick(6) + 2}`, 'addi x29, x0, 64', 'loop:'];
    for (let i = 0; i < 15; i++) {
      const d = pick(10);
      const a = pick(10);
      const b = pick(10);
      const at = pick(5) * 4;
      switch (pick(5)) {
        case 0: program.push(`${alu[pick(5)]} x${d}, x${a}, x${b}`); break;
        case 1: program.push(`addi x${d}, x${a}, ${pick(4096) - 2048}`); break;
        case 2: program.push(`sw x${b}, ${at}(x29)`); break;
        case 3: program.push(`lw x${d}, ${at}(x29)`); break;
        default: program.push(`${pick(2) ? 'beq' : 'bne'} x${a}, x${b}, skip${i}`, `addi x${d}, x${a}, 3`, `skip${i}:`);
      }
    }
    program.push('addi x28, x28, -1', 'bne x28, x0, loop', 'jal x30, done', 'sw x28, 0(x0)', 'done: ebreak');
    conform(program.join('\n'));
  }
});
