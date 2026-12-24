// One shared connection to the local helper. It closes when idle so nothing keeps running.
const HOST = 'com.savy.host';
let port = null, seq = 0, idle;
const waiting = new Map(), parts = new Map();

function settle(id, m) {
  const w = waiting.get(id);
  if (!w) return;
  waiting.delete(id); clearTimeout(w.timer);
  m.error ? w.reject(new Error(m.error)) : w.resolve(m.result);
  clearTimeout(idle);
  if (!waiting.size) idle = setTimeout(() => { port?.disconnect(); port = null; }, 15000);
}
function connect() {
  port = chrome.runtime.connectNative(HOST);
  const mine = port;
  port.onMessage.addListener(m => {
    if (m.chunk === undefined) return settle(m.id, m);
    const p = parts.get(m.id) || [];
    p[m.part] = Uint8Array.from(atob(m.chunk), c => c.charCodeAt(0));
    parts.set(m.id, p);
    if (m.part === m.of - 1) { parts.delete(m.id); new Blob(p).text().then(t => settle(m.id, JSON.parse(t))); }
  });
  port.onDisconnect.addListener(() => {
    const err = new Error(chrome.runtime.lastError?.message || mine.error?.message || 'The Savy helper stopped');
    err.offline = true;
    if (port === mine) port = null;
    for (const w of waiting.values()) { clearTimeout(w.timer); w.reject(err); }
    waiting.clear(); parts.clear();
  });
}
export function call(op, args = {}) {
  return new Promise((resolve, reject) => {
    clearTimeout(idle);
    if (!port) connect();
    const id = ++seq;
    const timer = setTimeout(() => settle(id, { error: 'The Savy helper took too long to answer' }), 45000);
    waiting.set(id, { resolve, reject, timer });
    port.postMessage({ id, op, args });
  });
}
