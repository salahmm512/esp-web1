(() => {
  "use strict";

  const REQUEST_TIMEOUT_MS = 4000;
  const STORAGE_KEY_IP = "esp32_alu_ip";

  const state = {
    connected: false,
    demoMode: false,
    a: 0,
    b: 0,
    s0: 0,
    s1: 0,
    s2: 0,
    s3: 0,
    cin: 0,
  };

  const els = {
    navItems: document.querySelectorAll(".nav-item"),
    views: document.querySelectorAll(".view-section"),

    espIpInput: document.getElementById("espIpInput"),
    connectBtn: document.getElementById("connectBtn"),
    demoModeToggle: document.getElementById("demoModeToggle"),
    connectionBadge: document.getElementById("connectionBadge"),
    connectionText: document.getElementById("connectionText"),
    connectionHint: document.getElementById("connectionHint"),
    modePill: document.getElementById("modePill"),

    kpiAVal: document.getElementById("kpiAVal"),
    kpiABin: document.getElementById("kpiABin"),
    kpiBVal: document.getElementById("kpiBVal"),
    kpiBBin: document.getElementById("kpiBBin"),
    kpiSVal: document.getElementById("kpiSVal"),
    kpiCinVal: document.getElementById("kpiCinVal"),
    kpiFVal: document.getElementById("kpiFVal"),
    kpiCoutVal: document.getElementById("kpiCoutVal"),

    inputA: document.getElementById("inputA"),
    rangeA: document.getElementById("rangeA"),
    bitsA: document.getElementById("bitsA"),
    inputB: document.getElementById("inputB"),
    rangeB: document.getElementById("rangeB"),
    bitsB: document.getElementById("bitsB"),

    opPreset: document.getElementById("opPreset"),
    lineToggles: document.querySelectorAll(".line-toggle"),
    resetBtn: document.getElementById("resetBtn"),
    sendBtn: document.getElementById("sendBtn"),

    outputCallout: document.getElementById("outputCallout"),
    outputDecimal: document.getElementById("outputDecimal"),
    outputBinary: document.getElementById("outputBinary"),
    outputCoutText: document.getElementById("outputCoutText"),
    lastReadTime: document.getElementById("lastReadTime"),

    bars: {
      f0: document.getElementById("barF0"),
      f1: document.getElementById("barF1"),
      f2: document.getElementById("barF2"),
      f3: document.getElementById("barF3"),
      cout: document.getElementById("barCout"),
    },

    readingsBody: document.getElementById("readingsBody"),
    clearLogBtn: document.getElementById("clearLogBtn"),
    eventLogList: document.getElementById("eventLogList"),
  };

  // --- Pure Helpers ---

  const clamp4Bit = (raw) => {
    const num = Number.parseInt(raw, 10);
    return Number.isNaN(num) ? 0 : Math.min(15, Math.max(0, num));
  };

  const toBin4 = (val) => (val & 0x0f).toString(2).padStart(4, "0");

  const getSelectNibble = () =>
    (state.s3 << 3) | (state.s2 << 2) | (state.s1 << 1) | state.s0;

  const normalizeUrl = (raw) => {
    const trimmed = raw.trim();
    if (!trimmed) return "";
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
    return withProto.replace(/\/+$/, "");
  };

  const extractOutputs = (data) => {
    const f0 = (data.f0 ?? (data.f & 1)) ? 1 : 0;
    const f1 = (data.f1 ?? ((data.f >> 1) & 1)) ? 1 : 0;
    const f2 = (data.f2 ?? ((data.f >> 2) & 1)) ? 1 : 0;
    const f3 = (data.f3 ?? ((data.f >> 3) & 1)) ? 1 : 0;
    const cout = Number(data.cout) ? 1 : 0;
    const f = (f3 << 3) | (f2 << 2) | (f1 << 1) | f0;
    return { f, f0, f1, f2, f3, cout };
  };

  const simulateLocalAlu = ({ a, b, s, cin }) => {
    let raw = a + b + cin;
    if (s === 0) raw = a + cin;
    else if (s === 1) raw = (a | b) + cin;
    else if (s === 2 || s === 6) raw = a + (b ^ 0x0f) + cin;
    else if (s === 10) raw = b;
    else if (s === 11) raw = a & b;
    else if (s === 14) raw = a | b;
    else if (s === 15) raw = a ^ b;

    const f = raw & 0x0f;
    const cout = raw > 15 ? 1 : 0;
    return {
      ok: true,
      f,
      f0: f & 1,
      f1: (f >> 1) & 1,
      f2: (f >> 2) & 1,
      f3: (f >> 3) & 1,
      cout,
    };
  };

  // --- Network ---

  async function requestJson(url, options = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(url, { ...options, signal: controller.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } finally {
      clearTimeout(timer);
    }
  }

  // --- UI Renderers ---

  function setStatus(status, label, hint) {
    els.connectionBadge.dataset.state = status;
    els.connectionText.textContent = label;
    els.connectionHint.textContent = hint;
    els.modePill.textContent =
      status === "demo" ? "Demo · Local" : `Wi-Fi · ${els.espIpInput.value.trim() || "ESP32"}`;
  }

  function renderOperand(which, value) {
    const clean = clamp4Bit(value);
    const bin = toBin4(clean);
    state[which] = clean;

    const isA = which === "a";
    (isA ? els.inputA : els.inputB).value = clean;
    (isA ? els.rangeA : els.rangeB).value = clean;
    (isA ? els.kpiAVal : els.kpiBVal).textContent = String(clean);
    (isA ? els.kpiABin : els.kpiBBin).textContent = `${bin}₂`;

    const pills = (isA ? els.bitsA : els.bitsB).querySelectorAll(".bit-pill");
    pills.forEach((pill) => {
      const bitIndex = Number(pill.dataset.bit);
      const bitVal = (clean >> bitIndex) & 1;
      pill.classList.toggle("is-one", bitVal === 1);
      pill.querySelector("b").textContent = String(bitVal);
    });
  }

  function renderControlLines() {
    els.lineToggles.forEach((btn) => {
      const key = btn.dataset.line;
      const isOn = state[key] === 1;
      btn.setAttribute("aria-pressed", String(isOn));
      btn.querySelector("strong").textContent = isOn ? "1" : "0";
    });

    const sBin = toBin4(getSelectNibble());
    els.kpiSVal.textContent = sBin;
    els.kpiCinVal.textContent = `Cin = ${state.cin}`;
    els.opPreset.value = Array.from(els.opPreset.options).some((o) => o.value === sBin)
      ? sBin
      : "";
  }

  function renderOutputs(rawData) {
    const out = extractOutputs(rawData);
    const bin = `${out.f3}${out.f2}${out.f1}${out.f0}`;
    const hex = `0x${out.f.toString(16).toUpperCase()}`;

    Object.entries(els.bars).forEach(([key, col]) => {
      const isOn = out[key] === 1;
      col.dataset.on = String(isOn);
      col.querySelector(".bar-val").textContent = isOn ? "1" : "0";
    });

    els.kpiFVal.textContent = String(out.f);
    els.kpiCoutVal.textContent = `Cout = ${out.cout}`;
    els.outputCallout.textContent = `F = ${out.f} · ${hex}`;
    els.outputDecimal.textContent = String(out.f);
    els.outputBinary.textContent = bin;
    els.outputCoutText.textContent = String(out.cout);
    els.lastReadTime.textContent = `آخر قراءة: ${new Date().toLocaleTimeString("ar-EG")}`;

    return { ...out, bin };
  }

  function addReadingRow(input, out, isDemo) {
    const empty = els.readingsBody.querySelector(".empty-row");
    if (empty) empty.remove();

    const row = document.createElement("tr");
    const time = new Date().toLocaleTimeString("en-GB", { hour12: false });
    const statusLabel = isDemo ? "محاكاة" : "ESP32 فعلي";

    row.innerHTML = `
      <td>${time}</td>
      <td>${input.a}</td>
      <td>${input.b}</td>
      <td>${toBin4(input.s)}</td>
      <td>${input.cin}</td>
      <td>${out.bin}</td>
      <td><strong>${out.f}</strong></td>
      <td>${out.cout}</td>
      <td><span class="pill-ok">${statusLabel}</span></td>
    `;

    els.readingsBody.prepend(row);
    while (els.readingsBody.children.length > 12) {
      els.readingsBody.removeChild(els.readingsBody.lastChild);
    }
  }

  function logEvent(message, isError = false) {
    const li = document.createElement("li");
    if (isError) li.classList.add("is-error");
    const time = new Date().toLocaleTimeString("en-GB", { hour12: false });
    li.textContent = `[${time}] ${message}`;
    els.eventLogList.prepend(li);
    while (els.eventLogList.children.length > 30) {
      els.eventLogList.removeChild(els.eventLogList.lastChild);
    }
  }

  // --- Actions ---

  async function handleConnect() {
    if (state.demoMode) {
      state.connected = true;
      setStatus("demo", "وضع التجربة نشط", "تعمل الواجهة محلياً بدون ESP32");
      logEvent("Connected in Demo Mode.");
      return;
    }

    const baseUrl = normalizeUrl(els.espIpInput.value);
    if (!baseUrl) {
      logEvent("Missing ESP32 IP address.", true);
      return;
    }

    try {
      localStorage.setItem(STORAGE_KEY_IP, els.espIpInput.value.trim());
    } catch {
      // Ignore private browsing storage errors
    }

    els.connectBtn.disabled = true;
    setStatus("connecting", "جاري الاتصال...", `فحص الاتصال مع ${baseUrl}`);

    try {
      const data = await requestJson(`${baseUrl}/ping`);
      state.connected = true;
      setStatus("connected", "متصل بالـ ESP32", `متصل على ${data.ip || baseUrl}`);
      logEvent(`Connected to ${baseUrl} (${data.device || "ESP32-ALU"}).`);
      if (typeof data.f === "number") renderOutputs(data);
    } catch (err) {
      state.connected = false;
      setStatus("disconnected", "فشل الاتصال", `تأكد من اتصال Wi-Fi ثم أعد المحاولة`);
      logEvent(`Connect failed (${baseUrl}): ${err.message}`, true);
    } finally {
      els.connectBtn.disabled = false;
    }
  }

  async function handleSend() {
    const payload = {
      a: state.a,
      b: state.b,
      s: getSelectNibble(),
      cin: state.cin,
    };

    if (state.demoMode) {
      const out = renderOutputs(simulateLocalAlu(payload));
      addReadingRow(payload, out, true);
      logEvent(`[Demo] A=${payload.a} B=${payload.b} S=${toBin4(payload.s)} Cin=${payload.cin} -> F=${out.f} Cout=${out.cout}`);
      return;
    }

    const baseUrl = normalizeUrl(els.espIpInput.value);
    if (!baseUrl) {
      logEvent("Enter ESP32 IP before sending.", true);
      return;
    }

    els.sendBtn.disabled = true;
    els.sendBtn.textContent = "جاري الإرسال والقراءة...";

    try {
      const query = new URLSearchParams({
        a: String(payload.a),
        b: String(payload.b),
        s: String(payload.s),
        cin: String(payload.cin),
      });

      const data = await requestJson(`${baseUrl}/alu?${query.toString()}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!state.connected) {
        state.connected = true;
        setStatus("connected", "متصل بالـ ESP32", `متصل على ${baseUrl}`);
      }

      const out = renderOutputs(data);
      addReadingRow(payload, out, false);
      logEvent(`A=${payload.a} B=${payload.b} S=${toBin4(payload.s)} Cin=${payload.cin} -> F=${out.f} Cout=${out.cout}`);
    } catch (err) {
      state.connected = false;
      setStatus("disconnected", "انقطع الاتصال", "تعذر إرسال القيم — تأكد من الشبكة");
      logEvent(`Send failed: ${err.message}`, true);
    } finally {
      els.sendBtn.disabled = false;
      els.sendBtn.textContent = "Send — إرسال القيم وقراءة النتيجة";
    }
  }

  // --- Event Binding ---

  function bindEvents() {
    els.navItems.forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.dataset.view;
        els.navItems.forEach((b) => b.classList.toggle("active", b === btn));
        els.views.forEach((v) => v.classList.toggle("active", v.id === `view-${target}`));
      });
    });

    els.connectBtn.addEventListener("click", handleConnect);
    els.espIpInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") handleConnect();
    });

    els.demoModeToggle.addEventListener("change", () => {
      state.demoMode = els.demoModeToggle.checked;
      if (state.demoMode) {
        state.connected = true;
        setStatus("demo", "وضع التجربة نشط", "تعمل الواجهة محلياً بدون ESP32");
        logEvent("Demo Mode enabled.");
      } else {
        state.connected = false;
        setStatus("disconnected", "غير متصل", "اضغط Connect للاتصال بالبوردة");
        logEvent("Demo Mode disabled.");
      }
    });

    els.inputA.addEventListener("input", () => renderOperand("a", els.inputA.value));
    els.rangeA.addEventListener("input", () => renderOperand("a", els.rangeA.value));
    els.inputB.addEventListener("input", () => renderOperand("b", els.inputB.value));
    els.rangeB.addEventListener("input", () => renderOperand("b", els.rangeB.value));

    document.querySelectorAll(".step-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const op = btn.dataset.operand;
        const delta = Number.parseInt(btn.dataset.delta, 10);
        renderOperand(op, state[op] + delta);
      });
    });

    document.querySelectorAll(".bit-pill").forEach((pill) => {
      pill.addEventListener("click", () => {
        const op = pill.dataset.operand;
        const bit = Number(pill.dataset.bit);
        renderOperand(op, state[op] ^ (1 << bit));
      });
    });

    els.lineToggles.forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.line;
        state[key] = state[key] === 1 ? 0 : 1;
        renderControlLines();
      });
    });

    els.opPreset.addEventListener("change", () => {
      const val = els.opPreset.value;
      if (val.length !== 4) return;
      state.s3 = Number(val[0]);
      state.s2 = Number(val[1]);
      state.s1 = Number(val[2]);
      state.s0 = Number(val[3]);
      renderControlLines();
    });

    els.resetBtn.addEventListener("click", () => {
      renderOperand("a", 0);
      renderOperand("b", 0);
      state.s0 = state.s1 = state.s2 = state.s3 = state.cin = 0;
      renderControlLines();
    });

    els.sendBtn.addEventListener("click", handleSend);

    els.clearLogBtn.addEventListener("click", () => {
      els.readingsBody.innerHTML =
        '<tr class="empty-row"><td colspan="9">تم مسح السجل — اضغط Send لتسجيل قراءة جديدة.</td></tr>';
    });
  }

  function init() {
    try {
      const savedIp = localStorage.getItem(STORAGE_KEY_IP);
      if (savedIp) els.espIpInput.value = savedIp;
    } catch {
      // Ignore storage errors
    }

    bindEvents();
    renderOperand("a", 0);
    renderOperand("b", 0);
    renderControlLines();
  }

  init();
})();
