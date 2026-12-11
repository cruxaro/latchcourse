import {address, assemble, decode, wordHex} from '/core/isa.js';
import {examples} from '/core/examples.js';
import {MAX_RETIRED, POLICIES, simulate, STAGES} from '/core/pipeline.js';
import {interpret} from '/core/oracle.js';

const $ = (id) => document.getElementById(id);
const letters = ['a', 'b'];
const zero = Object.freeze(Array(32).fill(0));
const hazards = new Set(['stall', 'flush', 'fault']);
let result;
let cycle = 0;
let selected;
let sourceVersion = '';

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function options(id, values, selectedValue) {
  for (const [value, label] of Object.entries(values)) {
    const option = el('option', label);
    option.value = value;
    $(id).append(option);
  }
  $(id).value = selectedValue;
}

function announce(text) {
  $('notice').textContent = text;
  $('notice').hidden = !text;
}

function run() {
  $('source-error').hidden = true;
  try {
    const program = assemble($('source').value);
    const oracle = interpret(program.map(({word}) => word), MAX_RETIRED);
    const lanes = Object.fromEntries(letters.map((name) => [name, simulate(program, {
      forwarding: $(`forward-${name}`).value === 'true',
      predictor: $(`predictor-${name}`).value,
    })]));
    const matched = letters.every((name) => JSON.stringify(lanes[name].architecture) === JSON.stringify(oracle));
    const maximum = Math.max(...letters.map((name) => lanes[name].stats.cycles));
    result = {program, oracle, lanes, matched, maximum};
    sourceVersion = $('source').value;
    announce('');
    renderSummary();
    const firstHazard = lanes.a.cycles.find(({events}) => events.some(({kind}) => hazards.has(kind)));
    setCycle(firstHazard?.number ?? Math.min(maximum, 1));
  } catch (error) {
    $('source-error').textContent = error.message;
    $('source-error').hidden = false;
    announce('The comparison shows the last successful run.');
  }
}

function formatDecode(item) {
  if (!item) return 'No decoded instruction';
  const fields = [item.op];
  if (item.rd !== undefined) fields.push(`rd=x${item.rd}`);
  item.sources.forEach((register, index) => fields.push(`rs${index + 1}=x${register}`));
  if (item.imm !== undefined) fields.push(`imm=${item.imm}`);
  return fields.join(' · ');
}

function rowOf(values, changed = []) {
  const row = el('tr');
  for (const [index, value] of values.entries()) row.append(el('td', value, changed.includes(index) ? 'changed' : ''));
  return row;
}

function stopLabel(stop) {
  const names = {
    breakpoint: 'Breakpoint', end: 'End of program', retirement_limit: 'Retirement limit',
    cycle_limit: 'Cycle limit', data_misaligned: 'Misaligned data address', data_access_fault: 'Data access fault',
    instruction_misaligned: 'Misaligned branch target', instruction_access_fault: 'Instruction access fault',
    illegal_instruction: 'Illegal instruction',
  };
  return `${names[stop.kind] ?? stop.kind} at ${address(stop.pc)}${stop.address === undefined ? '' : ` · address ${address(stop.address)}`}`;
}

function renderSummary() {
  const {program, oracle, lanes, matched} = result;
  $('instruction-count').textContent = `${program.length} ${program.length === 1 ? 'word' : 'words'}`;
  $('decoded').replaceChildren(...program.map(({pc, word}) => rowOf([address(pc), wordHex(word), formatDecode(decode(word))])));
  const badge = $('oracle-check');
  badge.textContent = matched ? 'Oracle match' : 'Mismatch';
  badge.className = `check ${matched ? 'good' : 'bad'}`;
  for (const name of letters) {
    const {cycles, stalls, redirects} = lanes[name].stats;
    $(`metrics-${name}`).replaceChildren(...[[cycles, 'Cycles'], [stalls, 'Stalls'], [redirects, 'Redirects']].map(([count, label]) => {
      const metric = el('div', undefined, 'metric');
      metric.append(el('strong', count), el('span', label));
      return metric;
    }));
  }
  const gap = lanes.b.stats.cycles - lanes.a.stats.cycles;
  $('summary-result').textContent = !matched ? 'At least one lane diverges from the architectural interpreter.' :
    gap ? `Pipeline ${gap > 0 ? 'A' : 'B'} uses ${Math.abs(gap)} fewer cycles. Both match the interpreter.` : 'Both pipelines match the interpreter and use the same number of cycles.';
  $('summary-stop').textContent = `${oracle.retired.length} retired · ${stopLabel(oracle.status)}`;
}

function frame(lane) {
  return result.lanes[lane].cycles[cycle - 1];
}

function setCycle(value) {
  cycle = Math.max(0, Math.min(result.maximum, value));
  selected = undefined;
  $('cycle-label').textContent = `Cycle ${cycle} / ${result.maximum}`;
  const slider = $('cycle');
  slider.max = result.maximum;
  slider.value = cycle;
  slider.disabled = result.maximum === 0;
  slider.setAttribute('aria-valuetext', `Cycle ${cycle} of ${result.maximum}`);
  $('first').disabled = cycle === 0;
  $('previous').disabled = cycle === 0;
  $('last').disabled = cycle === result.maximum;
  $('next').disabled = cycle === result.maximum;
  $('next-event').disabled = nextHazard() === null;
  for (const lane of letters) renderLane(lane);
  renderDetail();
  renderState();
}

function nextHazard() {
  for (let target = cycle + 1; target <= result.maximum; target++) {
    if (letters.some((lane) => result.lanes[lane].cycles[target - 1]?.events.some(({kind}) => hazards.has(kind)))) {
      return target;
    }
  }
  return null;
}

function eventText(event) {
  switch (event.kind) {
    case 'branch': {
      const state = event.before === null ? '' : ` · counter ${event.before}→${event.after}`;
      return `${event.taken ? 'Taken' : 'Fall-through'} ${address(event.actual)} · predicted ${address(event.predicted)}${state}`;
    }
    case 'flush': return `Flush ${event.discarded.length} · redirect to ${address(event.to)}`;
    case 'stall': return `${event.cause === 'load-use' ? 'Load-use' : 'RAW'} stall · x${event.register} from ${event.from}`;
    case 'forward': return `Forward x${event.register} from ${event.from}`;
    case 'retire': {
      const effect = event.write ? ` · x${event.write.register} ← ${event.write.value}` :
        event.store ? ` · [${address(event.store.address)}] ← ${event.store.value}` : '';
      return `Retire ${address(event.pc)}${effect}`;
    }
    case 'fault': return `${event.stage} · ${event.reason.replaceAll('_', ' ')}`;
    default: return `Stop · ${event.reason.replaceAll('_', ' ')}`;
  }
}

function renderLane(lane) {
  const current = frame(lane);
  const total = result.lanes[lane].stats.cycles;
  $(`lane-${lane}-status`).textContent = cycle === 0 ? 'Initial state' : current ? 'Cycle ' + cycle : `Complete after ${total}`;
  const cards = STAGES.map((stage) => {
    const item = current?.stages[stage];
    const button = el('button', undefined, `stage${item ? '' : ' empty-stage'}`);
    button.type = 'button';
    button.disabled = !item;
    button.dataset.stage = stage;
    button.dataset.lane = lane;
    button.setAttribute('aria-label', `Pipeline ${lane.toUpperCase()} ${stage} ${item ? item.text : 'empty'}`);
    button.setAttribute('aria-pressed', 'false');
    button.append(el('span', stage), el('span', item?.text ?? '—', 'instruction'), el('span', item ? address(item.pc) : ' ', 'pc'));
    if (item) {
      button.title = `${item.text} · ${address(item.pc)}`;
      button.addEventListener('click', () => {
        selected = {lane, stage, item};
        renderDetail();
      });
    }
    return button;
  });
  $(`stages-${lane}`).replaceChildren(...cards);
  $(`events-${lane}`).replaceChildren(...(current?.events.map((event) => el('li', eventText(event), event.kind)) ?? []));
}

function renderDetail() {
  const panel = $('stage-detail');
  document.querySelectorAll('.stage[aria-pressed="true"]').forEach((button) => button.setAttribute('aria-pressed', 'false'));
  if (!selected) {
    panel.replaceChildren(el('strong', 'Instruction details'), el('p', 'Select an occupied stage to inspect the instruction word, operands, and predicted address.'));
    return;
  }
  const {lane, stage, item} = selected;
  document.querySelector(`[data-lane="${lane}"][data-stage="${stage}"]`).setAttribute('aria-pressed', 'true');
  const labels = [item.word === undefined ? '' : wordHex(item.word), formatDecode(item.decoded)];
  if (item.operandValues?.length) labels.push(`operands ${item.operandValues.join(', ')}`);
  if (item.prediction) labels.push(`predicted ${address(item.predicted)}`);
  if (item.taken !== undefined) labels.push(`actual ${address(item.actual)}`);
  if (item.effectiveAddress !== undefined) labels.push(`data address ${address(item.effectiveAddress)}`);
  if (item.value !== undefined) labels.push(`result ${item.value}`);
  if (item.fault) labels.push(stopLabel(item.fault));
  panel.replaceChildren(el('strong', `Pipeline ${lane.toUpperCase()} · ${stage} · ${address(item.pc)}`), el('p', labels.filter(Boolean).join(' · ')));
}

function renderState() {
  const snapshot = (name) => frame(name) ?? (cycle ? result.lanes[name].architecture : {registers: zero, memory: []});
  const a = snapshot('a');
  const b = snapshot('b');
  const {oracle} = result;
  const previous = (name) => result.lanes[name].cycles[cycle - 2]?.registers ?? zero;
  const beforeA = previous('a');
  const beforeB = previous('b');
  const rows = a.registers.flatMap((value, index) => {
    if (!$('all-registers').checked && index > 0 && !value && !b.registers[index] && !oracle.registers[index]) return [];
    const changed = [];
    if (frame('a') && value !== beforeA[index]) changed.push(1);
    if (frame('b') && b.registers[index] !== beforeB[index]) changed.push(2);
    return [rowOf([`x${index}`, value, b.registers[index], oracle.registers[index]], changed)];
  });
  $('registers').replaceChildren(...rows);
  const words = [a, b, oracle].map(({memory}) => new Map(memory));
  const addresses = [...new Set(words.flatMap((map) => [...map.keys()]))].sort((x, y) => x - y);
  if (addresses.length) {
    $('memory').replaceChildren(...addresses.map((loc) => rowOf([address(loc), ...words.map((map) => map.get(loc) ?? 0)])));
  } else {
    const row = el('tr');
    const cell = el('td', 'All observed words are zero.', 'empty');
    cell.colSpan = 4;
    row.append(cell);
    $('memory').replaceChildren(row);
  }
}

options('preset', Object.fromEntries(Object.entries(examples).map(([key, {title}]) => [key, title])), 'loop');
options('predictor-a', POLICIES, 'twoBit');
options('predictor-b', POLICIES, 'notTaken');
$('source').value = examples.loop.source;
$('preset').addEventListener('change', () => {
  $('source').value = examples[$('preset').value].source;
  run();
});
$('source').addEventListener('input', () => {
  $('preset').value = 'custom';
  announce($('source').value === sourceVersion ? '' : 'Source edited. Run the comparison to refresh results.');
});
$('program').addEventListener('submit', (event) => {
  event.preventDefault();
  run();
});
for (const lane of letters) {
  $(`predictor-${lane}`).addEventListener('change', run);
  $(`forward-${lane}`).addEventListener('change', run);
}
$('first').addEventListener('click', () => setCycle(0));
$('previous').addEventListener('click', () => setCycle(cycle - 1));
$('next').addEventListener('click', () => setCycle(cycle + 1));
$('last').addEventListener('click', () => setCycle(result.maximum));
$('cycle').addEventListener('input', () => setCycle(Number($('cycle').value)));
$('next-event').addEventListener('click', () => {
  const target = nextHazard();
  if (target !== null) setCycle(target);
});
$('all-registers').addEventListener('change', renderState);
run();
