// Independent sequential interpreter for the lab's binary profile. It shares
// neither the model's decoder nor its ALU, event processing, or registers.
const field = (word, shift, bits) => Math.floor(word / 2 ** shift) % 2 ** bits;
function sign(unsigned, bits) {
  return unsigned < 2 ** (bits - 1) ? unsigned : unsigned - 2 ** bits;
}
const s32 = (n) => BigInt.asIntN(32, n);
const u32 = (n) => Number(BigInt.asUintN(32, n));

export function interpret(words, limit = 256) {
  const registers = Array(32).fill(0n);
  const data = Array(256).fill(0n);
  const retired = [];
  let pc = 0;
  let status;

  while (!status) {
    if (pc === words.length * 4) {
      status = {kind: 'end', pc};
      break;
    }
    const word = pc % 4 === 0 ? words[pc / 4] : undefined;
    if (word === undefined) {
      status = {kind: 'instruction_access_fault', pc, address: pc};
      break;
    }
    if (word === 1048691) {
      status = {kind: 'breakpoint', pc};
      break;
    }
    const opcode = word % 128;
    const target = field(word, 7, 5);
    const f3 = field(word, 12, 3);
    const f7 = field(word, 25, 7);
    const left = registers[field(word, 15, 5)];
    const right = registers[field(word, 20, 5)];
    let following = u32(BigInt(pc) + 4n);
    let value;
    let store = null;
    if (opcode === 51) {
      if (f3 === 0 && f7 === 0) value = left + right;
      else if (f3 === 0 && f7 === 32) value = left - right;
      else if (f3 === 7 && f7 === 0) value = left & right;
      else if (f3 === 6 && f7 === 0) value = left | right;
      else if (f3 === 4 && f7 === 0) value = left ^ right;
      else status = {kind: 'illegal_instruction', pc};
    } else if (opcode === 19 && f3 === 0) {
      value = left + BigInt(sign(Math.floor(word / 2 ** 20), 12));
    } else if ((opcode === 3 || opcode === 35) && f3 === 2) {
      const imm = opcode === 3 ? Math.floor(word / 2 ** 20) : f7 * 32 + target;
      const location = u32(left + BigInt(sign(imm, 12)));
      if (location % 4) status = {kind: 'data_misaligned', pc, address: location};
      else if (location >= data.length * 4) status = {kind: 'data_access_fault', pc, address: location};
      else if (opcode === 3) value = data[location / 4];
      else store = {address: location, value: Number(right)};
    } else if (opcode === 99 && (f3 === 0 || f3 === 1)) {
      const passes = f3 === 0 ? left === right : left !== right;
      if (passes) {
        const branchOffset = field(word, 31, 1) * 4096 + field(word, 7, 1) * 2048
          + field(word, 25, 6) * 32 + field(word, 8, 4) * 2;
        following = u32(BigInt(pc) + BigInt(sign(branchOffset, 13)));
        if (following % 4) status = {kind: 'instruction_misaligned', pc, address: following};
      }
    } else if (opcode === 111) {
      const jumpOffset = field(word, 31, 1) * 1048576 + field(word, 12, 8) * 4096
        + field(word, 20, 1) * 2048 + field(word, 21, 10) * 2;
      following = u32(BigInt(pc) + BigInt(sign(jumpOffset, 21)));
      if (following % 4) status = {kind: 'instruction_misaligned', pc, address: following};
      value = BigInt(pc) + 4n;
    } else {
      status = {kind: 'illegal_instruction', pc};
    }
    if (status) break;
    const write = value !== undefined && target > 0 ? {register: target, value: Number(s32(value))} : null;
    if (write) registers[write.register] = BigInt(write.value);
    if (store) data[store.address / 4] = BigInt(store.value);
    retired.push({pc, word, write, store});
    pc = following;
    if (retired.length === limit) status = {kind: 'retirement_limit', pc};
  }

  return {
    registers: registers.map(Number),
    memory: data.flatMap((word, index) => word === 0n ? [] : [[index * 4, Number(word)]]),
    retired,
    status,
  };
}
