const definitions = {
  add: [0x33, 0, 0], sub: [0x33, 0, 0x20], and: [0x33, 7, 0], or: [0x33, 6, 0], xor: [0x33, 4, 0],
  addi: [0x13, 0], lw: [0x03, 2], sw: [0x23, 2], beq: [0x63, 0], bne: [0x63, 1], jal: [0x6f],
  ebreak: [0x73],
};
const symbol = /^[a-zA-Z_][a-zA-Z_0-9]*$/;
const aliases = ['zero', 'ra', 'sp', 'gp', 'tp', 't0', 't1', 't2', 's0', 's1', 'a0', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10', 's11', 't3', 't4', 't5', 't6'];
const registerNames = new Map(aliases.map((name, index) => [name, index]));
registerNames.set('fp', 8);

export const wordHex = (word) => '0x' + (word >>> 0).toString(16).padStart(8, '0');
export const address = (pc) => '0x' + (pc >>> 0).toString(16).padStart(4, '0');
const extend = (value, bits) => (value << (32 - bits)) >> (32 - bits);
const read = (word, start, width) => (word >>> start) & ((1 << width) - 1);

function fail(message) {
  throw new Error(message);
}

function register(text) {
  if (registerNames.has(text)) return registerNames.get(text);
  if (!/^x(?:[0-9]|[12][0-9]|3[01])$/.test(text ?? '')) fail('Use a register x0 through x31, or a standard ABI alias.');
  return Number(text.slice(1));
}

function numeric(text) {
  if (!/^[+-]?(?:0[xX][\da-fA-F]+|\d+)$/.test(text ?? '')) fail('Expected a decimal or hexadecimal integer.');
  const sign = text.startsWith('-') ? -1 : 1;
  const value = sign * Number(text.replace(/^[+-]/, ''));
  if (!Number.isSafeInteger(value)) fail('Integer is outside the supported range.');
  return value;
}

function field(value, bits, alignment = 1) {
  if (value < -(2 ** (bits - 1)) || value >= 2 ** (bits - 1)) fail(`Immediate must fit in signed ${bits} bits.`);
  if (value % alignment) fail(`Immediate must be divisible by ${alignment}.`);
  return value & ((1 << bits) - 1);
}

function offset(text, labels, pc) {
  if (labels.has(text)) return labels.get(text) - pc;
  if (symbol.test(text ?? '')) fail(`Unknown label "${text}".`);
  return numeric(text);
}

function memory(text) {
  const parts = /^\s*([+-]?(?:0[xX][\da-fA-F]+|\d+))\s*\(\s*([\w]+)\s*\)\s*$/.exec(text);
  if (!parts) fail('Use a word operand such as 8(x2).');
  return [field(numeric(parts[1]), 12), register(parts[2])];
}

function encode(text, labels, pc) {
  const [, name, rest] = /^(\S+)(?:\s+(.*))?$/.exec(text);
  const op = name.toLowerCase();
  if (op === 'nop' && rest === undefined) return 0x13;
  if (op === 'halt' && rest === undefined) return 0x00100073;
  if (!Object.hasOwn(definitions, op)) fail(`Unsupported instruction "${name}".`);
  const operands = rest === undefined ? [] : rest.split(',').map((part) => part.trim());
  const [opcode, funct = 0, modifier = 0] = definitions[op];
  const expected = ['lw', 'sw', 'jal'].includes(op) ? 2 : op === 'ebreak' ? 0 : 3;
  if (operands.length !== expected || operands.includes('')) fail(`Expected ${expected} operands for ${op}.`);
  if (op === 'ebreak') return 0x00100073;
  const prefix = opcode | (funct << 12);
  if (opcode === 0x33) {
    return prefix | (register(operands[0]) << 7) | (register(operands[1]) << 15) | (register(operands[2]) << 20) | (modifier << 25);
  }
  if (op === 'addi') {
    return prefix | (register(operands[0]) << 7) | (register(operands[1]) << 15) | (field(numeric(operands[2]), 12) << 20);
  }
  if (op === 'lw' || op === 'sw') {
    const [imm, base] = memory(operands[1]);
    const reg = register(operands[0]);
    return op === 'lw' ? prefix | (reg << 7) | (base << 15) | (imm << 20) :
      prefix | ((imm & 31) << 7) | (base << 15) | (reg << 20) | ((imm >>> 5) << 25);
  }
  if (op === 'jal') {
    const imm = field(offset(operands[1], labels, pc), 21, 2);
    return prefix | (register(operands[0]) << 7) | ((imm & 0x000ff000)) |
      ((imm & 0x00000800) << 9) | ((imm & 0x000007fe) << 20) | ((imm & 0x00100000) << 11);
  }
  const imm = field(offset(operands[2], labels, pc), 13, 2);
  return prefix | ((imm & 0x800) >>> 4) | ((imm & 0x1e) << 7) | (register(operands[0]) << 15) |
    (register(operands[1]) << 20) | ((imm & 0x7e0) << 20) | ((imm & 0x1000) << 19);
}

export function assemble(source) {
  if (typeof source !== 'string' || source.length > 16_384) fail('Source must contain at most 16,384 characters.');
  const labels = new Map();
  const lines = [];
  for (const [index, raw] of source.split(/\r?\n/).entries()) {
    let text = raw.split('#')[0].trim();
    while (true) {
      const label = /^([a-zA-Z_][a-zA-Z_0-9]*)\s*:\s*/.exec(text);
      if (!label) break;
      if (labels.has(label[1])) fail(`Line ${index + 1} has duplicate label "${label[1]}".`);
      labels.set(label[1], 4 * lines.length);
      text = text.slice(label[0].length);
    }
    if (text) lines.push({text, line: index + 1, pc: 4 * lines.length});
    if (lines.length > 128) fail('Program exceeds 128 instructions.');
  }
  return lines.map((item) => {
    try {
      return {...item, word: encode(item.text, labels, item.pc) >>> 0};
    } catch (error) {
      fail(`Line ${item.line}: ${error.message}`);
    }
  });
}

export function decode(word) {
  if ((word >>> 0) === 0x00100073) return {op: 'ebreak', sources: []};
  const opcode = read(word, 0, 7);
  const f3 = read(word, 12, 3);
  const f7 = read(word, 25, 7);
  const rd = read(word, 7, 5);
  const a = read(word, 15, 5);
  const b = read(word, 20, 5);
  if (opcode === 0x33) {
    const op = Object.keys(definitions).find((name) => definitions[name][0] === opcode && definitions[name][1] === f3 && definitions[name][2] === f7);
    if (op) return {op, rd, sources: [a, b]};
  }
  if ((opcode === 0x13 && f3 === 0) || (opcode === 0x03 && f3 === 2)) {
    return {op: opcode === 0x13 ? 'addi' : 'lw', rd, sources: [a], imm: extend(word >>> 20, 12)};
  }
  if (opcode === 0x23 && f3 === 2) {
    return {op: 'sw', sources: [a, b], imm: extend((f7 << 5) | rd, 12)};
  }
  if (opcode === 0x63 && f3 <= 1) {
    const imm = (read(word, 31, 1) << 12) | (read(word, 7, 1) << 11) |
      (read(word, 25, 6) << 5) | (read(word, 8, 4) << 1);
    return {op: f3 ? 'bne' : 'beq', sources: [a, b], imm: extend(imm, 13)};
  }
  if (opcode === 0x6f) {
    const imm = (read(word, 31, 1) << 20) | (read(word, 12, 8) << 12) |
      (read(word, 20, 1) << 11) | (read(word, 21, 10) << 1);
    return {op: 'jal', rd, sources: [], imm: extend(imm, 21)};
  }
  return {op: 'illegal', sources: []};
}
