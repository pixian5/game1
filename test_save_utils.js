/* v0.9.49：存档可靠性测试共用沙箱。每个用例一份独立 localStorage，避免相互污染。 */
const { runInSandbox, loadStoryESM } = require('./test_helper.js');

function createStorage(){
  const map = new Map();
  const storage = {
    quota: false,
    getItem(key){ return map.has(key) ? map.get(key) : null; },
    setItem(key, value){
      if(storage.quota){
        const err = new Error('quota exceeded');
        err.name = 'QuotaExceededError';
        throw err;
      }
      map.set(String(key), String(value));
    },
    removeItem(key){ map.delete(key); },
    clear(){ map.clear(); },
    key(index){ return [...map.keys()][index] ?? null; },
    get length(){ return map.size; },
    dump(){ return new Map(map); }
  };
  return storage;
}

async function makeEngine(){
  const story = await loadStoryESM();
  const localStorage = createStorage();
  const sandbox = {
    window: {},
    localStorage,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    console,
    Date,
    Math,
    Object,
    Array,
    String,
    Number,
    Boolean
  };
  sandbox.globalThis = sandbox;
  runInSandbox(sandbox);
  const { PhoneEngine } = sandbox.window;
  const engine = new PhoneEngine(story);
  engine.newGame();
  return { engine, storage: localStorage, PhoneEngine };
}

function readContainer(storage){
  const raw = storage.getItem('neon_phone_saves');
  return raw ? JSON.parse(raw) : {};
}

function writeContainer(storage, obj){
  storage.setItem('neon_phone_saves', JSON.stringify(obj));
}

module.exports = { makeEngine, readContainer, writeContainer, createStorage };
