// The single page of the local web interface. Self-contained: the controller may have no
// Internet access, so no external scripts, fonts or styles.
#pragma once

#include <pgmspace.h>

static const char WEB_PAGE[] PROGMEM = R"HTML(<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Контроллер «Рефлекс»</title>
<style>
:root{--bg:#f4f5f7;--card:#fff;--text:#1d2330;--muted:#6b7280;--line:#e3e6eb;--accent:#2563eb;--ok:#15803d;--bad:#b91c1c;--warn:#b45309}
@media (prefers-color-scheme:dark){:root{--bg:#14171c;--card:#1d2128;--text:#e6e8ec;--muted:#9aa1ad;--line:#2d333d;--accent:#60a5fa;--ok:#4ade80;--bad:#f87171;--warn:#fbbf24}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:15px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
header{padding:16px;border-bottom:1px solid var(--line);background:var(--card)}
header h1{margin:0;font-size:18px}
header .sub{color:var(--muted);font-size:13px}
main{max-width:960px;margin:0 auto;padding:16px;display:grid;gap:16px}
section{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:16px}
section h2{margin:0 0 12px;font-size:16px}
h3{margin:16px 0 8px;font-size:14px;color:var(--muted);font-weight:600}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px}
.kv .k{color:var(--muted);font-size:12px}
.kv .v{font-weight:600}
.ok{color:var(--ok)}.bad{color:var(--bad)}.warn{color:var(--warn)}
.banner{border-radius:8px;padding:10px 12px;border:1px solid var(--warn);color:var(--warn)}
.badges{display:flex;flex-wrap:wrap;gap:6px}
.badge{border:1px solid var(--line);border-radius:999px;padding:2px 10px;font-size:13px}
.badge.ok{border-color:var(--ok)}.badge.bad{border-color:var(--bad)}
table{width:100%;border-collapse:collapse;font-size:14px}
th,td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--line);vertical-align:top}
th{color:var(--muted);font-weight:600;font-size:12px}
.scroll{overflow-x:auto}
label{display:block;font-size:13px;color:var(--muted);margin-bottom:4px}
input,select,textarea{width:100%;padding:8px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--text);font:inherit}
textarea{min-height:80px;font-family:ui-monospace,monospace;font-size:12px}
.check{display:flex;align-items:center;gap:8px;color:var(--text)}
.check input{width:auto}
button{padding:8px 14px;border:1px solid var(--accent);border-radius:6px;background:var(--accent);color:#fff;font:inherit;cursor:pointer}
button.secondary{background:transparent;color:var(--accent)}
button:disabled{opacity:.5;cursor:default}
.row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.msg{margin-top:8px;font-size:14px}
.hint{color:var(--muted);font-size:13px;margin:4px 0 0}
</style>
</head>
<body>
<header>
  <h1>Контроллер СКУД «Рефлекс»</h1>
  <div class="sub" id="ident">—</div>
</header>
<main>
  <div class="banner" id="pwBanner" hidden>Установлен заводской пароль. Смените его в разделе «Пароль администратора».</div>
  <div class="banner" id="rtcBanner" hidden>Время не установлено: карты с расписанием не пройдут. Нажмите «Взять время с этого компьютера».</div>

  <section>
    <h2>Состояние</h2>
    <div class="grid">
      <div class="kv"><div class="k">Время на контроллере</div><div class="v" id="stTime">—</div></div>
      <div class="kv"><div class="k">Связь с сервером</div><div class="v" id="stNet">—</div></div>
      <div class="kv"><div class="k">Карт в базе</div><div class="v" id="stCards">—</div></div>
      <div class="kv"><div class="k">Не отправлено событий</div><div class="v" id="stPending">—</div></div>
      <div class="kv"><div class="k">Работает без перезагрузки</div><div class="v" id="stUptime">—</div></div>
    </div>
    <h3>Модули</h3>
    <div class="badges" id="stModules"></div>
    <div class="row" style="margin-top:12px">
      <button class="secondary" id="btnTime">Взять время с этого компьютера</button>
      <span class="msg" id="timeMsg"></span>
    </div>
  </section>

  <section>
    <h2>Двери</h2>
    <div class="scroll"><table>
      <thead><tr><th>Дверь</th><th>Состояние</th><th></th></tr></thead>
      <tbody id="doorsBody"></tbody>
    </table></div>
    <p class="hint">«Открыть» отпускает замок на время открытия этой двери и записывается в журнал.</p>
  </section>

  <section>
    <h2>Последние события</h2>
    <div class="scroll"><table>
      <thead><tr><th>№</th><th>Время</th><th>Дверь</th><th>Событие</th><th>Карта</th></tr></thead>
      <tbody id="eventsBody"></tbody>
    </table></div>
    <p class="hint">Поднесите карту к считывателю: её номер появится здесь. Этот номер вносится в базу на сервере.</p>
  </section>

  <section>
    <h2>Настройки</h2>
    <form id="settingsForm" autocomplete="off">
      <h3>Сеть контроллера</h3>
      <div class="grid">
        <div><label for="ip">IP-адрес</label><input id="ip" required></div>
        <div><label for="subnet">Маска подсети</label><input id="subnet" required></div>
        <div><label for="gateway">Шлюз</label><input id="gateway" placeholder="нет"></div>
        <div><label for="dns">DNS</label><input id="dns" placeholder="нет"></div>
      </div>

      <h3>Сервер (MQTT)</h3>
      <div class="grid">
        <div><label for="mqttHost">Адрес сервера</label><input id="mqttHost" placeholder="не задан — работа без сервера"></div>
        <div><label for="mqttPort">Порт</label><input id="mqttPort" type="number" min="1" max="65535"></div>
        <div><label for="controllerId">Идентификатор контроллера</label><input id="controllerId" required pattern="[A-Za-z0-9_\-]+"></div>
        <div><label for="mqttUser">Логин</label><input id="mqttUser"></div>
        <div><label for="mqttPass">Пароль</label><input id="mqttPass" type="password" placeholder="не менять"></div>
        <div><label>&nbsp;</label><label class="check"><input type="checkbox" id="mqttTls"> Шифрование TLS</label></div>
      </div>
      <div style="margin-top:12px">
        <label for="ca">Сертификат центра сертификации для TLS (PEM)</label>
        <textarea id="ca" placeholder="-----BEGIN CERTIFICATE-----"></textarea>
        <p class="hint" id="caHint"></p>
      </div>

      <h3>Время</h3>
      <div class="grid">
        <div><label for="tz">Часовой пояс</label><select id="tz"></select></div>
        <div><label for="ntp">NTP-сервер</label><input id="ntp" placeholder="не задан"></div>
      </div>

      <h3>Двери</h3>
      <div class="scroll"><table>
        <thead><tr><th>Дверь</th><th>Открывать на, с</th><th>Тревога «не закрыта» через, с</th><th>Геркон</th><th>Кнопка выхода</th></tr></thead>
        <tbody id="doorSettings"></tbody>
      </table></div>
      <div class="grid" style="margin-top:12px">
        <div><label for="contactClosedLow">Геркон при закрытой двери</label>
          <select id="contactClosedLow"><option value="1">замкнут на GND</option><option value="0">разомкнут</option></select></div>
        <div><label>&nbsp;</label><label class="check"><input type="checkbox" id="relockOnClose"> Запирать сразу, как только дверь закрылась</label></div>
      </div>
      <p class="hint">Геркон не подключён — снимите отметку, иначе контроллер будет считать дверь открытой.</p>

      <div class="row" style="margin-top:16px">
        <button type="submit" id="btnSave">Сохранить и перезагрузить</button>
        <span class="msg" id="saveMsg"></span>
      </div>
    </form>
  </section>

  <section>
    <h2>Пароль администратора</h2>
    <form id="pwForm" autocomplete="off">
      <div class="grid">
        <div><label for="pwCurrent">Текущий пароль</label><input id="pwCurrent" type="password" required></div>
        <div><label for="pwNew">Новый пароль</label><input id="pwNew" type="password" required minlength="6"></div>
        <div><label for="pwRepeat">Ещё раз</label><input id="pwRepeat" type="password" required minlength="6"></div>
      </div>
      <div class="row" style="margin-top:12px">
        <button type="submit">Сменить пароль</button>
        <span class="msg" id="pwMsg"></span>
      </div>
    </form>
  </section>

  <section>
    <h2>Обслуживание</h2>
    <div class="row">
      <button class="secondary" id="btnReboot">Перезагрузить контроллер</button>
      <span class="msg" id="rebootMsg"></span>
    </div>
    <p class="hint">Веб-интерфейс работает, только пока нет связи с сервером. Когда связь есть, контроллером управляет сервер.</p>
    <p class="hint">Забыли адрес или пароль: удерживайте кнопку BOOT на плате 10 секунд. Вернутся заводские настройки: адрес 192.168.0.115, пароль admin. Карты и журнал сохранятся.</p>
  </section>
</main>
<script>
"use strict";
const $ = (id) => document.getElementById(id);
const DOORS = 4;
const EVENT_NAMES = ["Проход", "Отказ", "Кнопка выхода", "ВЗЛОМ", "Не закрыта", "Открыта", "Закрыта", "Открыта удалённо", "Запуск контроллера"];
const DENY_REASONS = ["", "карта неизвестна", "нет доступа к двери", "вне расписания", "время не задано", "ошибка чтения карты"];
const NET_STATES = ["нет модуля W5500", "нет кабеля", "запуск сети", "сервер не задан", "нет связи", "на связи", "отправка журнала"];
const MODULES = [["rtc", "Часы DS3231"], ["inputs", "Входы PCF8574 0x20"], ["relays", "Реле PCF8574 0x21"], ["display", "Экран"], ["sd", "SD-карта"]];
let tzOffset = 180;

async function api(path, body) {
  const opts = body === undefined ? {} : {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body)};
  const res = await fetch(path, opts);
  let data = {};
  try { data = await res.json(); } catch (e) {}
  if (!res.ok || data.ok === false) throw new Error(data.error || ("Ошибка " + res.status));
  return data;
}

function show(el, text, cls) { el.textContent = text; el.className = "msg " + (cls || ""); }

function fmtTime(ts, valid) {
  if (!valid) return "не задано";
  const d = new Date((ts + tzOffset * 60) * 1000);
  const p = (n) => String(n).padStart(2, "0");
  return p(d.getUTCDate()) + "." + p(d.getUTCMonth() + 1) + "." + d.getUTCFullYear() + " " + p(d.getUTCHours()) + ":" + p(d.getUTCMinutes()) + ":" + p(d.getUTCSeconds());
}

function fmtUptime(s) {
  const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
  return (d ? d + " д " : "") + h + " ч " + m + " мин";
}

function cell(row, text, cls) { const td = row.insertCell(); td.textContent = text; if (cls) td.className = cls; return td; }

function renderStatus(st) {
  tzOffset = st.tz;
  $("ident").textContent = st.id + " · прошивка " + st.fw;
  $("pwBanner").hidden = !st.factoryPassword;
  $("rtcBanner").hidden = st.timeValid;
  $("stTime").textContent = fmtTime(st.time, st.timeValid);
  $("stTime").className = "v " + (st.timeValid ? "" : "bad");
  $("stNet").textContent = NET_STATES[st.net] || "—";
  $("stCards").textContent = st.cards;
  $("stPending").textContent = st.log.pending + (st.log.lost ? " (потеряно " + st.log.lost + ")" : "");
  $("stUptime").textContent = fmtUptime(st.uptime);

  const mods = $("stModules");
  mods.replaceChildren();
  for (const [key, name] of MODULES) {
    const b = document.createElement("span");
    b.className = "badge " + (st.modules[key] ? "ok" : "bad");
    b.textContent = (st.modules[key] ? "✓ " : "✗ ") + name;
    mods.appendChild(b);
  }

  const doors = $("doorsBody");
  doors.replaceChildren();
  st.doors.forEach((d, i) => {
    const row = doors.insertRow();
    cell(row, String(i + 1));
    let text = d.open ? "открыта" : "закрыта";
    if (d.unlocked) text += ", замок отпущен";
    if (d.alarm) text += ", ТРЕВОГА";
    cell(row, text, d.alarm ? "bad" : "");
    const btn = document.createElement("button");
    btn.className = "secondary";
    btn.textContent = "Открыть";
    btn.onclick = async () => {
      btn.disabled = true;
      try { await api("/api/open", {door: i + 1}); } catch (e) { alert(e.message); }
      setTimeout(() => { btn.disabled = false; }, 1000);
    };
    row.insertCell().appendChild(btn);
  });

  const events = $("eventsBody");
  events.replaceChildren();
  if (!st.events.length) {
    const row = events.insertRow();
    const td = cell(row, "Событий пока нет");
    td.colSpan = 5;
  }
  for (const e of st.events) {
    const row = events.insertRow();
    cell(row, String(e.id));
    cell(row, fmtTime(e.ts, e.tv));
    cell(row, e.door ? String(e.door) : "—");
    let name = EVENT_NAMES[e.type] || ("тип " + e.type);
    if (e.type === 1 && DENY_REASONS[e.reason]) name += ": " + DENY_REASONS[e.reason];
    if (e.type === 7) name += e.reason === 1 ? " (веб)" : " (сервер)";
    cell(row, name, e.type === 3 || e.type === 4 ? "bad" : (e.type === 1 ? "warn" : ""));
    cell(row, e.card || "");
  }
}

async function refresh() {
  try { renderStatus(await api("/api/status")); }
  catch (e) { $("stNet").textContent = "нет ответа от контроллера"; }
}

function fillTz() {
  const sel = $("tz");
  for (let h = -12; h <= 14; h++) {
    const o = document.createElement("option");
    o.value = String(h * 60);
    o.textContent = "UTC" + (h >= 0 ? "+" : "−") + Math.abs(h) + (h === 3 ? " (Москва)" : "");
    sel.appendChild(o);
  }
}

function doorSettingsRows(doors) {
  const body = $("doorSettings");
  body.replaceChildren();
  doors.forEach((d, i) => {
    const row = body.insertRow();
    cell(row, String(i + 1));
    const mk = (type, attrs) => { const inp = document.createElement("input"); inp.type = type; Object.assign(inp, attrs); row.insertCell().appendChild(inp); return inp; };
    mk("number", {id: "unlock" + i, min: "0.5", max: "120", step: "0.5", value: d.unlockMs / 1000, required: true});
    mk("number", {id: "otl" + i, min: "5", max: "3600", step: "1", value: d.openTooLongMs / 1000, required: true});
    mk("checkbox", {id: "contact" + i, checked: d.contact});
    mk("checkbox", {id: "button" + i, checked: d.button});
  });
}

async function loadSettings() {
  const s = await api("/api/settings");
  for (const k of ["ip", "subnet", "gateway", "dns", "mqttHost", "mqttPort", "controllerId", "mqttUser", "ntp"]) $(k).value = s[k];
  $("mqttTls").checked = s.mqttTls;
  $("mqttPass").placeholder = s.mqttPassSet ? "задан — оставьте пустым, чтобы не менять" : "не задан";
  $("caHint").textContent = s.caSet ? "Сертификат загружен. Оставьте поле пустым, чтобы не менять." : "Сертификат не загружен.";
  $("tz").value = String(s.tz);
  $("contactClosedLow").value = s.contactClosedLow ? "1" : "0";
  $("relockOnClose").checked = s.relockOnClose;
  doorSettingsRows(s.doors);
}

$("settingsForm").onsubmit = async (ev) => {
  ev.preventDefault();
  const body = {
    ip: $("ip").value.trim(), subnet: $("subnet").value.trim(), gateway: $("gateway").value.trim(), dns: $("dns").value.trim(),
    mqttHost: $("mqttHost").value.trim(), mqttPort: Number($("mqttPort").value), controllerId: $("controllerId").value.trim(),
    mqttUser: $("mqttUser").value, mqttPass: $("mqttPass").value, mqttTls: $("mqttTls").checked,
    ntp: $("ntp").value.trim(), tz: Number($("tz").value),
    contactClosedLow: $("contactClosedLow").value === "1", relockOnClose: $("relockOnClose").checked,
    doors: []
  };
  const ca = $("ca").value.trim();
  if (ca) body.ca = ca;
  for (let i = 0; i < DOORS; i++) {
    body.doors.push({
      unlockMs: Math.round(Number($("unlock" + i).value) * 1000),
      openTooLongMs: Math.round(Number($("otl" + i).value) * 1000),
      contact: $("contact" + i).checked, button: $("button" + i).checked
    });
  }
  const newUrl = "http://" + body.ip + "/";
  const moved = body.ip !== location.hostname;
  if (!confirm("Сохранить настройки? Контроллер перезагрузится, двери на несколько секунд будут заперты." + (moved ? "\n\nНовый адрес: " + newUrl : ""))) return;
  $("btnSave").disabled = true;
  try {
    await api("/api/settings", body);
    show($("saveMsg"), "Сохранено. Контроллер перезагружается…", "ok");
    setTimeout(() => { location.href = newUrl; }, 8000);
  } catch (e) {
    show($("saveMsg"), e.message, "bad");
    $("btnSave").disabled = false;
  }
};

$("btnTime").onclick = async () => {
  try {
    await api("/api/time", {ts: Math.floor(Date.now() / 1000)});
    show($("timeMsg"), "Время установлено", "ok");
    refresh();
  } catch (e) { show($("timeMsg"), e.message, "bad"); }
};

$("pwForm").onsubmit = async (ev) => {
  ev.preventDefault();
  if ($("pwNew").value !== $("pwRepeat").value) { show($("pwMsg"), "Пароли не совпадают", "bad"); return; }
  try {
    await api("/api/password", {current: $("pwCurrent").value, password: $("pwNew").value});
    show($("pwMsg"), "Пароль изменён. Браузер попросит войти заново.", "ok");
    $("pwForm").reset();
  } catch (e) { show($("pwMsg"), e.message, "bad"); }
};

$("btnReboot").onclick = async () => {
  if (!confirm("Перезагрузить контроллер? Двери на несколько секунд будут заперты.")) return;
  try {
    await api("/api/reboot", {});
    show($("rebootMsg"), "Перезагружается…", "ok");
    setTimeout(() => location.reload(), 8000);
  } catch (e) { show($("rebootMsg"), e.message, "bad"); }
};

fillTz();
loadSettings().catch((e) => show($("saveMsg"), "Не удалось загрузить настройки: " + e.message, "bad"));
refresh();
setInterval(refresh, 2000);
</script>
</body>
</html>
)HTML";
