import {decode} from './isa.js';

export const STAGES = ['IF', 'ID', 'EX', 'MEM', 'WB'];
export const MAX_RETIRED = 256;
const MAX_CYCLES = 2_500;
const DATA_BYTES = 1024;
export const POLICIES = {
  notTaken: 'Always not taken',
  backward: 'Backward taken',
  twoBit: 'Per-branch 2-bit',
};
const conditional = (op) => op === 'beq' || op === 'bne';
const writes = (item) => item?.decoded?.rd > 0 && !item.fault;
const nextAddress = (pc, delta = 4) => (pc + delta) >>> 0;
const copyMemory = (memory) => [...memory].sort(([a], [b]) => a - b);

function execution(entry, operands) {
  if (entry.fault) return {...entry};
  const [a, b] = operands;
  const {op, imm} = entry.decoded;
  let value;
  let effectiveAddress;
  let actual = nextAddress(entry.pc);
  let taken;
  let fault;
  switch (op) {
    case 'add': value = (a + b) | 0; break;
    case 'sub': value = (a - b) | 0; break;
    case 'and': value = a & b; break;
    case 'or': value = a | b; break;
    case 'xor': value = a ^ b; break;
    case 'addi': value = (a + imm) | 0; break;
    case 'lw':
    case 'sw': effectiveAddress = nextAddress(a, imm); break;
    case 'beq':
    case 'bne':
      taken = op === 'beq' ? a === b : a !== b;
      if (taken) actual = nextAddress(entry.pc, imm);
      break;
    case 'jal':
      actual = nextAddress(entry.pc, imm);
      value = nextAddress(entry.pc) | 0;
      taken = true;
      break;
    case 'ebreak': fault = {kind: 'breakpoint', pc: entry.pc}; break;
    default: fault = {kind: 'illegal_instruction', pc: entry.pc};
  }
  if (taken && actual % 4 !== 0) fault = {kind: 'instruction_misaligned', pc: entry.pc, address: actual};
  return {...entry, value, effectiveAddress, taken, actual, storeValue: b, fault};
}

function memoryStage(entry, memory) {
  const operation = entry?.decoded?.op;
  if (!entry || entry.fault || (operation !== 'lw' && operation !== 'sw')) return entry;
  const {pc, effectiveAddress: location} = entry;
  if (location % 4 !== 0) return {...entry, fault: {kind: 'data_misaligned', pc, address: location}};
  if (location >= DATA_BYTES) return {...entry, fault: {kind: 'data_access_fault', pc, address: location}};
  return operation === 'lw' ? {...entry, value: memory.get(location) ?? 0} :
    {...entry, store: {address: location, value: entry.storeValue}};
}

function describe(entry) {
  if (!entry) return null;
  return {
    pc: entry.pc, word: entry.word, text: entry.text, line: entry.line, serial: entry.serial,
    decoded: entry.decoded, predicted: entry.predicted, prediction: entry.prediction,
    actual: entry.actual, taken: entry.taken, operandValues: entry.operands, value: entry.value,
    effectiveAddress: entry.effectiveAddress, fault: entry.fault,
  };
}

function dependency(entry, stages, forwarding) {
  if (!entry?.decoded) return null;
  for (const stage of forwarding ? ['EX'] : ['EX', 'MEM']) {
    const producer = stages[stage];
    if (writes(producer) && entry.decoded.sources.includes(producer.decoded.rd)
      && (!forwarding || producer.decoded.op === 'lw')) {
      return {kind: 'stall', cause: forwarding ? 'load-use' : 'raw', register: producer.decoded.rd, from: stage, pc: entry.pc};
    }
  }
  return null;
}

export function simulate(program, {forwarding = true, predictor = 'twoBit'} = {}) {
  if (!Object.hasOwn(POLICIES, predictor)) throw new Error('Unknown branch predictor.');
  const registers = new Int32Array(32);
  const memory = new Map();
  const table = new Map();
  const retired = [];
  const cycles = [];
  const stats = {cycles: 0, retired: 0, stalls: 0, forwards: 0, branches: 0, redirects: 0, flushed: 0};
  const limitPc = program.length * 4;
  let serial = 0;
  let fetchPC = 0;
  let status;

  function fetch() {
    if (fetchPC === null || fetchPC === limitPc) return null;
    const pc = fetchPC;
    const line = pc % 4 === 0 ? program[pc / 4] : undefined;
    if (!line) {
      fetchPC = null;
      return {pc, serial: ++serial, text: 'Fetch fault', fault: {kind: 'instruction_access_fault', pc, address: pc}};
    }
    const decoded = decode(line.word);
    const counter = table.get(pc) ?? 1;
    const taken = decoded.op === 'jal' || conditional(decoded.op)
      && (predictor === 'backward' && decoded.imm < 0 || predictor === 'twoBit' && counter >= 2);
    const predicted = nextAddress(pc, taken ? decoded.imm : 4);
    const prediction = conditional(decoded.op) ? {taken, state: predictor === 'twoBit' ? counter : null} :
      decoded.op === 'jal' ? {taken, state: null} : null;
    fetchPC = predicted;
    return {...line, decoded, predicted, prediction, serial: ++serial};
  }

  let stages = {IF: fetch(), ID: null, EX: null, MEM: null, WB: null};
  while (!status && STAGES.some((stage) => stages[stage])) {
    const number = cycles.length + 1;
    const events = [];
    const occupancy = Object.fromEntries(STAGES.map((stage) => [stage, describe(stages[stage])]));
    const wb = stages.WB;
    let committed = null;
    if (wb?.fault) {
      status = wb.fault;
      events.push({...status, kind: 'stop', reason: status.kind});
    } else if (wb) {
      const write = writes(wb) ? {register: wb.decoded.rd, value: wb.value} : null;
      if (write) registers[write.register] = write.value;
      if (wb.store) {
        if (wb.store.value === 0) memory.delete(wb.store.address);
        else memory.set(wb.store.address, wb.store.value);
      }
      committed = {pc: wb.pc, word: wb.word, write, store: wb.store ?? null};
      retired.push(committed);
      events.push({kind: 'retire', pc: wb.pc, write, store: wb.store ?? null});
      if (retired.length === MAX_RETIRED) {
        status = {kind: 'retirement_limit', pc: wb.actual};
        events.push({kind: 'stop', reason: status.kind, pc: status.pc});
      }
    }

    if (!status) {
      const mem = memoryStage(stages.MEM, memory);
      const entry = stages.EX;
      let ex = null;
      if (mem?.fault) {
        if (!stages.MEM.fault) events.push({kind: 'fault', reason: mem.fault.kind, pc: mem.pc, stage: 'MEM'});
        fetchPC = null;
        stages = {IF: null, ID: null, EX: null, MEM: null, WB: mem};
      } else {
        if (entry) {
          const operands = entry.decoded?.sources.map((register, index) => {
            if (!forwarding || register === 0) return entry.operands[index];
            const candidates = [['MEM', stages.MEM], ['WB', wb]];
            for (const [from, producer] of candidates) {
              if (writes(producer) && producer.decoded.rd === register
                && (from !== 'MEM' || producer.decoded.op !== 'lw')) {
                events.push({kind: 'forward', from, register, pc: entry.pc, operand: index + 1, value: producer.value});
                stats.forwards++;
                return producer.value;
              }
            }
            return entry.operands[index];
          }) ?? [];
          occupancy.EX.operandValues = operands;
          ex = execution(entry, operands);
        }

        if (ex?.fault) {
          fetchPC = null;
          stages = {IF: null, ID: null, EX: null, MEM: ex, WB: mem};
          events.push({kind: 'fault', reason: ex.fault.kind, pc: ex.pc, stage: 'EX'});
        } else if (ex?.taken !== undefined) {
          const old = table.get(ex.pc) ?? 1;
          const adapt = conditional(ex.decoded.op) && predictor === 'twoBit';
          const state = adapt ? Math.max(0, Math.min(3, old + (ex.taken ? 1 : -1))) : null;
          if (adapt) table.set(ex.pc, state);
          stats.branches++;
          const redirected = ex.actual !== ex.predicted;
          events.push({
            kind: 'branch', pc: ex.pc, taken: ex.taken, predicted: ex.predicted, actual: ex.actual,
            predictedTaken: ex.prediction.taken, redirected, before: adapt ? old : null, after: state,
          });
          if (redirected) {
            const discarded = [stages.ID, stages.IF].filter(Boolean).map(({pc, text}) => ({pc, text}));
            stats.redirects++;
            stats.flushed += discarded.length;
            events.push({kind: 'flush', discarded, to: ex.actual, pc: ex.pc});
            fetchPC = ex.actual;
            stages = {IF: fetch(), ID: null, EX: null, MEM: ex, WB: mem};
          } else {
            advance(ex, mem, events);
          }
        } else {
          advance(ex, mem, events);
        }
      }
    }

    cycles.push({number, stages: occupancy, events, committed, registers: Array.from(registers), memory: copyMemory(memory)});
    if (!status && number >= MAX_CYCLES) status = {kind: 'cycle_limit', pc: fetchPC};
  }
  status ??= {kind: 'end', pc: fetchPC};
  stats.cycles = cycles.length;
  stats.retired = retired.length;
  return {config: {forwarding, predictor}, cycles, stats, architecture: {registers: Array.from(registers), memory: copyMemory(memory), retired, status}};

  function advance(ex, mem, events) {
    const stall = dependency(stages.ID, stages, forwarding);
    if (stall) {
      stats.stalls++;
      events.push(stall);
      stages = {...stages, EX: null, MEM: ex, WB: mem};
    } else {
      const ready = stages.ID && {...stages.ID, operands: stages.ID.decoded?.sources.map((register) => registers[register]) ?? []};
      stages = {IF: fetch(), ID: stages.IF, EX: ready, MEM: ex, WB: mem};
    }
  }
}
