// Chrome native messaging host. Chrome starts it on demand and it exits when the port closes.
// Frames are a 4-byte length followed by JSON. Chrome caps host replies at 1 MB, so larger ones are split.
import * as db from './db.js';

const ops = {
  ping: () => ({ ok: true, version: 1, home: db.HOME }),
  save: a => db.save(a),
  asset_put: a => db.putAsset(a),
  asset_get: a => { const r = db.getAsset(a.id); return r && { mime: r.mime, data: r.data }; },
  search: a => db.search(a),
  get: a => db.get(a.id),
  find: a => db.findByUrl(a.url),
  update: a => db.update(a.id, a.patch),
  purge: a => db.purge(a),
  overview: () => db.overview(),
  resurface: () => db.resurface(),
  due: () => { db.purge(); return db.dueReminders(); },
  snapshot: a => db.snapshot(a.tabs),
  collections: () => db.collections(),
  collection: a => db.editCollection(a),
  import_links: a => db.importLinks(a),
  claim: a => db.claim(a),
  finish: a => db.finish(a),
  queue: () => db.queueStatus(),
  recap: () => db.recap(),
  snapshots: () => db.snapshots(),
  export: a => db.exportAll(a.format),
};

const PART = 600_000;
function frame(obj) {
  const body = Buffer.from(JSON.stringify(obj)), head = Buffer.alloc(4);
  head.writeUInt32LE(body.length);
  process.stdout.write(Buffer.concat([head, body]));
}
function reply(id, payload) {
  const json = Buffer.from(JSON.stringify(payload));
  if (json.length < PART) return frame({ id, ...payload });
  const of = Math.ceil(json.length / PART);
  for (let i = 0; i < of; i++) frame({ id, part: i, of, chunk: json.subarray(i * PART, (i + 1) * PART).toString('base64') });
}

let chunks = [], size = 0;
process.stdin.on('data', c => {
  chunks.push(c); size += c.length;
  while (size >= 4) {
    // Only join buffers once a whole frame has arrived, so large images stay cheap.
    if (chunks[0].length < 4) chunks = [Buffer.concat(chunks)];
    const len = chunks[0].readUInt32LE(0);
    if (size < 4 + len) return;
    const buf = Buffer.concat(chunks), rest = buf.subarray(4 + len);
    chunks = rest.length ? [rest] : []; size = rest.length;
    let msg = {};
    try {
      msg = JSON.parse(buf.subarray(4, 4 + len).toString());
      if (!Object.hasOwn(ops, msg.op)) throw new Error(`Unknown operation ${msg.op}`);
      reply(msg.id, { result: ops[msg.op](msg.args || {}) ?? null });
    } catch (e) { reply(msg.id, { error: e.message }); }
  }
});
process.stdin.on('end', () => { db.close(); });
