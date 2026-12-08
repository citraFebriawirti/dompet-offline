// Supabase palsu untuk E2E: auth tetap login sebagai user uji; database diteruskan ke PGlite lewat page.exposeFunction.
(function () {
  const U = { id: '__UID__', email: 'a@example.com' };
  const session = { user: U, access_token: 'fake' };
  const loggedOut = () => localStorage.getItem('fake.loggedOut') === '1';
  function query(table) {
    const st = { table, op: 'select', gte: null, from: 0, to: 999 };
    const b = {
      select() { return b; }, order() { return b; },
      range(a, c) { st.from = a; st.to = c; return b; },
      gte(col, v) { st.gte = v; return b; },
      eq(col, v) { st.eq = v; return b; },
      upsert(o) { st.op = 'upsert'; st.obj = o; return b; },
      update(o) { st.op = 'update'; st.obj = o; return b; },
      then(res, rej) { return window.__pgQuery(JSON.stringify(st)).then(JSON.parse).then(res, rej); },
    };
    return b;
  }
  window.supabase = {
    createClient() {
      if (!loggedOut()) localStorage.setItem('pf-auth', '1');
      return {
        auth: {
          getSession: async () => ({ data: { session: loggedOut() ? null : session }, error: null }),
          getUser: async () => (loggedOut() ? { data: { user: null }, error: { status: 401, message: 'no' } } : { data: { user: U }, error: null }),
          signInWithPassword: async () => { await new Promise(r => setTimeout(r, 500)); localStorage.removeItem('fake.loggedOut'); localStorage.setItem('pf-auth', '1'); return { data: { user: U, session }, error: null }; },
          signUp: async () => ({ data: { user: U, session: null }, error: null }),
          resetPasswordForEmail: async () => ({ error: null }),
          resend: async () => { window.__resent = (window.__resent || 0) + 1; return { error: null }; },
          updateUser: async () => ({ error: null }),
          signOut: async () => { localStorage.setItem('fake.loggedOut', '1'); return { error: null }; },
          onAuthStateChange() {},
        },
        rpc: async (name, params) => {
          const r = JSON.parse(await window.__pgRpc(JSON.stringify(params)));
          if (window.__failAfterCommit) { window.__failAfterCommit = false; throw new TypeError('Failed to fetch'); }
          return r;
        },
        from: query,
        storage: { from: () => ({ upload: async () => ({ data: {}, error: null }), createSignedUrl: async () => ({ data: null }), remove: async () => ({}) }) },
        functions: {
          invoke: async (name, { body }) => ({
            data: { scan_job_id: null, result: {
              document_type: 'receipt', transaction_direction: 'expense', merchant: 'Toko Fake', counterparty: null,
              transaction_date: '2026-12-08', transaction_time: '10:15', currency: 'IDR', total_amount: 87500, tax_amount: null,
              fee_amount: null, payment_method: null, reference_number: 'FAKE-001', items: [{ name: 'Beras', quantity: 1, amount: 87500 }],
              suggested_category: body.categories.includes('Belanja') ? 'Belanja' : null, needs_user_review: true } },
            error: null,
          }),
        },
        channel() { const c = { on() { return c; }, subscribe(cb) { if (cb) cb('SUBSCRIBED'); return c; } }; return c; },
        removeChannel() {},
      };
    },
  };
})();
