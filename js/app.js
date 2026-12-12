(() => {
  "use strict";

  const COLORS = [
    "#5ec8a0", "#5eb0e0", "#f2c14e", "#e07a5f",
    "#7c8cff", "#ef6f9b", "#4cc9c0", "#c4e07a",
    "#d4a0ff", "#ffb45e", "#6ad1ff", "#f28d8d"
  ];
  const SPIN_SPEEDS = {
    slow: 7600,
    normal: 5200,
    fast: 2800
  };
  const STORAGE_KEY = "ruleta-draft-v1";
  const TAU = Math.PI * 2;
  const BASE_TITLE = "Ruleta Draft";

  const canvas = document.getElementById("wheel");
  const wrap = document.getElementById("wheelWrap");
  const ctx = canvas.getContext("2d");
  const namesInput = document.getElementById("names");
  const hub = document.getElementById("hub");
  const hubLabel = document.getElementById("hubLabel");
  const statusEl = document.getElementById("status");
  const countLabel = document.getElementById("countLabel");
  const oddNote = document.getElementById("oddNote");
  const teamsBody = document.getElementById("teamsBody");
  const summary = document.getElementById("summary");
  const picker = document.getElementById("picker");
  const pickerTitle = document.getElementById("pickerTitle");
  const pickerHint = document.getElementById("pickerHint");
  const timerNumber = document.getElementById("timerNumber");
  const timerBar = document.getElementById("timerBar");
  const choices = document.getElementById("choices");
  const soundBtn = document.getElementById("soundBtn");
  const spinSpeedSelect = document.getElementById("spinSpeedSelect");
  const choiceTimeNumber = document.getElementById("choiceTimeNumber");
  const choiceTimeUnit = document.getElementById("choiceTimeUnit");
  const choiceTimeStep = document.getElementById("choiceTimeStep");
  const choiceTimeFooter = document.getElementById("choiceTimeFooter");

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  let remaining = [];
  let teams = [];
  let rotation = 0;
  let spinning = false;
  let picking = false;
  let resolving = false;
  let captainIndex = -1;
  let highlightIndex = -1;
  let hoverIndex = -1;
  let soundOn = true;
  let syncing = false;
  let justAdded = false;
  let logicalSize = 0;
  let currentDpr = 1;
  let pickTimer = 0;
  let pickDeadline = 0;
  let audioCtx = null;
  let lastTickIndex = -1;
  let lastTickAt = 0;
  let lastBeepSecond = 99;
  let spinSpeed = "normal";
  let pickMs = 15000;
  let choiceTimeValue = 15;
  let choiceTimeUnitValue = "seconds";

  function normalize(angle) {
    return ((angle % TAU) + TAU) % TAU;
  }

  function randInt(max) {
    if (max <= 1) return 0;
    if (window.crypto && crypto.getRandomValues) {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      return buf[0] % max;
    }
    return Math.floor(Math.random() * max);
  }

  function indexAtRotation(rot, count) {
    if (count <= 0) return -1;
    const slice = TAU / count;
    const local = normalize(-rot);
    return Math.floor(local / slice) % count;
  }

  function rotationToLand(current, index, count, t) {
    const slice = TAU / count;
    const local = (index + t) * slice;
    let delta = normalize(-local) - normalize(current);
    if (delta < 0) delta += TAU;
    const spins = reduceMotion ? 0 : 5 + randInt(3);
    return current + delta + TAU * spins;
  }

  function assignColors() {
    remaining.forEach((person, index) => {
      person.color = COLORS[index % COLORS.length];
    });
  }

  function parseNames(text) {
    return text
      .split(/\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((name) => ({ name }));
  }

  function setStatus(text) {
    statusEl.textContent = text;
  }

  function ensureAudio() {
    if (!audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return null;
      audioCtx = new Ctx();
    }
    if (audioCtx.state === "suspended") audioCtx.resume();
    return audioCtx;
  }

  function tone(freq, duration, gainValue) {
    if (!soundOn) return;
    const ac = ensureAudio();
    if (!ac) return;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = "triangle";
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(gainValue, ac.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + duration);
    osc.connect(gain);
    gain.connect(ac.destination);
    osc.start();
    osc.stop(ac.currentTime + duration);
  }

  function maybeTick(rot, now) {
    const index = indexAtRotation(rot, remaining.length);
    if (index !== lastTickIndex && now - lastTickAt > 45) {
      lastTickIndex = index;
      lastTickAt = now;
      tone(480 + (index % 4) * 50, 0.05, 0.03);
    }
  }

  function resizeCanvas() {
    const size = Math.round(wrap.clientWidth);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pixels = Math.max(1, size) * dpr;
    logicalSize = size;
    currentDpr = dpr;
    if (canvas.width !== pixels || canvas.height !== pixels) {
      canvas.width = pixels;
      canvas.height = pixels;
    }
  }

  function textOn(hex) {
    const r = parseInt(hex.slice(1, 3), 16) / 255;
    const g = parseInt(hex.slice(3, 5), 16) / 255;
    const b = parseInt(hex.slice(5, 7), 16) / 255;
    const lin = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    const L = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
    return L > 0.62 ? "#142033" : "#ffffff";
  }

  function fitText(text, maxWidth) {
    if (ctx.measureText(text).width <= maxWidth) return text;
    let cut = text;
    while (cut.length > 1 && ctx.measureText(cut + "…").width > maxWidth) {
      cut = cut.slice(0, -1);
    }
    return cut + "…";
  }

  function draw() {
    if (!logicalSize) return;
    assignColors();
    ctx.setTransform(currentDpr, 0, 0, currentDpr, 0, 0);
    ctx.clearRect(0, 0, logicalSize, logicalSize);

    const cx = logicalSize / 2;
    const cy = logicalSize / 2;
    const radius = logicalSize / 2 - 8;
    const hubRadius = logicalSize * 0.115;
    const count = remaining.length;

    ctx.save();
    ctx.translate(cx, cy);

    if (count === 0) {
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, TAU);
      ctx.fillStyle = "#1a2533";
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.setLineDash([8, 8]);
      ctx.strokeStyle = "#3d5168";
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = "#93a4b8";
      ctx.font = "600 22px Outfit, Segoe UI, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("Agrega participantes", 0, logicalSize * 0.18);
      ctx.restore();
      return;
    }

    ctx.rotate(rotation);
    const slice = TAU / count;

    for (let i = 0; i < count; i += 1) {
      const start = i * slice;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, radius, start, start + slice);
      ctx.closePath();
      ctx.fillStyle = remaining[i].color;
      ctx.fill();
      if (i === hoverIndex) {
        ctx.fillStyle = "rgba(255,255,255,0.28)";
        ctx.fill();
      }
      ctx.lineWidth = i === highlightIndex ? 5 : 1.5;
      ctx.strokeStyle = i === highlightIndex ? "rgba(255,255,255,0.95)" : "rgba(8,12,18,0.25)";
      ctx.stroke();
    }

    for (let i = 0; i < count; i += 1) {
      const start = i * slice;
      const mid = start + slice / 2;
      const arc = slice * ((hubRadius + radius) / 2);
      const size = Math.max(11, Math.min(32, arc * 0.62));
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, radius, start, start + slice);
      ctx.closePath();
      ctx.clip();
      ctx.rotate(mid);
      const screen = normalize(mid + rotation);
      const flip = screen > Math.PI / 2 && screen < (Math.PI * 3) / 2;
      if (flip) ctx.rotate(Math.PI);
      ctx.fillStyle = textOn(remaining[i].color);
      ctx.font = `700 ${size}px Outfit, Segoe UI, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const maxWidth = Math.max(24, radius - hubRadius - 28);
      const label = fitText(remaining[i].name, maxWidth);
      const x = (flip ? -1 : 1) * ((hubRadius + radius) / 2);
      ctx.fillText(label, x, 0);
      ctx.restore();
    }

    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, TAU);
    ctx.lineWidth = 5;
    ctx.strokeStyle = "rgba(255,255,255,0.28)";
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, hubRadius, 0, TAU);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.restore();
  }

  function writeTextarea() {
    const scroll = namesInput.scrollTop;
    syncing = true;
    namesInput.value = remaining.map((person) => person.name).join("\n");
    syncing = false;
    namesInput.scrollTop = scroll;
  }

  function isLocked() {
    return spinning || picking || resolving;
  }

  function renderControls() {
    const canSpin = !isLocked() && remaining.length >= 2;
    hub.disabled = !canSpin;
    hub.classList.toggle("counting", picking || resolving);
    document.getElementById("spinSide").disabled = !canSpin;
    document.getElementById("shuffleBtn").disabled = isLocked() || remaining.length < 2;
    document.getElementById("sortBtn").disabled = isLocked() || remaining.length < 2;
    document.getElementById("clearBtn").disabled = isLocked();
    spinSpeedSelect.disabled = isLocked();
    choiceTimeNumber.disabled = isLocked();
    choiceTimeUnit.disabled = isLocked();
    namesInput.disabled = isLocked();
    document.getElementById("undoBtn").disabled = isLocked() || teams.length === 0;
    document.getElementById("resetBtn").disabled = isLocked() || teams.length === 0;
    document.getElementById("copyBtn").disabled = teams.length === 0 && remaining.length === 0;
    oddNote.hidden = remaining.length < 2 || remaining.length % 2 === 0;

    picker.parentElement.classList.toggle("is-picking", picking || resolving);
    if (picking || resolving) hubLabel.textContent = String(Math.max(0, Math.ceil((pickDeadline - Date.now()) / 1000)));
    else if (spinning) hubLabel.textContent = "···";
    else hubLabel.textContent = "GIRAR";

    const n = remaining.length;
    countLabel.textContent = n === 1 ? "1 participante" : `${n} participantes`;
  }

  function renderTeams() {
    const rows = [];
    if (teams.length === 0 && !(remaining.length === 1)) {
      rows.push('<tr><td colspan="3" class="empty">Todavía no hay dúos. Gira la ruleta para empezar.</td></tr>');
    }
    teams.forEach((team, index) => {
      const fresh = justAdded && index === teams.length - 1 ? " is-new" : "";
      const how = team.auto
        ? '<span class="tag auto">Al azar</span>'
        : '<span class="tag">Elegido</span>';
      rows.push(
        `<tr class="${fresh.trim()}">` +
          `<td>${index + 1}</td>` +
          `<td><div class="duo"><span>${escapeHtml(team.a)}</span><span class="x">x</span><span>${escapeHtml(team.b)}</span></div></td>` +
          `<td>${how}</td>` +
        "</tr>"
      );
    });
    if (!spinning && !picking && remaining.length === 1 && teams.length > 0) {
      rows.push(
        `<tr class="solo"><td>—</td><td>${escapeHtml(remaining[0].name)}</td><td>Sin pareja</td></tr>`
      );
    }
    teamsBody.innerHTML = rows.join("");
    justAdded = false;

    const pending = remaining.length;
    if (teams.length === 0) summary.textContent = "Los dúos aparecen aquí";
    else if (pending >= 2) summary.textContent = `${teams.length} ${teams.length === 1 ? "dúo" : "dúos"} · quedan ${pending} en la ruleta`;
    else if (pending === 1) summary.textContent = `${teams.length} ${teams.length === 1 ? "dúo" : "dúos"} · 1 sin pareja`;
    else summary.textContent = `Draft terminado · ${teams.length} ${teams.length === 1 ? "dúo" : "dúos"}`;
  }

  function escapeHtml(value) {
    return value
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function refresh(options = {}) {
    if (options.write) writeTextarea();
    renderTeams();
    renderControls();
    draw();
    save();
  }

  function save() {
    try {
      const pick = picking
        ? { captainIndex, deadline: pickDeadline }
        : null;
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        entries: remaining.map((person) => person.name),
        teams,
        rotation,
        soundOn,
        spinSpeed,
        choiceTimeSeconds: pickMs / 1000,
        choiceTimeValue,
        choiceTimeUnit: choiceTimeUnitValue,
        pick
      }));
    } catch (error) {
      /* El draft sigue funcionando si el navegador bloquea el almacenamiento. */
    }
  }

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const data = JSON.parse(raw);
      if (Array.isArray(data.entries)) remaining = data.entries.filter(Boolean).map((name) => ({ name: String(name) }));
      if (Array.isArray(data.teams)) {
        teams = data.teams.filter((team) => team && team.a && team.b).map((team) => ({
          a: String(team.a),
          b: String(team.b),
          auto: Boolean(team.auto)
        }));
      }
      if (typeof data.rotation === "number") rotation = data.rotation;
      if (typeof data.soundOn === "boolean") soundOn = data.soundOn;
      if (Object.hasOwn(SPIN_SPEEDS, data.spinSpeed)) spinSpeed = data.spinSpeed;
      if (Number.isFinite(data.choiceTimeValue) && data.choiceTimeValue > 0 &&
          ["seconds", "minutes", "hours"].includes(data.choiceTimeUnit)) {
        choiceTimeValue = data.choiceTimeValue;
        choiceTimeUnitValue = data.choiceTimeUnit;
        pickMs = choiceTimeValue * unitToMs(choiceTimeUnitValue);
      } else if (Number.isFinite(data.choiceTimeSeconds) && data.choiceTimeSeconds > 0) {
        pickMs = data.choiceTimeSeconds * 1000;
        const derived = deriveChoiceTime(pickMs);
        choiceTimeValue = derived.value;
        choiceTimeUnitValue = derived.unit;
      }
      return data.pick || null;
    } catch (error) {
      return null;
    }
  }

  function updateSoundButton() {
    soundBtn.textContent = soundOn ? "Con sonido" : "Sin sonido";
    soundBtn.setAttribute("aria-pressed", soundOn ? "true" : "false");
  }

  function updateChoiceTimeText() {
    const label = formatChoiceTime(choiceTimeValue, choiceTimeUnitValue);
    choiceTimeStep.textContent = `Esa persona elige en ${label}.`;
    choiceTimeFooter.textContent = label;
    timerNumber.textContent = String(Math.ceil(pickMs / 1000));
  }

  function unitToMs(unit) {
    if (unit === "minutes") return 60 * 1000;
    if (unit === "hours") return 60 * 60 * 1000;
    return 1000;
  }

  function deriveChoiceTime(ms) {
    if (ms % (60 * 60 * 1000) === 0) {
      return { value: ms / (60 * 60 * 1000), unit: "hours" };
    }
    if (ms % (60 * 1000) === 0) {
      return { value: ms / (60 * 1000), unit: "minutes" };
    }
    return { value: ms / 1000, unit: "seconds" };
  }

  function formatChoiceTime(value, unit) {
    const labels = {
      seconds: value === 1 ? "segundo" : "segundos",
      minutes: value === 1 ? "minuto" : "minutos",
      hours: value === 1 ? "hora" : "horas"
    };
    return `${value} ${labels[unit]}`;
  }

  function applyChoiceTime() {
    const value = Number(choiceTimeNumber.value);
    if (!Number.isFinite(value) || value < 1) return;
    choiceTimeValue = Math.min(999, Math.floor(value));
    choiceTimeUnitValue = choiceTimeUnit.value;
    pickMs = choiceTimeValue * unitToMs(choiceTimeUnitValue);
    choiceTimeNumber.value = String(choiceTimeValue);
    updateChoiceTimeText();
    save();
  }

  function spin() {
    if (isLocked() || remaining.length < 2) {
      if (!isLocked() && remaining.length < 2) {
        setStatus("Hacen falta al menos 2 participantes en la ruleta.");
      }
      return;
    }
    ensureAudio();
    const count = remaining.length;
    const target = randInt(count);
    const within = 0.18 + (randInt(1000) / 1000) * 0.64;
    const from = rotation;
    const to = rotationToLand(from, target, count, within);
    const baseDuration = SPIN_SPEEDS[spinSpeed];
    const duration = reduceMotion ? 280 : baseDuration + randInt(900);
    const start = performance.now();
    spinning = true;
    highlightIndex = -1;
    hoverIndex = -1;
    lastTickIndex = -1;
    setStatus("Girando…");
    renderControls();
    document.title = "Girando… — " + BASE_TITLE;

    function frame(now) {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - (1 - t) ** 3;
      rotation = from + (to - from) * eased;
      maybeTick(rotation, now);
      draw();
      if (t < 1) {
        requestAnimationFrame(frame);
        return;
      }
      rotation = normalize(to);
      spinning = false;
      const landed = indexAtRotation(rotation, remaining.length);
      highlightIndex = landed;
      draw();
      tone(660, 0.08, 0.04);
      setTimeout(() => tone(880, 0.12, 0.05), 90);
      setStatus(`Salió ${remaining[landed].name}.`);
      document.title = BASE_TITLE;
      renderControls();
      window.setTimeout(() => openPicker(landed, pickMs), reduceMotion ? 0 : 420);
    }

    requestAnimationFrame(frame);
  }

  function openPicker(index, ms) {
    if (index < 0 || index >= remaining.length || remaining.length < 2) return;
    captainIndex = index;
    highlightIndex = index;
    picking = true;
    pickDeadline = Date.now() + ms;
    lastBeepSecond = 99;
    const captain = remaining[index];
    picker.hidden = false;
    pickerTitle.textContent = `${captain.name} elige compañero`;
    pickerHint.textContent = "Toca un nombre o su segmento en la ruleta. Si se acaba el tiempo, la página elige al azar.";
    choices.innerHTML = "";
    remaining.forEach((person, personIndex) => {
      if (personIndex === index) return;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "choice";
      button.innerHTML = `<span class="swatch" style="background:${person.color}"></span><span>${escapeHtml(person.name)}</span>`;
      button.addEventListener("click", () => resolvePick(personIndex, false));
      choices.appendChild(button);
    });
    setStatus(`${captain.name} tiene ${Math.ceil(ms / 1000)} segundos para elegir.`);
    renderTimer(ms);
    renderControls();
    draw();
    save();
    window.clearInterval(pickTimer);
    pickTimer = window.setInterval(tickPick, 80);
    tickPick();
  }

  function renderTimer(msLeft) {
    const safe = Math.max(0, msLeft);
    const seconds = Math.ceil(safe / 1000);
    const fraction = Math.max(0, Math.min(1, safe / pickMs));
    timerNumber.textContent = String(seconds);
    timerNumber.classList.toggle("urgent", seconds <= 5);
    timerBar.style.transform = `scaleX(${fraction})`;
    timerBar.style.background = seconds <= 5 ? "#ff6b6b" : seconds <= 8 ? "#f2c14e" : "#3ddc97";
    hubLabel.textContent = String(seconds);
    const captain = remaining[captainIndex];
    if (captain) document.title = `${seconds}s · ${captain.name} elige — ${BASE_TITLE}`;
    if (seconds !== lastBeepSecond && seconds > 0 && seconds <= 5) {
      lastBeepSecond = seconds;
      tone(720, 0.07, 0.04);
    }
  }

  function tickPick() {
    const left = pickDeadline - Date.now();
    renderTimer(left);
    if (left <= 0) {
      const options = [];
      for (let i = 0; i < remaining.length; i += 1) {
        if (i !== captainIndex) options.push(i);
      }
      resolvePick(options[randInt(options.length)], true);
    }
  }

  function resolvePick(index, auto) {
    if (!picking || resolving || index === captainIndex || index < 0 || index >= remaining.length) return;
    picking = false;
    resolving = true;
    window.clearInterval(pickTimer);
    hoverIndex = -1;
    const capIndex = captainIndex;
    const partnerIndex = index;
    const captain = remaining[capIndex];
    const partner = remaining[partnerIndex];
    const buttons = choices.querySelectorAll("button");
    buttons.forEach((button) => {
      button.disabled = true;
    });
    const chosen = [...remaining.keys()].filter((i) => i !== capIndex).indexOf(partnerIndex);
    if (buttons[chosen]) buttons[chosen].classList.add("picked");
    pickerHint.textContent = auto
      ? `Tiempo agotado. La página eligió a ${partner.name}.`
      : `${captain.name} eligió a ${partner.name}.`;
    tone(auto ? 420 : 740, 0.14, 0.05);

    renderControls();
    window.setTimeout(() => {
      const pair = { a: captain.name, b: partner.name, auto };
      const hi = Math.max(capIndex, partnerIndex);
      const lo = Math.min(capIndex, partnerIndex);
      remaining.splice(hi, 1);
      remaining.splice(lo, 1);
      teams.push(pair);
      justAdded = true;
      resolving = false;
      captainIndex = -1;
      highlightIndex = -1;
      picker.hidden = true;
      document.title = BASE_TITLE;
      setStatus(auto
        ? `Al azar: ${pair.a} x ${pair.b}`
        : `${pair.a} x ${pair.b}`);
      if (remaining.length >= 2) {
        setStatus(`${pair.a} x ${pair.b}. Gira de nuevo.`);
      } else if (remaining.length === 1) {
        setStatus(`Draft terminado. ${remaining[0].name} quedó sin pareja.`);
      } else {
        setStatus("Draft terminado.");
      }
      refresh({ write: true });
      const fresh = teamsBody.querySelector(".is-new");
      if (fresh) fresh.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "nearest" });
    }, reduceMotion ? 0 : 700);
  }

  function indexFromEvent(event) {
    if (remaining.length === 0) return -1;
    const rect = canvas.getBoundingClientRect();
    const x = event.clientX - rect.left - rect.width / 2;
    const y = event.clientY - rect.top - rect.height / 2;
    const dist = Math.hypot(x, y);
    const radius = rect.width / 2 - 8;
    const hubRadius = rect.width * 0.115;
    if (dist > radius || dist < hubRadius) return -1;
    const screen = normalize(Math.atan2(y, x));
    const local = normalize(screen - rotation);
    const slice = TAU / remaining.length;
    return Math.floor(local / slice) % remaining.length;
  }

  function shuffle() {
    if (isLocked() || remaining.length < 2) return;
    for (let i = remaining.length - 1; i > 0; i -= 1) {
      const j = randInt(i + 1);
      const swap = remaining[i];
      remaining[i] = remaining[j];
      remaining[j] = swap;
    }
    highlightIndex = -1;
    setStatus("Lista mezclada.");
    refresh({ write: true });
  }

  function sortNames() {
    if (isLocked() || remaining.length < 2) return;
    remaining.sort((a, b) => a.name.localeCompare(b.name, "es", { sensitivity: "base" }));
    highlightIndex = -1;
    setStatus("Lista ordenada.");
    refresh({ write: true });
  }

  function clearAll() {
    if (isLocked()) return;
    if (remaining.length === 0 && teams.length === 0) return;
    const ok = window.confirm("¿Borrar participantes y equipos?");
    if (!ok) return;
    remaining = [];
    teams = [];
    highlightIndex = -1;
    setStatus("Lista vacía.");
    refresh({ write: true });
  }

  function undo() {
    if (isLocked() || teams.length === 0) return;
    const team = teams.pop();
    remaining.push({ name: team.a }, { name: team.b });
    highlightIndex = -1;
    setStatus(`Volvieron a la ruleta: ${team.a} y ${team.b}.`);
    refresh({ write: true });
  }

  function resetDraft() {
    if (isLocked() || teams.length === 0) return;
    const ok = window.confirm("¿Reiniciar el draft? Los equipos se deshacen y todos vuelven a la ruleta.");
    if (!ok) return;
    teams.forEach((team) => {
      remaining.push({ name: team.a }, { name: team.b });
    });
    teams = [];
    highlightIndex = -1;
    setStatus("Draft reiniciado. Todos están en la ruleta.");
    refresh({ write: true });
  }

  function copyResults() {
    const lines = teams.map((team, index) => `${index + 1}. ${team.a} x ${team.b}`);
    if (!spinning && !picking && remaining.length === 1 && teams.length > 0) {
      lines.push(`Sin pareja: ${remaining[0].name}`);
    }
    const text = lines.join("\n");
    if (!text) return;
    const done = () => {
      const button = document.getElementById("copyBtn");
      const previous = button.textContent;
      button.textContent = "Copiado";
      window.setTimeout(() => {
        button.textContent = previous;
      }, 1400);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
    } else {
      fallbackCopy(text, done);
    }
  }

  function fallbackCopy(text, done) {
    const area = document.createElement("textarea");
    area.value = text;
    document.body.appendChild(area);
    area.select();
    document.execCommand("copy");
    area.remove();
    done();
  }

  function onInput() {
    if (syncing || isLocked()) return;
    remaining = parseNames(namesInput.value);
    highlightIndex = -1;
    if (remaining.length >= 2) setStatus("Clic en la ruleta o Ctrl+Enter para girar.");
    else if (remaining.length === 0) setStatus("Escribe los participantes, uno por línea.");
    else setStatus("Agrega al menos un participante más.");
    refresh();
  }

  function onPaste(event) {
    const text = event.clipboardData && event.clipboardData.getData("text");
    if (!text || (!text.includes(",") && !text.includes(";"))) return;
    event.preventDefault();
    const normalized = text
      .split(/\n/)
      .flatMap((line) => line.split(/[,;]/))
      .map((part) => part.trim())
      .filter(Boolean)
      .join("\n");
    const start = namesInput.selectionStart;
    const end = namesInput.selectionEnd;
    namesInput.setRangeText(normalized, start, end, "end");
    onInput();
  }

  namesInput.addEventListener("input", onInput);
  namesInput.addEventListener("paste", onPaste);
  spinSpeedSelect.addEventListener("change", () => {
    spinSpeed = spinSpeedSelect.value;
    save();
  });
  choiceTimeNumber.addEventListener("input", applyChoiceTime);
  choiceTimeNumber.addEventListener("change", () => {
    if (!choiceTimeNumber.value || Number(choiceTimeNumber.value) < 1) {
      choiceTimeNumber.value = "1";
    }
    applyChoiceTime();
  });
  choiceTimeUnit.addEventListener("change", applyChoiceTime);
  hub.addEventListener("click", spin);
  canvas.addEventListener("click", (event) => {
    if (resolving) return;
    if (picking) {
      const index = indexFromEvent(event);
      if (index === captainIndex) {
        setStatus("Elige a otra persona de la ruleta.");
        return;
      }
      if (index >= 0) resolvePick(index, false);
      return;
    }
    spin();
  });
  canvas.addEventListener("mousemove", (event) => {
    if (!picking) {
      if (hoverIndex !== -1) {
        hoverIndex = -1;
        draw();
      }
      return;
    }
    const index = indexFromEvent(event);
    const next = index === captainIndex ? -1 : index;
    if (next !== hoverIndex) {
      hoverIndex = next;
      draw();
    }
  });
  canvas.addEventListener("mouseleave", () => {
    if (hoverIndex !== -1) {
      hoverIndex = -1;
      draw();
    }
  });

  document.getElementById("spinSide").addEventListener("click", spin);
  document.getElementById("shuffleBtn").addEventListener("click", shuffle);
  document.getElementById("sortBtn").addEventListener("click", sortNames);
  document.getElementById("clearBtn").addEventListener("click", clearAll);
  document.getElementById("undoBtn").addEventListener("click", undo);
  document.getElementById("resetBtn").addEventListener("click", resetDraft);
  document.getElementById("copyBtn").addEventListener("click", copyResults);
  soundBtn.addEventListener("click", () => {
    soundOn = !soundOn;
    updateSoundButton();
    if (soundOn) tone(660, 0.08, 0.04);
    save();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      spin();
    }
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") save();
  });

  const pendingPick = load();
  updateSoundButton();
  spinSpeedSelect.value = spinSpeed;
  choiceTimeNumber.value = String(choiceTimeValue);
  choiceTimeUnit.value = choiceTimeUnitValue;
  updateChoiceTimeText();
  writeTextarea();
  if (remaining.length >= 2) setStatus("Clic en la ruleta o Ctrl+Enter para girar.");
  renderTeams();
  renderControls();

  function layout() {
    resizeCanvas();
    draw();
  }
  layout();
  if (window.ResizeObserver) new ResizeObserver(layout).observe(wrap);
  else window.addEventListener("resize", layout);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(draw);

  if (pendingPick && Number.isInteger(pendingPick.captainIndex)) {
    const left = pendingPick.deadline - Date.now();
    if (pendingPick.captainIndex < remaining.length && remaining.length >= 2) {
      openPicker(pendingPick.captainIndex, Math.max(0, left));
    }
  }
})();
