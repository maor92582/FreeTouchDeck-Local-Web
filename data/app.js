const state = {
    pages: { homescreen: {}, menu1: {}, menu2: {}, menu3: {}, menu4: {}, menu5: {} },
    configs: { wifi: {}, general: {} },
    currentPage: 'homescreen',
    currentView: 'grid', // grid | wifi | general | info | files | icon
    selectedButton: null, // 0 to 5
    logos: [],
    selecteditems: [],
    imageCache: {}
};

// Queue mechanism for ESP32 connection limits (Images)
const fetchQueue = []; // Array of { logoName, retries }
const inFlight = {};   // inFlight[logoName] = [imgElement1, imgElement2...]
let activeFetches = 0;
const MAX_CONCURRENT = 2; // Strict limit to prevent ESP32 AsyncWebServer crashes

async function fetchWithTimeout(url, timeoutMs) {
    const controller = new AbortController();
    const id = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetch(url, { signal: controller.signal });
        clearTimeout(id);
        return res;
    } catch (e) {
        clearTimeout(id);
        throw e;
    }
}

async function processImageFetchQueue() {
    if (activeFetches >= MAX_CONCURRENT || fetchQueue.length === 0) return;

    const item = fetchQueue.shift();
    const logoName = item.logoName;
    activeFetches++;

    try {
        // Generous 2.5s timeout for a 17kb BMP file to prevent infinite hanging
        const res = await fetchWithTimeout(`/logos/${logoName}`, 2500);
        if (res.ok) {
            const blob = await res.blob();
            const url = URL.createObjectURL(blob);
            state.imageCache[logoName] = url;

            // Apply to all DOM elements waiting for this specific image
            if (inFlight[logoName]) {
                inFlight[logoName].forEach(img => img.src = url);
            }
        } else {
            throw new Error("HTTP " + res.status);
        }
    } catch (e) {
        // If it failed or timed out, retry if possible!
        if (item.retries > 0) {
            item.retries--;
            fetchQueue.push(item);
            activeFetches--;
            processImageFetchQueue();
            return; // Exit early, do not clear inFlight listeners yet
        }
    }

    delete inFlight[logoName];
    activeFetches--;

    processImageFetchQueue();
}

function queueFetchLogo(logoName, imgElement) {
    if (state.imageCache[logoName]) {
        imgElement.src = state.imageCache[logoName];
        return;
    }

    if (inFlight[logoName]) {
        inFlight[logoName].push(imgElement);
        return; // Already in flight, don't queue HTTP again!
    }

    inFlight[logoName] = [imgElement];
    fetchQueue.push({ logoName: logoName, retries: 2 });
    processImageFetchQueue();
}


// DOM Elements
const deckGrid = document.getElementById('deck-grid');
const pageItems = document.querySelectorAll('.page-item');
const viewPanels = document.querySelectorAll('.view-panel');
const titleEl = document.getElementById('current-page-title');
const inspector = document.getElementById('bottom-panel');
const rightSidebar = document.getElementById('right-sidebar');

// Init
async function init() {
    await fetchLogos();
    await fetchSelectedItems();
    await fetchConfigs();

    renderSidebarActions();
    renderLogosSelects();
    renderLogosLibrary();
    renderView('grid', 'homescreen', 'Home Menu');

    // Page Nav events
    pageItems.forEach(li => {
        li.addEventListener('click', () => {
            pageItems.forEach(el => el.classList.remove('active'));
            li.classList.add('active');
            renderView(li.dataset.view, li.dataset.page, li.innerText);
        });
    });

    if (document.getElementById('form-delete-files')) {
        renderFileDeletions();
    }

    // Right Sidebar Tabs Logic
    document.getElementById('rs-tab-actions').addEventListener('click', (e) => {
        document.getElementById('rs-tab-actions').style.color = '#fff'; document.getElementById('rs-tab-actions').style.borderBottomColor = '#3b82f6';
        document.getElementById('rs-tab-icons').style.color = '#a1a1aa'; document.getElementById('rs-tab-icons').style.borderBottomColor = 'transparent';
        document.getElementById('rs-content-actions').classList.remove('hidden');
        document.getElementById('rs-content-icons').classList.add('hidden');
    });
    document.getElementById('rs-tab-icons').addEventListener('click', (e) => {
        document.getElementById('rs-tab-icons').style.color = '#fff'; document.getElementById('rs-tab-icons').style.borderBottomColor = '#3b82f6';
        document.getElementById('rs-tab-actions').style.color = '#a1a1aa'; document.getElementById('rs-tab-actions').style.borderBottomColor = 'transparent';
        document.getElementById('rs-content-icons').classList.remove('hidden');
        document.getElementById('rs-content-actions').classList.add('hidden');
    });
}

async function fetchLogos() {
    try {
        const logoRes = await fetch('/list?dir=/logos');
        const logoData = await logoRes.json();
        state.logos = [];
        logoData.forEach(obj => Object.values(obj).forEach(val => { if (!state.logos.includes(val)) state.logos.push(val); }));
        state.logos.sort();
        if (!state.logos.includes('home.bmp')) state.logos.push('home.bmp');
    } catch (e) { }
}

async function fetchSelectedItems() {
    try {
        const res = await fetch('/configurator.htm');
        const text = await res.text();
        const match = text.match(/var selecteditems\s*=\s*(\[[\s\S]*?\]);/);
        if (match) eval("state.selecteditems = " + match[1]);
    } catch (e) { }
}

async function fetchConfigs() {
    for (let p of Object.keys(state.pages)) {
        try { state.pages[p] = await (await fetch(`config/${p}.json`)).json(); } catch (e) { }
    }
    try { // Gen + Wifi
        const w = await (await fetch('config/wificonfig.json')).json();
        const g = await (await fetch('config/general.json')).json();
        if (w) state.configs.wifi = w;
        if (g) state.configs.general = g;
    } catch (e) { }
}

function renderView(viewType, pageId, titleName) {
    state.currentView = viewType;
    state.currentPage = pageId;
    titleEl.innerText = titleName;

    viewPanels.forEach(p => p.classList.add('hidden'));
    document.getElementById(`view-${viewType}`).classList.remove('hidden');
    hideInspector();

    // Toggle Right Sidebar (Only needed for 'grid' view)
    if (viewType === 'grid') {
        rightSidebar.classList.remove('hidden');
        renderGrid(pageId);
    } else {
        rightSidebar.classList.add('hidden');
        if (viewType === 'wifi') populateWifiForm();
        if (viewType === 'general') populateGeneralForm();
        if (viewType === 'info') fetchInfo();
    }
}

// -----------------------------------------
// GRID LAYOUT & INSPECTOR
// -----------------------------------------
function renderSidebarActions() {
    const lib = document.getElementById('actions-library');
    lib.innerHTML = '';
    state.selecteditems.forEach(cat => {
        const catWrapper = document.createElement('div');
        catWrapper.style.marginBottom = '10px';

        const title = document.createElement('div');
        title.className = 'action-cat-title';
        title.style.cursor = 'pointer';
        title.style.display = 'flex';
        title.style.justifyContent = 'space-between';
        // Add collapse arrow
        title.innerHTML = `<span>${cat.name}</span> <span class="collapse-icon">▼</span>`;

        const subWrapper = document.createElement('div');
        // By default open, or closed? User asked "so I can click to open and close". Let's leave them open standard.
        // Wait, if there are many, it's better if they are open initially.
        subWrapper.style.display = 'block';

        title.addEventListener('click', () => {
            if (subWrapper.style.display === 'none') {
                subWrapper.style.display = 'block';
                title.querySelector('.collapse-icon').innerText = '▼';
            } else {
                subWrapper.style.display = 'none';
                title.querySelector('.collapse-icon').innerText = '▶';
            }
        });

        catWrapper.appendChild(title);
        catWrapper.appendChild(subWrapper);
        lib.appendChild(catWrapper);

        cat.subitems.forEach(sub => {
            const div = document.createElement('div');
            div.className = 'action-item'; div.innerText = sub.name; div.draggable = true;
            div.ondragstart = (e) => { e.dataTransfer.setData('actionId', cat.value); e.dataTransfer.setData('subId', sub.value); };
            subWrapper.appendChild(div);
        });
    });
}

function renderGrid(page) {
    deckGrid.innerHTML = '';
    const config = state.pages[page] || {};
    for (let i = 0; i < 6; i++) {
        const btn = document.createElement('div');
        btn.className = 'deck-btn';
        if (state.selectedButton === i) btn.classList.add('active');

        const logoName = config[`logo${i}`];
        if (logoName && logoName !== '---') {
            const img = document.createElement('img');
            img.onerror = () => { img.src = ''; };
            btn.appendChild(img);
            queueFetchLogo(logoName, img);
        }

        btn.addEventListener('click', () => showInspector(i));
        btn.ondragover = (e) => { e.preventDefault(); btn.classList.add('drag-over'); };
        btn.ondragleave = () => btn.classList.remove('drag-over');
        btn.ondrop = (e) => {
            e.preventDefault(); btn.classList.remove('drag-over');

            const draggedLogo = e.dataTransfer.getData('logoName');
            if (draggedLogo) {
                config[`logo${i}`] = draggedLogo;
                state.pages[page] = config;
                showInspector(i);
                return;
            }

            if (page === 'homescreen' || i === 5) return;
            const aId = e.dataTransfer.getData('actionId'); const sId = e.dataTransfer.getData('subId');
            if (aId && sId) {
                if (!config[`button${i}`]) config[`button${i}`] = { actionarray: [0, 0, 0], valuearray: [0, 0, 0] };
                config[`button${i}`].actionarray[0] = aId;
                config[`button${i}`].valuearray[0] = sId;
                state.pages[page] = config;
                showInspector(i);
            }
        };
        deckGrid.appendChild(btn);
    }
}

// Inspect Logic Properties
const pImgSel = document.getElementById('prop-image-select');
const pIconPrv = document.getElementById('prop-icon-preview');
const actDOM = [1, 2, 3].map(i => ({ t: document.getElementById(`prop-action${i}-type`), v: document.getElementById(`prop-action${i}-val`) }));

function renderLogosSelects() {
    const opts = state.logos.map(l => `<option value="${l}">${l}</option>`).join('');
    pImgSel.innerHTML = '<option value="---">---</option>' + opts;
    document.getElementById('prop-latch-logo').innerHTML = '<option value="---">---</option>' + opts;

    actDOM.forEach(act => {
        act.t.innerHTML = state.selecteditems.map(cat => `<option value="${cat.value}">${cat.name}</option>`).join('');
        act.t.addEventListener('change', (e) => {
            const cat = state.selecteditems.find(c => c.value == e.target.value);
            if (cat) act.v.innerHTML = cat.subitems.map(sub => `<option value="${sub.value}">${sub.name}</option>`).join('');
            saveInspectorState();
        });
        act.v.addEventListener('change', saveInspectorState);
    });

    pImgSel.addEventListener('change', (e) => {
        if (e.target.value !== '---') queueFetchLogo(e.target.value, pIconPrv);
        else pIconPrv.src = '';
        saveInspectorState(); renderGrid(state.currentPage);
    });
    document.getElementById('prop-latch').addEventListener('change', (e) => {
        document.getElementById('latch-logo-container').style.display = e.target.checked ? 'block' : 'none'; saveInspectorState();
    });
    document.getElementById('prop-latch-logo').addEventListener('change', saveInspectorState);
}

function renderLogosLibrary() {
    const lib = document.getElementById('icons-library');
    if (!lib) return;
    lib.innerHTML = '';
    state.logos.forEach(logoName => {
        if (logoName === '---') return;
        const img = document.createElement('img');
        img.className = 'lib-icon-drag';
        img.draggable = true;
        img.title = logoName;
        // Style to look like a tiny neat box in the sidebar
        img.style.width = '55px'; img.style.height = '55px';
        img.style.objectFit = 'contain'; img.style.background = '#000';
        img.style.borderRadius = '8px'; img.style.cursor = 'grab';
        img.style.border = '2px solid #333';
        img.style.transition = '0.2s';

        img.onmouseover = () => { img.style.borderColor = '#3b82f6'; img.style.transform = 'scale(1.05)'; };
        img.onmouseleave = () => { img.style.borderColor = '#333'; img.style.transform = 'translateY(0)'; };
        img.ondragstart = (e) => { e.dataTransfer.setData('logoName', logoName); };

        lib.appendChild(img);
        queueFetchLogo(logoName, img);
    });
}

function showInspector(btnIndex) {
    state.selectedButton = btnIndex; renderGrid(state.currentPage);
    document.getElementById('inspect-btn-id').innerText = (btnIndex + 1);
    inspector.classList.remove('hidden');

    const config = state.pages[state.currentPage] || {};
    const logoName = config[`logo${btnIndex}`] || '---';
    pImgSel.value = logoName;

    if (logoName !== '---') queueFetchLogo(logoName, pIconPrv);
    else pIconPrv.src = '';

    if (state.currentPage === 'homescreen' || btnIndex === 5) {
        document.getElementById('action-props-container').style.display = 'none';
    } else {
        document.getElementById('action-props-container').style.display = 'block';
        const bConf = config[`button${btnIndex}`] || { actionarray: [0, 0, 0], valuearray: [0, 0, 0], latch: false };

        document.getElementById('prop-latch').checked = bConf.latch;
        document.getElementById('latch-logo-container').style.display = bConf.latch ? 'block' : 'none';
        document.getElementById('prop-latch-logo').value = bConf.latchlogo || "---";

        for (let i = 0; i < 3; i++) {
            const aType = bConf.actionarray[i] || 0; const aVal = bConf.valuearray[i];
            actDOM[i].t.value = aType;
            const cat = state.selecteditems.find(c => c.value == aType);
            if (cat) { actDOM[i].v.innerHTML = cat.subitems.map(s => `<option value="${s.value}">${s.name}</option>`).join(''); actDOM[i].v.value = aVal; }
        }
    }
}

function hideInspector() {
    state.selectedButton = null; inspector.classList.add('hidden');
    if (state.currentView === 'grid') renderGrid(state.currentPage);
}
document.getElementById('close-inspector').addEventListener('click', hideInspector);

function saveInspectorState() {
    if (state.selectedButton === null) return;
    const btnIndex = state.selectedButton;
    if (!state.pages[state.currentPage]) state.pages[state.currentPage] = {};
    const config = state.pages[state.currentPage];

    config[`logo${btnIndex}`] = pImgSel.value;

    if (!(state.currentPage === 'homescreen' || btnIndex === 5)) {
        if (!config[`button${btnIndex}`]) config[`button${btnIndex}`] = { actionarray: [0, 0, 0], valuearray: [0, 0, 0], latch: false };
        const bConf = config[`button${btnIndex}`];
        bConf.latch = document.getElementById('prop-latch').checked;
        bConf.latchlogo = document.getElementById('prop-latch-logo').value === "---" ? "" : document.getElementById('prop-latch-logo').value;
        for (let i = 0; i < 3; i++) {
            bConf.actionarray[i] = actDOM[i].t.value; bConf.valuearray[i] = actDOM[i].v.value;
        }
    }
}

// -----------------------------------------
// HARDWARE SETTINGS (Wifi, Gen, Info, File)
// -----------------------------------------
function populateWifiForm() {
    const c = state.configs.wifi;
    if (!c) return;
    document.getElementById('wifi-ssid').value = c.ssid || "";
    document.getElementById('wifi-pass').value = c.password || "";
    document.getElementById('wifi-mode').value = c.wifimode || "WIFI_STA";
    document.getElementById('wifi-host').value = c.wifihostname || "";
    document.getElementById('wifi-attempts').value = c.attempts || "10";
    document.getElementById('wifi-delay').value = c.attemptdelay || "500";
}

function populateGeneralForm() {
    const c = state.configs.general;
    if (!c) return;
    document.getElementById('gen-menu').value = c.menubuttoncolor || "#000000";
    document.getElementById('gen-func').value = c.functionbuttoncolor || "#000000";
    document.getElementById('gen-latch').value = c.latchcolor || "#000000";
    document.getElementById('gen-bg').value = c.background || "#000000";

    document.getElementById('gen-sleep').value = String(c.sleepenable);
    document.getElementById('gen-timer').value = c.sleeptimer || "10";

    document.getElementById('gen-beep').value = String(c.beep);
    document.getElementById('gen-hdelay').value = c.helperdelay || "0";
    document.getElementById('gen-mod1').value = c.modifier1 || "0";
    document.getElementById('gen-mod2').value = c.modifier2 || "0";
    document.getElementById('gen-mod3').value = c.modifier3 || "0";
}

async function fetchInfo() {
    const box = document.getElementById('info-content-box');
    box.innerHTML = 'Loading hardware data...';
    try {
        const res = await fetch('/info');
        const data = await res.json();
        let html = '';
        data.forEach(obj => { Object.entries(obj).forEach(([k, v]) => { html += `<strong>${k}:</strong> ${v}<br>`; }); });
        box.innerHTML = html;
    } catch (e) { box.innerHTML = "Cannot load device info."; }
}

function renderFileDeletions() {
    const list = document.getElementById('delete-file-list');
    if (!list) return;
    let html = '';
    state.logos.forEach(logo => {
        if (logo === '---') return;
        html += `<div style="display:flex; gap:10px;"><input type="checkbox" name="${logo}" id="del_${logo}" value="${logo}"><label for="del_${logo}" style="color:#e2e8f0; cursor:pointer;">${logo}</label></div>`;
    });
    list.innerHTML = html;
}

// -----------------------------------------
// GRID SAVE TO ESP
// -----------------------------------------
document.getElementById('save-btn').addEventListener('click', async () => {
    const btn = document.getElementById('save-btn');
    btn.innerText = "Saving Grid...";

    for (let p of ['homescreen', 'menu1', 'menu2', 'menu3', 'menu4', 'menu5']) {
        if (!state.pages[p]) continue;
        const fd = new URLSearchParams();
        fd.append('save', p);
        if (p === 'homescreen') {
            for (let i = 0; i < 6; i++) fd.append(`homescreenlogo${i}`, state.pages[p][`logo${i}`] || '');
        } else {
            const prefix = `screen${p.replace('menu', '')}`;
            for (let i = 0; i < 6; i++) {
                fd.append(`${prefix}logo${i}`, state.pages[p][`logo${i}`] || '');
                if (i !== 5) {
                    const bConf = state.pages[p][`button${i}`];
                    if (bConf) {
                        if (bConf.latch) fd.append(`${prefix}button${i}latch`, 'on');
                        fd.append(`${prefix}latchlogo${i}`, bConf.latchlogo || '');
                        for (let a = 0; a < 3; a++) {
                            fd.append(`${prefix}button${i}action${a}`, bConf.actionarray[a] || 0);
                            fd.append(`${prefix}button${i}value${a}`, bConf.valuearray[a] || 0);
                        }
                    }
                }
            }
        }
        await fetch('/saveconfig', { method: 'POST', body: fd });
    }
    btn.innerText = "Saved Layout to ESP32!";
    setTimeout(() => { btn.innerText = "Save Layout to ESP32"; }, 2000);
});

// -----------------------------------------
// PIXEL STUDIO (Now Native)
// -----------------------------------------
const canvas = document.getElementById('studio-canvas');
const ctx = canvas.getContext('2d', { willReadFrequently: true });
let isDrawing = false; let currentMode = 'pencil';
ctx.fillStyle = '#000000'; ctx.fillRect(0, 0, 75, 75);

const getMousePos = (e) => {
    const rect = canvas.getBoundingClientRect();
    return {
        x: Math.floor((e.clientX - rect.left) * (canvas.width / rect.width)),
        y: Math.floor((e.clientY - rect.top) * (canvas.height / rect.height))
    };
};

const draw = (e) => {
    if (!isDrawing) return;
    const pos = getMousePos(e); const size = parseInt(document.getElementById('studio-size').value);
    ctx.fillStyle = (currentMode === 'eraser') ? '#000000' : document.getElementById('studio-color').value;
    ctx.fillRect(pos.x - Math.floor(size / 2), pos.y - Math.floor(size / 2), size, size);
};

canvas.addEventListener('mousedown', (e) => { isDrawing = true; draw(e); });
canvas.addEventListener('mousemove', draw);
window.addEventListener('mouseup', () => { isDrawing = false; });

document.getElementById('tool-pencil').addEventListener('click', function () { currentMode = 'pencil'; this.classList.add('active'); document.getElementById('tool-eraser').classList.remove('active'); });
document.getElementById('tool-eraser').addEventListener('click', function () { currentMode = 'eraser'; this.classList.add('active'); document.getElementById('tool-pencil').classList.remove('active'); });
document.getElementById('tool-clear').addEventListener('click', () => { ctx.fillStyle = '#000000'; ctx.fillRect(0, 0, 75, 75); });
document.getElementById('studio-size').addEventListener('input', function () { document.getElementById('str-brush-val').innerText = this.value + 'px'; });

document.getElementById('import-file').addEventListener('change', (e) => {
    const file = e.target.files[0]; if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
        const img = new Image();
        img.onload = () => {
            ctx.fillStyle = '#000000'; ctx.fillRect(0, 0, 75, 75);
            const scale = Math.min(75 / img.width, 75 / img.height);
            const w = img.width * scale; const h = img.height * scale;
            ctx.drawImage(img, (75 - w) / 2, (75 - h) / 2, w, h);
        };
        img.src = event.target.result;
    };
    reader.readAsDataURL(file);
});

function createBMP24Buffer(canvasObj) {
    const w = canvasObj.width, h = canvasObj.height;
    const imgData = canvasObj.getContext("2d").getImageData(0, 0, w, h);
    const padding = (4 - ((w * 3) % 4)) % 4;
    const rowSize = w * 3 + padding;
    const pixelArraySize = rowSize * h;
    const fileSize = 54 + pixelArraySize;

    const buffer = new ArrayBuffer(fileSize);
    const view = new DataView(buffer);

    view.setUint8(0, 0x42); view.setUint8(1, 0x4D); view.setUint32(2, fileSize, true); view.setUint32(10, 54, true);
    view.setUint32(14, 40, true); view.setUint32(18, w, true);
    view.setInt32(22, h, true);  // FIXED: POSITIVE HEIGHT FOR STANDARD BOTTOM-UP BMP
    view.setUint16(26, 1, true); view.setUint16(28, 24, true); view.setUint32(30, 0, true); view.setUint32(34, pixelArraySize, true);

    let offset = 54;
    for (let y = h - 1; y >= 0; y--) { // FIXED: ITERATE ROWS BOTTOM-UP
        for (let x = 0; x < w; x++) {
            const i = (y * w + x) * 4;
            view.setUint8(offset++, imgData.data[i + 2]); view.setUint8(offset++, imgData.data[i + 1]); view.setUint8(offset++, imgData.data[i]);
        }
        for (let p = 0; p < padding; p++) view.setUint8(offset++, 0);
    }
    return buffer;
}

document.getElementById('btn-upload-bmp').addEventListener('click', async function () {
    this.innerText = 'Flashing...';
    try {
        const buf = createBMP24Buffer(canvas);
        let filename = document.getElementById('save-filename').value.trim() || 'custom';
        if (!filename.toLowerCase().endsWith('.bmp')) filename += '.bmp';

        const fd = new FormData();
        fd.append("name", new Blob([buf], { type: "image/bmp" }), filename);

        const res = await fetch('/upload', { method: 'POST', body: fd });
        if (res.ok) {
            document.getElementById('upload-status').classList.remove('hidden');
            setTimeout(() => document.getElementById('upload-status').classList.add('hidden'), 3000);
            setTimeout(async () => { await fetchLogos(); renderLogosSelects(); renderLogosLibrary(); renderFileDeletions(); }, 1000);
        } else alert("Upload HTTP " + res.status);
    } catch (e) { alert("Upload error: " + e); }
    this.innerText = 'Upload to Device';
});

// -----------------------------------------
// REFRESH DATA FROM ESP
// -----------------------------------------
document.getElementById('refresh-btn').addEventListener('click', async function () {
    this.innerText = 'Refreshing...';
    try {
        state.imageCache = {};
        await fetchLogos();
        await fetchSelectedItems();
        await fetchConfigs();

        renderLogosSelects();
        renderLogosLibrary();

        if (state.currentView === 'grid') renderGrid(state.currentPage);
        if (state.currentView === 'wifi') populateWifiForm();
        if (state.currentView === 'general') populateGeneralForm();
        if (state.currentView === 'info') fetchInfo();
        if (document.getElementById('form-delete-files')) renderFileDeletions();
    } catch (e) { console.error("Refresh bounds error", e); }
    this.innerText = 'Refresh Data';
});

init();
