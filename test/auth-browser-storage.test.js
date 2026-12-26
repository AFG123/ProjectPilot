const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createRequire } = require('node:module');
const { pathToFileURL } = require('node:url');

const client = path.resolve(__dirname, '../client');
const load = createRequire(path.join(client, 'package.json'));
const account = { email: 'fixture@example.invalid', isPaid: true };
const handoff = {
  pp_projects: JSON.stringify([{ name: 'Fixture project' }]),
  pp_profile: JSON.stringify({ targetRole: 'Frontend Developer' }),
  pp_generations_cache: '{}',
};

function storage(values) {
  const result = { ...values };
  Object.defineProperties(result, {
    getItem: { value: (key) => result[key] ?? null },
    setItem: { configurable: true, value: (key, value) => { result[key] = value; } },
    removeItem: { value: (key) => { delete result[key]; } },
  });
  return result;
}

test('auth storage cleanup and same-origin logout', async (t) => {
  const { createServer } = await import(pathToFileURL(load.resolve('vite')).href);
  const React = load('react');
  const { renderToString } = load('react-dom/server');
  const { MemoryRouter, Routes, Route } = load('react-router-dom');
  const server = await createServer({
    root: client, configFile: false, esbuild: { jsx: 'automatic' },
    server: { middlewareMode: true, ws: false },
    plugins: [{
      name: 'isolated-session-fixtures', enforce: 'pre',
      transform(code, id) {
        if (id.endsWith('/context/AuthContext.jsx')) {
          return code.replace(/import \{ useCallback, useEffect, useRef, useState \} from 'react';/,
            'const { useCallback, useEffect, useRef, useState } = globalThis.sessionTestHooks;');
        }
        if (id.endsWith('/pages/DeepDivePage.jsx')) {
          // Seed an already-authorized, already-rendered guide in the second tab.
          return code.replace('const [result, setResult] = useState(null);',
            'const [result, setResult] = useState({ plan: { common_mistakes: ["PRIVATE_PLAN_FIXTURE"] } });');
        }
      },
    }],
  });

  const names = ['window', 'sessionStorage', 'localStorage', 'fetch', 'sessionTestHooks'];
  const originals = Object.fromEntries(names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const queued = [];
  const channels = new Set();
  let logoutCalls = 0;
  let logoutStatus = 200;

  function tab({ local = storage({ pp_dd_old: 'legacy', keep: 'unchanged' }), session = storage(handoff), broadcast = true } = {}) {
    const slots = [];
    const effects = [];
    const listeners = new Set();
    let cursor = 0;
    const api = {
      local, session, listeners,
      activate() {
        globalThis.sessionStorage = session;
        globalThis.localStorage = local;
        globalThis.window = {
          addEventListener: (_, handler) => listeners.add(handler),
          removeEventListener: (_, handler) => listeners.delete(handler),
          BroadcastChannel: broadcast ? class {
            constructor() { channels.add(this); this.tab = api; }
            postMessage(data) {
              for (const other of channels) if (other !== this) queued.push(() => {
                other.tab.activate();
                other.onmessage({ data });
              });
            }
            close() { channels.delete(this); }
          } : undefined,
        };
        globalThis.fetch = async (url) => {
          if (url.endsWith('/logout')) {
            logoutCalls++;
            return new Response(JSON.stringify({ ok: logoutStatus === 200 }), { status: logoutStatus });
          }
          return new Response(JSON.stringify({ user: account }));
        };
      },
      render(Provider) {
        this.activate();
        cursor = 0;
        return Provider({}).props.value;
      },
      async mount(Provider) {
        this.render(Provider);
        for (const run of effects.splice(0)) run();
        await new Promise(setImmediate);
      },
    };
    api.hooks = {
      useState(initial) {
        const i = cursor++;
        if (!(i in slots)) slots[i] = initial;
        return [slots[i], (value) => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }];
      },
      useRef(initial) { return slots[cursor++] ??= { current: initial }; },
      useCallback(fn) { return fn; },
      useEffect(fn) { effects.push(fn); },
    };
    return api;
  }

  try {
    // Vite evaluates this import once. Each fixture renders with its own hook state.
    globalThis.sessionTestHooks = Object.fromEntries(['useState','useRef','useEffect','useCallback']
      .map((name) => [name, (...args) => globalThis.currentSessionTab.hooks[name](...args)]));
    const { AuthProvider } = await server.ssrLoadModule('/src/context/AuthContext.jsx');
    const { AuthContext } = await server.ssrLoadModule('/src/context/useAuth.js');
    const { default: DeepDive } = await server.ssrLoadModule('/src/pages/DeepDivePage.jsx');
    const render = (view) => { globalThis.currentSessionTab = view; return view.render(AuthProvider); };
    const mount = async (view) => { globalThis.currentSessionTab = view; await view.mount(AuthProvider); };
    const page = (context) => renderToString(React.createElement(MemoryRouter, { initialEntries: ['/project/0'] },
      React.createElement(AuthContext.Provider, { value: context },
        React.createElement(Routes, null, React.createElement(Route, { path: '/project/:index', element: React.createElement(DeepDive) })))));

    await t.test('startup purges legacy plans even when restoring a valid session', async () => {
      const view = tab({ broadcast: false });
      await mount(view);
      assert.equal(view.local.pp_dd_old, undefined);
      assert.equal(view.local.keep, 'unchanged');
      assert.equal(view.session.pp_projects, handoff.pp_projects);
      assert.equal(render(view).user.email, account.email);
    });

    await t.test('each storage API can fail independently', async () => {
      const unavailable = new Proxy({}, { ownKeys() { throw Error('storage unavailable'); }, get() { throw Error('storage unavailable'); } });
      const noLocal = tab({ local: unavailable, broadcast: false });
      await mount(noLocal);
      await render(noLocal).logout();
      assert.equal(noLocal.session.pp_generations_cache, undefined);
      assert.equal(noLocal.session.pp_projects, undefined);
      assert.equal(noLocal.session.pp_profile, undefined);
      const noSession = tab({ session: unavailable, broadcast: false });
      await mount(noSession);
      assert.equal(noSession.local.pp_dd_old, undefined);
    });

    await t.test('sign-in preserves the handoff and failed logout leaves it intact', async () => {
      const view = tab({ broadcast: false });
      await mount(view);
      await render(view).loginWithCredentials(account.email, 'fixture-password');
      assert.equal(view.session.pp_projects, handoff.pp_projects);
      assert.equal(view.session.pp_profile, handoff.pp_profile);
      logoutStatus = 503;
      try { await assert.rejects(render(view).logout()); } finally { logoutStatus = 200; }
      assert.equal(render(view).user.email, account.email);
      assert.equal(view.session.pp_projects, handoff.pp_projects);
    });

    await t.test('confirmed logout clears both tabs, hides the guide, and sends one API request', async () => {
      const first = tab(), second = tab();
      await mount(first);
      await mount(second);
      assert.match(page(render(second)), /PRIVATE_PLAN_FIXTURE/);
      const previousCalls = logoutCalls;
      await render(first).loginWithCredentials(account.email, 'fixture-password');
      assert.equal(queued.length, 0);
      await render(first).logout();
      assert.equal(queued.length, 1);
      queued.shift()();
      const signedOut = render(second);
      assert.equal(signedOut.user, null);
      assert.doesNotMatch(page(signedOut), /PRIVATE_PLAN_FIXTURE/);
      signedOut.setPaidUser(account);
      assert.equal(render(second).user, null);
      for (const view of [first, second]) for (const key of Object.keys(handoff)) {
        assert.equal(view.session[key], undefined);
      }
      assert.equal(logoutCalls, previousCalls + 1);
    });

    await t.test('storage fallback handles only logout events without posting another request', async () => {
      const first = tab({ broadcast: false }), second = tab({ broadcast: false });
      await mount(first);
      await mount(second);
      const before = logoutCalls;
      const events = [];
      Object.defineProperty(first.local, 'setItem', { value: (key, value) => events.push({ key, newValue: value }) });
      await render(first).logout();
      assert.equal(events.length, 1);
      second.activate();
      const [listener] = second.listeners;
      listener({ ...events[0], newValue: 'login' });
      assert.ok(render(second).user);
      listener(events[0]);
      assert.equal(render(second).user, null);
      assert.equal(second.session.pp_profile, undefined);
      assert.equal(logoutCalls, before + 1);
    });
  } finally {
    delete globalThis.currentSessionTab;
    for (const [name, descriptor] of Object.entries(originals)) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
    await server.close();
  }
});
