#!/usr/bin/env node
'use strict';

// Zero-dependency regression tests for the inline simulator in index.html.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
assert.ok(scripts.length, 'index.html should contain its application script');

function makeElement(id = '') {
  const classes = new Set();
  return {
    id,
    value: '',
    textContent: '',
    innerHTML: '',
    className: '',
    dataset: {},
    style: {},
    width: 640,
    height: 260,
    classList: {
      add: (...names) => names.forEach(name => classes.add(name)),
      remove: (...names) => names.forEach(name => classes.delete(name)),
      toggle: (name, force) => {
        const next = force === undefined ? !classes.has(name) : !!force;
        if (next) classes.add(name); else classes.delete(name);
        return next;
      },
      contains: name => classes.has(name),
    },
    addEventListener() {},
    removeEventListener() {},
    appendChild() {},
    remove() {},
    focus() {},
    select() {},
    setSelectionRange() {},
    scrollIntoView() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    getContext() { return null; },
  };
}

const elements = new Map();
const document = {
  activeElement: null,
  body: makeElement('body'),
  getElementById(id) {
    if (!elements.has(id)) elements.set(id, makeElement(id));
    return elements.get(id);
  },
  querySelector() { return null; },
  querySelectorAll() { return []; },
  createElement: tag => makeElement(tag),
  createElementNS: (_ns, tag) => makeElement(tag),
  addEventListener() {},
};
const alerts = [];
let mockNow = 1000;
const storage = new Map();
const activeIntervals = new Map();
let nextIntervalId = 1;
const sandbox = vm.createContext({
  document,
  window: { addEventListener() {}, removeEventListener() {} },
  localStorage: {
    getItem(key) { return storage.has(key) ? storage.get(key) : null; },
    setItem(key, value) { storage.set(key, String(value)); },
  },
  performance: { now: () => mockNow },
  setInterval(callback, delay) {
    const id = nextIntervalId++;
    activeIntervals.set(id, { callback, delay });
    return id;
  },
  clearInterval(id) { activeIntervals.delete(id); },
  alert: message => alerts.push(String(message)),
  confirm: () => true,
  console,
});

const testHooks = `
  const originalGenerateTruthTable = generateTruthTable;
  render = function() {};
  fitView = function() {};
  drawAnalyzer = function() {};
  drawChrono = function() {};
  switchTab = function() {};
  generateTruthTable = function() {};
  globalThis.__logiclab = {
    get components(){ return components; },
    get wires(){ return wires; },
    get samples(){ return anSamples; },
    get activeTpId(){ return activeTpId; },
    get pulseCount(){ return tp4PulseCount; },
    get clockOn(){ return clockOn; },
    get clockInterval(){ return clockInterval; },
    get selectedTool(){ return selectedTool; },
    selectTool,
    loadTP,
    toggleClock,
    pulseClockOnce,
    loadSaved,
    get reportCaptures(){ return tp4ReportCaptures; },
    prepareTP4ReportSlot,
    captureTP4ReportSlot,
    buildTP4ReportHtml,
    simulate,
    evaluateComponent,
    toggleInput,
    hasFeedbackLoop,
    isSequentialCircuit,
    originalGenerateTruthTable,
    analyzerSignals,
    analyzerInstantTrace,
    anVerifyTable,
  };
`;
vm.runInContext(scripts[scripts.length - 1][1] + testHooks, sandbox, { filename: 'index.html' });

const app = sandbox.__logiclab;
const find = (type, name) => app.components.find(c => c.type === type && c.name === name);
const input = (name, value) => {
  const c = find('INPUT', name);
  assert.ok(c, `missing input ${name}`);
  c.state = value;
  app.simulate();
};
const led = name => {
  const c = find('LED', name);
  assert.ok(c, `missing LED ${name}`);
  return c.inputs[0] ? 1 : 0;
};
const displayValue = () => {
  const c = app.components.find(component => component.type === 'DISPLAY7');
  assert.ok(c, 'missing hexadecimal display');
  return c.inputs[0] + (c.inputs[1] << 1) + (c.inputs[2] << 2) + (c.inputs[3] << 3);
};

// RS latch: real cross-coupled NOR gates, set → hold → reset.
app.selectTool('AND');
app.loadTP('tp4_rs');
assert.equal(app.selectedTool, null, 'loading a TP must clear any stale component-placement tool');
assert.equal(elements.get('modeLabel').textContent, 'Placement');
assert.equal(app.components.filter(c => c.type === 'NOR').length, 2);
assert.ok(app.hasFeedbackLoop(), 'RS latch should be recognized as feedback');
input('S', 1);
assert.equal(led('Q'), 1, 'S=1,R=0 must set Q');
assert.equal(led('Q̅'), 0);
input('S', 0);
assert.equal(led('Q'), 1, 'S=R=0 must retain the set state');
input('R', 1);
assert.equal(led('Q'), 0, 'S=0,R=1 must reset Q');
assert.equal(led('Q̅'), 1);
input('S', 1);
assert.equal(led('Q'), 0, 'S=R=1 is the forbidden NOR-latch state');
assert.equal(led('Q̅'), 0);
input('S', 0);
app.originalGenerateTruthTable();
assert.match(elements.get('truthContainer').innerHTML, /Circuit séquentiel détecté/);

// D latch: the requested gate-level circuit (two NORs and an inverter) follows D.
app.loadTP('tp4_d');
assert.equal(app.components.filter(c => c.type === 'NOR').length, 2);
assert.equal(app.components.filter(c => c.type === 'NOT').length, 1);
input('D', 0);
assert.equal(led('Q'), 0);
assert.equal(led('Q̅'), 1);
input('D', 1);
assert.equal(led('Q'), 1);
assert.equal(led('Q̅'), 0);

// JK: J=K=1 toggles only on rising clock edges; manual front tool drives a full pulse.
app.loadTP('tp4_jk');
assert.equal(led('Q'), 0);
app.pulseClockOnce();
assert.equal(led('Q'), 1);
assert.equal(led('Q̅'), 0);
app.pulseClockOnce();
assert.equal(led('Q'), 0);
assert.equal(led('Q̅'), 1);
assert.equal(app.samples.length, 4, 'each manual clock pulse records high and low samples');
assert.deepEqual(JSON.parse(JSON.stringify(app.samples.map(sample => sample.t))), [50, 100, 150, 200], 'manual pulses must advance analyzer time by the selected clock period');

// DFF: data changes while CLK is high must not be captured until the next rising edge.
app.loadTP('tp5');
input('d', 1);
assert.equal(led('Q'), 0, 'DFF must not be level-sensitive');
app.pulseClockOnce();
assert.equal(led('Q'), 1);
input('d', 0);
assert.equal(led('Q'), 1, 'D change between edges must not change Q');
app.pulseClockOnce();
assert.equal(led('Q'), 0);

// Asynchronous modulo-8 counter: Q2 is the least-significant bit, as in the supplied report.
app.loadTP('tp4_counter');
assert.equal(app.activeTpId, 'tp4_counter');
assert.equal(app.components.filter(c => c.type === 'JKFF').length, 3);
assert.equal(led('Q0') * 4 + led('Q1') * 2 + led('Q2'), 0);
assert.ok(!app.analyzerSignals().some(signal => signal.name === '1'), 'fixed VCC should not be an analyzer input');
for (let pulse = 1; pulse <= 8; pulse++) {
  app.pulseClockOnce();
  const expected = pulse % 8;
  if (pulse === 1) assert.match(elements.get('anStatus').textContent, /Q2Q1Q0 = 100/);
  const actual = led('Q0') * 4 + led('Q1') * 2 + led('Q2');
  assert.equal(actual, expected, `counter after pulse ${pulse}`);
  assert.equal(displayValue(), expected, `display after pulse ${pulse}`);
}
assert.equal(app.pulseCount, 8);
assert.equal(app.samples.length, 16);
assert.equal(find('CLOCK', 'CLK').state, 0, 'manual pulse returns clock low');
app.anVerifyTable();
assert.match(elements.get('anVerifyMsg').innerHTML, /Lecture séquentielle/);
assert.match(elements.get('anTable').innerHTML, /Q2/);
const stateBeforeRejectedSweep = [led('Q0'), led('Q1'), led('Q2')].join('');
app.analyzerInstantTrace();
assert.match(alerts.at(-1), /Circuit séquentiel détecté/);
assert.equal([led('Q0'), led('Q1'), led('Q2')].join(''), stateBeforeRejectedSweep, 'instant trace must not disturb counter state');

// Clock lifecycle: no-clock start is rejected, and changing examples stops a running interval.
app.loadTP('tp4_counter');
app.toggleClock();
assert.equal(app.clockOn, true);
const periodicTimerId = app.clockInterval;
const periodicTimer = activeIntervals.get(periodicTimerId);
assert.ok(periodicTimer, 'starting the clock should register an interval');
assert.equal(periodicTimer.delay, 50, 'TP4 counter clock should use its selected 10 Hz frequency');
periodicTimer.callback();
assert.equal(displayValue(), 1, 'periodic rising edge should advance the counter');
periodicTimer.callback();
assert.equal(displayValue(), 1, 'periodic falling edge should not advance the counter');
periodicTimer.callback();
assert.equal(displayValue(), 2, 'the next periodic rising edge should advance again');
app.loadTP('tp4_rs');
assert.equal(app.clockOn, false, 'loading another circuit must stop the old clock');
assert.equal(activeIntervals.has(periodicTimerId), false, 'loading another circuit must clear the timer');
const alertsBeforeNoClockStart = alerts.length;
app.toggleClock();
assert.equal(app.clockOn, false);
assert.ok(alerts.length > alertsBeforeNoClockStart);

// Loading a saved circuit must discard analyzer samples from the previous circuit.
app.loadTP('tp4_counter');
app.pulseClockOnce();
assert.equal(app.samples.length, 2);
storage.set('logiclab_fsm_save', JSON.stringify({
  components: JSON.parse(JSON.stringify(app.components)),
  wires: JSON.parse(JSON.stringify(app.wires)),
  nextId: 100,
}));
app.loadTP('tp4_jk');
app.pulseClockOnce();
assert.equal(app.samples.length, 2);
app.loadSaved();
assert.equal(app.samples.length, 0, 'loading a circuit must clear stale analyzer samples');
assert.equal(app.activeTpId, null);

// Existing combinational table generation still works after the sequential-simulator changes.
app.loadTP('tp1');
app.originalGenerateTruthTable();
const truthRows = [...elements.get('truthContainer').innerHTML.matchAll(/<tr>(.*?)<\/tr>/g)].slice(1);
const andOutputs = truthRows.map(row => [...row[1].matchAll(/<td[^>]*>([01])<\/td>/g)].at(-1)?.[1]);
assert.deepEqual(andOutputs, ['0', '0', '0', '1']);
app.analyzerInstantTrace();
assert.equal(app.samples.at(-1).t, 300, 'two-input instant trace should end at three 100 ms steps');
mockNow += 25;
app.toggleInput(find('INPUT', 'a').id);
assert.equal(app.samples.at(-1).t, 325, 'live samples should continue after an instant trace without a time jump');

// The ALU1 palette entry must map to a working, four-input/two-output component.
assert.match(html, /class="tool" data-type="ALU1" onclick="selectTool\('ALU1'\)"/);
assert.deepEqual([...html.matchAll(/class="tool tp4-template" data-tp-id="([^"]+)"/g)].map(match => match[1]), ['tp4_rs', 'tp4_d', 'tp4_jk', 'tp4_counter']);
for (const tpId of ['tp4_rs', 'tp4_d', 'tp4_jk', 'tp4_counter']) {
  assert.match(html, new RegExp(`data-tp-id="${tpId}"[^>]*onclick="loadTP\\('${tpId}'\\)"`));
}
app.loadTP('tp6');
const alu = app.components.find(component => component.type === 'ALU1');
assert.ok(alu, 'TP6 should instantiate the ALU1 tile component');
assert.equal(alu.inputs.length, 4);
assert.equal(alu.outputs.length, 2);
input('a', 1); input('b', 1);
input('op0', 0); input('op1', 0);
assert.equal(led('F'), 1, 'UAL 00 should compute AND');
assert.equal(led('Cout'), 0);
input('op0', 1); input('op1', 0);
assert.equal(led('F'), 1, 'UAL 01 should compute OR');
input('op0', 0); input('op1', 1);
assert.equal(led('F'), 0, 'UAL 10 should compute XOR');
assert.equal(led('Cout'), 1, 'UAL 10 should report carry for 1+1');
input('op0', 1); input('op1', 1);
assert.equal(led('F'), 0, 'UAL 11 should compute XOR');
assert.equal(led('Cout'), 0);

// Static reference covers the requested 0–8 sequence, including the omitted wraparound row.
assert.match(html, /Partie 4 — Compteur asynchrone modulo 8 \(impulsions 0 à 8\)/);
assert.match(html, /<th>Impulsion<\/th><th>Q2<\/th><th>Q1<\/th><th>Q0<\/th><th>Valeur déc\.<\/th>/);
assert.match(html, /<tr><td>1<\/td><td class="val-1">1<\/td><td>0<\/td><td>0<\/td><td>1<\/td><\/tr>/);
assert.match(html, /8<\/td><td>0<\/td><td>0<\/td><td>0<\/td><td>0 — retour modulo 8/);

// The report builder prepares all ten requested captures and assembles one printable document.
assert.match(html, /id="tp4ReportModal"/);
assert.match(html, /Compte rendu TP4 — un seul fichier/);
document.getElementById('tp4ReportLastName').value = 'Test';
document.getElementById('tp4ReportFirstName').value = 'Noor';
document.getElementById('tp4ReportGroup').value = 'TD1TP1';
const reportCircuitIds = {};
for (let id = 1; id <= 10; id++) {
  assert.equal(app.prepareTP4ReportSlot(id), true, `prepare report capture ${id}`);
  if ([2, 5, 7, 9].includes(id)) reportCircuitIds[id] = app.components[0].id;
  if (id === 3 || id === 4) assert.equal(app.components[0].id, reportCircuitIds[2], 'RS states should continue in one simulation');
  if (id === 6) assert.equal(app.components[0].id, reportCircuitIds[5], 'D captures should use the same loaded circuit');
  if (id === 8) assert.equal(app.components[0].id, reportCircuitIds[7], 'JK waveform should use the circuit from capture 7');
  if (id === 10) assert.equal(app.components[0].id, reportCircuitIds[9], 'counter run should continue from the circuit in capture 9');
  assert.equal(app.captureTP4ReportSlot(id), true, `capture report slot ${id}`);
}
assert.equal(Object.keys(app.reportCaptures).length, 10);
const reportHtml = app.buildTP4ReportHtml();
assert.match(reportHtml, /Nom :<\/b> Test/);
assert.match(reportHtml, /Capture 10 — Compteur en fonctionnement/);
assert.match(reportHtml, /Chronogrammes de l’analyseur logique/);
assert.doesNotMatch(reportHtml, /Capture non ajoutée/);

console.log('PASS: TP4 sequential behavior, clocks/analyzer, modulo-8 sequence, ALU1, and complete one-file report workflow.');
