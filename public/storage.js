import { clone, applyOps, id } from "./domain.js";
let db;
export async function openStore() {
  return (db ||= await new Promise((resolve, reject) => {
    const r = indexedDB.open("family-budget", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("records");
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  }));
}
export async function read(key) {
  const d = await openStore();
  return new Promise((resolve, reject) => {
    const r = d.transaction("records").objectStore("records").get(key);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
export async function write(key, value) {
  const d = await openStore();
  return new Promise((resolve, reject) => {
    const t = d.transaction("records", "readwrite");
    t.objectStore("records").put(value, key);
    t.oncomplete = resolve;
    t.onerror = () => reject(t.error);
  });
}
export class SyncStore {
  constructor(api, key, onChange) {
    this.api = api;
    this.key = key;
    this.onChange = onChange;
    this.busy = false;
    this.error = "";
    this.conflict = null;
    this.generation = 0;
  }
  async load(initial) {
    this.record = (await read(this.key)) || {
      base: initial,
      queue: [],
      syncedAt: null,
    };
    this.project();
    return this.state;
  }
  project() {
    this.state = clone(this.record.base);
    for (const item of this.record.queue)
      this.state = applyOps(this.state, item.ops, true);
    this.onChange?.();
  }
  async enqueue(ops) {
    if (!ops.length) return;
    if (!this.api) {
      this.record.base = applyOps(this.state, ops, true);
      this.record.queue = [];
    } else this.record.queue.push({ id: id(), ops });
    await write(this.key, this.record);
    this.project();
    this.sync();
  }
  async sync() {
    if (this.busy || !this.api || !navigator.onLine || this.conflict) return;
    this.busy = true;
    this.error = "";
    this.onChange?.();
    const gen = this.generation;
    try {
      let remote = await this.api.rpc("get_budget");
      if (gen !== this.generation) return;
      while (this.record.queue.length) {
        const q = this.record.queue[0];
        remote = await this.api.rpc("apply_changes", {
          p_operation: q.id,
          p_ops: q.ops,
        });
        if (gen !== this.generation) return;
        this.record.base = remote.data;
        this.record.queue.shift();
        this.record.syncedAt = new Date().toISOString();
        await write(this.key, this.record);
      }
      this.record.base = remote.data;
      this.record.syncedAt = new Date().toISOString();
      await write(this.key, this.record);
      this.project();
    } catch (e) {
      if (gen !== this.generation) return;
      if (e.message.includes("CONFLICT")) this.conflict = true;
      else this.error = e.message;
    } finally {
      this.busy = false;
      this.onChange?.();
    }
  }
  async resolve(keep) {
    const remote = await this.api.rpc("get_budget");
    if (keep) {
      const all = [];
      for (const q of this.record.queue) all.push(...q.ops);
      let latest = remote.data;
      const rebased = [];
      for (const op of all) {
        const before =
          latest[op.collection].find((x) => x.id === op.id) || null;
        const r = { ...op, before };
        rebased.push(r);
        latest = applyOps(latest, [r], true);
      }
      this.record.queue = [{ id: id(), ops: rebased }];
    } else this.record.queue = [];
    this.record.base = remote.data;
    this.conflict = null;
    await write(this.key, this.record);
    this.project();
    await this.sync();
  }
  stop() {
    this.generation++;
    this.api = null;
    this.onChange = null;
  }
}
