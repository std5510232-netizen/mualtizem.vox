const canvas = document.getElementById('schematicCanvas');
const ctx = canvas.getContext('2d');
const scopeCanvas = document.getElementById('scopeCanvas');
const sCtx = scopeCanvas.getContext('2d');

const gridSize = 20;
let scale = 1;
let offsetX = 0, offsetY = 0;

let currentTool = 'select';
let isRunning = false;
let simTime = 0;
const dt = 0.0002;

let components = [];
let wires = [];
let wireStart = null;
let pointerWorld = { x: 0, y: 0 };
let selectedComp = null;
let isDragging = false;
let panStart = { x: 0, y: 0 };

let nodeVoltages = {};
let compCurrents = {};
let scopeHistory = [];
let scopeVoltsPerDiv = 5;
let probePoint = null;

let counters = { vdc: 1, vac: 1, res: 1, cap: 1, ind: 1, diode: 1, led: 1, gnd: 1, probe: 1 };

function resize() {
    const wrap = document.getElementById('canvas-wrap');
    canvas.width = wrap.clientWidth;
    canvas.height = wrap.clientHeight;
    draw();
}
window.addEventListener('resize', resize);
resize();

function snap(v) { return Math.round(v / gridSize) * gridSize; }

function screenToWorld(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const sx = (clientX - rect.left - offsetX) / scale;
    const sy = (clientY - rect.top - offsetY) / scale;
    return { x: snap(sx), y: snap(sy) };
}

function changeZoom(delta) {
    scale = Math.min(2.5, Math.max(0.4, scale + delta));
    draw();
}

function resetView() {
    scale = 1; offsetX = 0; offsetY = 0;
    draw();
}

function setTool(tool, btn) {
    currentTool = tool;
    wireStart = null;
    if (tool !== 'select') { selectedComp = null; updateInspector(); }
    document.querySelectorAll('.dock-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    draw();
}

function getPins(c) {
    const rad = (c.angle * Math.PI) / 180;
    const cos = Math.round(Math.cos(rad));
    const sin = Math.round(Math.sin(rad));
    if (c.type === 'gnd') return [{ x: c.x + 20 * sin, y: c.y - 20 * cos }];
    if (c.type === 'probe') return [{ x: c.x - 20 * cos, y: c.y - 20 * sin }];
    return [
        { x: c.x - 40 * cos, y: c.y - 40 * sin },
        { x: c.x + 40 * cos, y: c.y + 40 * sin }
    ];
}

canvas.addEventListener('pointerdown', (e) => {
    const pt = screenToWorld(e.clientX, e.clientY);
    pointerWorld = pt;

    if (currentTool === 'pan') {
        isDragging = true;
        panStart = { x: e.clientX - offsetX, y: e.clientY - offsetY };
        return;
    }

    const placeable = ['vdc', 'vac', 'res', 'cap', 'ind', 'diode', 'led', 'gnd', 'probe'];
    if (placeable.includes(currentTool)) {
        const defaults = { vdc: 12, vac: 10, res: 1000, cap: 100e-6, ind: 10e-3, diode: 0.7, led: 2.0, gnd: 0, probe: 0 };
        const comp = {
            id: Date.now() + Math.random(),
            name: `${currentTool.toUpperCase()}${counters[currentTool]++}`,
            type: currentTool,
            x: pt.x, y: pt.y, angle: 0,
            value: defaults[currentTool],
            freq: 50,
            prevV: 0, prevI: 0
        };
        components.push(comp);
        if (currentTool === 'probe') {
            probePoint = getPins(comp)[0];
            document.getElementById('scope-window').style.display = 'flex';
        }
        selectedComp = comp;
        updateInspector();
        draw();
    } else if (currentTool === 'wire') {
        if (!wireStart) {
            wireStart = { x: pt.x, y: pt.y };
        } else {
            if (wireStart.x !== pt.x || wireStart.y !== pt.y) {
                if (wireStart.x !== pt.x && wireStart.y !== pt.y) {
                    wires.push({ x1: wireStart.x, y1: wireStart.y, x2: pt.x, y2: wireStart.y });
                    wires.push({ x1: pt.x, y1: wireStart.y, x2: pt.x, y2: pt.y });
                } else {
                    wires.push({ x1: wireStart.x, y1: wireStart.y, x2: pt.x, y2: pt.y });
                }
            }
            wireStart = null;
            draw();
        }
    } else if (currentTool === 'select') {
        const hit = components.find(c => Math.abs(c.x - pt.x) <= 25 && Math.abs(c.y - pt.y) <= 25);
        if (hit) {
            selectedComp = hit;
            isDragging = true;
        } else {
            selectedComp = null;
            const key = `${pt.x},${pt.y}`;
            if (isRunning && nodeVoltages[key] !== undefined) {
                probePoint = { x: pt.x, y: pt.y };
                document.getElementById('v-read').innerText = nodeVoltages[key].toFixed(2) + ' V';
            }
        }
        updateInspector();
        draw();
    }
});

canvas.addEventListener('pointermove', (e) => {
    if (currentTool === 'pan' && isDragging) {
        offsetX = e.clientX - panStart.x;
        offsetY = e.clientY - panStart.y;
        draw();
        return;
    }
    const pt = screenToWorld(e.clientX, e.clientY);
    pointerWorld = pt;

    if (isDragging && selectedComp && currentTool === 'select') {
        selectedComp.x = pt.x;
        selectedComp.y = pt.y;
        if (selectedComp.type === 'probe') probePoint = getPins(selectedComp)[0];
        draw();
    } else if (currentTool === 'wire' && wireStart) {
        draw();
    }
});

canvas.addEventListener('pointerup', () => { isDragging = false; });

function formatEng(val, type) {
    if (type === 'gnd' || type === 'probe') return 'REF';
    if (type === 'vdc' || type === 'vac') return `${val} V`;
    if (type === 'diode' || type === 'led') return `Vf=${val}V`;
    if (type === 'res') return val >= 1000 ? `${(val/1000).toFixed(1)}kΩ` : `${val}Ω`;
    if (type === 'cap') return `${(val * 1e6).toFixed(1)}µF`;
    if (type === 'ind') return `${(val * 1e3).toFixed(1)}mH`;
    return val;
}

function updateInspector() {
    const box = document.getElementById('inspector');
    if (!selectedComp) { box.style.display = 'none'; return; }
    box.style.display = 'flex';
    document.getElementById('insp-name').innerText = selectedComp.name;
    document.getElementById('insp-type').innerText = selectedComp.type.toUpperCase();
    document.getElementById('insp-val').innerText = formatEng(selectedComp.value, selectedComp.type);
    document.getElementById('insp-ang').innerText = `${selectedComp.angle}°`;

    const isAC = selectedComp.type === 'vac';
    document.getElementById('insp-freq-row').style.display = isAC ? 'flex' : 'none';
    document.getElementById('insp-freq-btn').style.display = isAC ? 'block' : 'none';
    if (isAC) document.getElementById('insp-freq').innerText = `${selectedComp.freq} Hz`;
}

function rotateSelected() {
    if (!selectedComp) return;
    selectedComp.angle = (selectedComp.angle + 90) % 360;
    if (selectedComp.type === 'probe') probePoint = getPins(selectedComp)[0];
    updateInspector();
    draw();
}

function editSelectedValue() {
    if (!selectedComp || ['gnd', 'probe'].includes(selectedComp.type)) return;
    const prompts = {
        vdc: 'DC Voltage (Volts):', vac: 'AC Peak Amplitude (Volts):',
        res: 'Resistance (Ohms):', cap: 'Capacitance (µF):',
        ind: 'Inductance (mH):', diode: 'Forward Drop Vf (V):', led: 'LED Drop Vf (V):'
    };
    let disp = selectedComp.value;
    if (selectedComp.type === 'cap') disp *= 1e6;
    if (selectedComp.type === 'ind') disp *= 1e3;

    const input = prompt(prompts[selectedComp.type], disp);
    if (input !== null && !isNaN(input) && Number(input) > 0) {
        let v = Number(input);
        if (selectedComp.type === 'cap') v *= 1e-6;
        if (selectedComp.type === 'ind') v *= 1e-3;
        selectedComp.value = v;
        updateInspector();
        draw();
    }
}

function editSelectedFreq() {
    if (!selectedComp || selectedComp.type !== 'vac') return;
    const f = prompt('AC Frequency (Hz):', selectedComp.freq);
    if (f !== null && !isNaN(f) && Number(f) > 0) {
        selectedComp.freq = Number(f);
        updateInspector();
    }
}

function deleteSelected() {
    if (!selectedComp) return;
    if (selectedComp.type === 'probe') probePoint = null;
    components = components.filter(c => c.id !== selectedComp.id);
    selectedComp = null;
    updateInspector();
    draw();
}

function stepTransientMNA() {
    const grounds = components.filter(c => c.type === 'gnd');
    if (grounds.length === 0) return false;

    const parent = {};
    const find = (k) => {
        if (!parent[k]) parent[k] = k;
        return parent[k] === k ? k : (parent[k] = find(parent[k]));
    };
    const union = (a, b) => {
        const ra = find(a), rb = find(b);
        if (ra !== rb) parent[ra] = rb;
    };

    wires.forEach(w => {
        const steps = Math.max(Math.abs(w.x2 - w.x1), Math.abs(w.y2 - w.y1)) / gridSize;
        const dx = steps === 0 ? 0 : (w.x2 - w.x1) / steps;
        const dy = steps === 0 ? 0 : (w.y2 - w.y1) / steps;
        for (let i = 0; i < steps; i++) {
            union(`${w.x1 + i * dx},${w.y1 + i * dy}`, `${w.x1 + (i + 1) * dx},${w.y1 + (i + 1) * dy}`);
        }
    });

    components.forEach(c => getPins(c).forEach(p => find(`${p.x},${p.y}`)));

    const gndRoots = new Set();
    grounds.forEach(g => {
        const p = getPins(g)[0];
        gndRoots.add(find(`${p.x},${p.y}`));
    });

    const nodeMap = {};
    let nodeCount = 0;
    Object.keys(parent).forEach(k => {
        const r = find(k);
        if (gndRoots.has(r)) nodeMap[r] = 0;
        else if (nodeMap[r] === undefined) nodeMap[r] = ++nodeCount;
    });

    const getNode = (pt) => nodeMap[find(`${pt.x},${pt.y}`)] || 0;
    const vSources = components.filter(c => c.type === 'vdc' || c.type === 'vac');
    const size = nodeCount + vSources.length;
    if (size === 0) return true;

    const A = Array.from({ length: size }, () => Array(size).fill(0));
    const Z = Array(size).fill(0);

    components.forEach(c => {
        const pins = getPins(c);
        if (pins.length < 2) return;
        const n1 = getNode(pins[0]), n2 = getNode(pins[1]);

        const stampG = (g) => {
            if (n1 > 0) A[n1 - 1][n1 - 1] += g;
  
