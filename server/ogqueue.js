const path = require('path');
const { Worker } = require('worker_threads');
const { roomCode } = require('./og');

const CACHE_LIMIT = 32;
const QUEUE_LIMIT = 32;

const cache = new Map();
const queue = [];
const pending = new Map();
let worker;
let busy = false;
let nextId = 1;

const remember = (code, png) => {
  cache.set(code, png);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
};

const cached = (code) => {
  const hit = cache.get(code);
  if (!hit) return null;
  cache.delete(code);
  cache.set(code, hit);
  return hit;
};

const pump = () => {
  if (busy || !queue.length) return;
  if (!worker) {
    worker = new Worker(path.join(__dirname, 'og-worker.js'));
    worker.on('message', ({ id, png, error }) => {
      const job = pending.get(id);
      pending.delete(id);
      busy = false;
      if (job) {
        if (error) job.reject(new Error(error));
        else {
          const buffer = Buffer.from(png);
          remember(job.code, buffer);
          job.resolve(buffer);
        }
      }
      pump();
    });
    worker.on('error', (err) => {
      busy = false;
      for (const job of pending.values()) job.reject(err);
      for (const job of queue.splice(0)) job.reject(err);
      pending.clear();
      worker = null;
    });
  }
  const job = queue.shift();
  busy = true;
  pending.set(job.id, job);
  worker.postMessage({ id: job.id, code: job.code });
};

const renderRoomPngQueued = (value) => {
  const code = roomCode(value);
  if (!code) return Promise.reject(new Error('Invalid room code'));
  const hit = cached(code);
  if (hit) return Promise.resolve(hit);
  if (queue.length >= QUEUE_LIMIT) {
    const err = new Error('OG renderer busy');
    err.statusCode = 503;
    return Promise.reject(err);
  }
  return new Promise((resolve, reject) => {
    queue.push({ id: nextId++, code, resolve, reject });
    pump();
  });
};

module.exports = { renderRoomPngQueued };
