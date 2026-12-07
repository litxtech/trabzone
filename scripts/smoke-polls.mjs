// Kullanıcı anketleri uçtan uca smoke testi (0409).
//
//   node scripts/smoke-polls.mjs
//
// İki geçici hesap açar; alice anket oluşturur/düzenler/yönetir, bob oy verir.
// Sahiplik, kilit kuralları ve silme akışı gerçek kullanıcı JWT'leriyle sınanır.
// Sonunda hesaplar silinir (anketler cascade ile gider).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const env = Object.fromEntries(
  readFileSync(join(root, '.env'), 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.includes('=') && !line.trim().startsWith('#'))
    .map((line) => {
      const index = line.indexOf('=');
      return [line.slice(0, index).trim(), line.slice(index + 1).trim()];
    }),
);

const url = env.EXPO_PUBLIC_SUPABASE_URL?.replace(/\/+$/, '');
const anon = env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const service = env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !anon || !service) {
  console.error('Missing Supabase environment variables.');
  process.exit(1);
}

let failures = 0;
const check = (name, condition, detail) => {
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!condition) failures += 1;
};

const request = async (path, { method = 'GET', token, body, key = anon } = {}) => {
  const response = await fetch(`${url}${path}`, {
    method,
    headers: {
      apikey: key,
      Authorization: `Bearer ${token ?? key}`,
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: response.status, ok: response.ok, data };
};

const rpc = (token, fn, args = {}) => request(`/rest/v1/rpc/${fn}`, { method: 'POST', token, body: args });

const stamp = Date.now().toString(36);
const accounts = {
  alice: { email: `poll.alice.${stamp}@example.com`, password: `Al!ce-${stamp}-Pass9` },
  bob: { email: `poll.bob.${stamp}@example.com`, password: `B0b-${stamp}-Pass99` },
};

const created = [];
const tokens = {};

const createUser = async (label) => {
  const account = accounts[label];
  const { status, data } = await request('/auth/v1/admin/users', {
    method: 'POST',
    token: service,
    key: service,
    body: { email: account.email, password: account.password, email_confirm: true },
  });
  if (status >= 300) {
    throw new Error(`admin create ${label} failed: ${JSON.stringify(data)}`);
  }
  created.push(data.id);

  const signIn = await request('/auth/v1/token?grant_type=password', {
    method: 'POST',
    body: { email: account.email, password: account.password },
  });
  if (!signIn.ok) {
    throw new Error(`sign in ${label} failed`);
  }
  tokens[label] = signIn.data.access_token;

  const profile = await rpc(tokens[label], 'complete_registration', {
    p_username: `poll${label}${stamp}`.slice(0, 20),
    p_first_name: label === 'alice' ? 'Ayşe' : 'Burak',
    p_last_name: 'Test',
  });
  if (!profile.ok) {
    throw new Error(`complete_registration ${label} failed: ${JSON.stringify(profile.data)}`);
  }
};

const cleanup = async () => {
  for (const id of created) {
    await request(`/auth/v1/admin/users/${id}`, { method: 'DELETE', token: service, key: service });
  }
};

const main = async () => {
  await createUser('alice');
  await createUser('bob');

  // 1) Normal kullanıcı anket oluşturabilir.
  const created1 = await rpc(tokens.alice, 'poll_create', {
    p_question: 'Hafta sonu nereye gidelim?',
    p_options: ['Uzungöl', 'Sümela', 'Sahil'],
    p_results_visibility: 'always',
    p_status: 'active',
  });
  check('user can create poll', created1.ok && Boolean(created1.data?.id), JSON.stringify(created1.data));
  const pollId = created1.data?.id;
  const optionA = created1.data?.options?.[0]?.id;
  const optionB = created1.data?.options?.[1]?.id;
  check('is_mine for owner', created1.data?.is_mine === true);

  // 2) Sahip olmayan yönetemez / oy veren listesini göremez.
  const bobPause = await rpc(tokens.bob, 'poll_admin_action', { p_poll: pollId, p_action: 'pause' });
  check('non-owner cannot pause', !bobPause.ok);
  const bobVoters = await rpc(tokens.bob, 'poll_voters', { p_poll: pollId });
  check('non-owner cannot list voters', !bobVoters.ok);
  const bobUpdate = await rpc(tokens.bob, 'poll_update', { p_poll: pollId, p_question: 'hack?' });
  check('non-owner cannot update', !bobUpdate.ok);

  // 3) Bob oy verir; sonuçlar 'always' olduğu için hemen görünür.
  const vote = await rpc(tokens.bob, 'poll_vote', { p_poll: pollId, p_option: optionA });
  check('vote works', vote.ok && vote.data?.total_votes === 1);

  // 4) Sahip istatistik + oy verenler listesini görür.
  const voters = await rpc(tokens.alice, 'poll_voters', { p_poll: pollId });
  check(
    'owner lists voters',
    voters.ok && voters.data?.total_votes === 1 && voters.data?.voters?.[0]?.option_label === 'Uzungöl',
    JSON.stringify(voters.data?.voters),
  );

  // 5) Oy varken seçenekler kilitli; soru hâlâ düzenlenebilir.
  const optLocked = await rpc(tokens.alice, 'poll_update', {
    p_poll: pollId,
    p_question: 'Hafta sonu nereye gidelim? (güncel)',
    p_options: ['A', 'B'],
  });
  check('options locked after votes', !optLocked.ok && JSON.stringify(optLocked.data).includes('options_locked'));
  const qUpdate = await rpc(tokens.alice, 'poll_update', {
    p_poll: pollId,
    p_question: 'Hafta sonu nereye gidelim? (güncel)',
  });
  check('owner updates question', qUpdate.ok && qUpdate.data?.question.endsWith('(güncel)'));

  // 6) Sahip duraklatır → oy alınmaz; yeniden başlatır → devam eder.
  await rpc(tokens.alice, 'poll_admin_action', { p_poll: pollId, p_action: 'pause' });
  const votePaused = await rpc(tokens.bob, 'poll_vote', { p_poll: pollId, p_option: optionB });
  check('paused poll rejects vote', !votePaused.ok);
  await rpc(tokens.alice, 'poll_admin_action', { p_poll: pollId, p_action: 'resume' });
  const voteAfterResume = await rpc(tokens.alice, 'poll_vote', { p_poll: pollId, p_option: optionB });
  check('vote works after resume', voteAfterResume.ok && voteAfterResume.data?.total_votes === 2);

  // 7) "Anketlerim" listesi ve tekil getirme.
  const mine = await rpc(tokens.alice, 'polls_mine_list', {});
  check('mine list contains poll', mine.ok && mine.data?.some?.((p) => p.id === pollId));
  const got = await rpc(tokens.bob, 'poll_get', { p_poll: pollId });
  check('poll_get returns poll to voter', got.ok && got.data?.id === pollId);

  // 8) Sahip aktifken de silebilir; sonra 404.
  const del = await rpc(tokens.alice, 'poll_admin_action', { p_poll: pollId, p_action: 'delete' });
  check('owner deletes active poll', del.ok && del.data?.deleted === true, JSON.stringify(del.data));
  const gone = await rpc(tokens.alice, 'poll_get', { p_poll: pollId });
  check('deleted poll returns null', gone.ok && gone.data === null);

  // 9) Taslak akışı: draft → activate.
  const draft = await rpc(tokens.alice, 'poll_create', {
    p_question: 'Taslak anket sorusu?',
    p_options: ['Evet', 'Hayır'],
    p_status: 'draft',
  });
  const act = await rpc(tokens.alice, 'poll_admin_action', { p_poll: draft.data.id, p_action: 'activate' });
  check('draft activates', act.ok && act.data?.status === 'active');

  // 10) Açık anket sınırı: 6. anket reddedilmeli.
  let last = null;
  for (let i = 0; i < 4; i += 1) {
    last = await rpc(tokens.alice, 'poll_create', { p_question: `Limit anketi ${i}?`, p_options: ['a', 'b'] });
  }
  const sixth = await rpc(tokens.alice, 'poll_create', { p_question: 'Limit anketi 5?', p_options: ['a', 'b'] });
  check('open poll limit enforced', !sixth.ok && JSON.stringify(sixth.data).includes('poll_limit_reached'));
};

main()
  .catch((error) => {
    console.error('smoke failed:', error);
    failures += 1;
  })
  .finally(async () => {
    await cleanup();
    console.log(failures === 0 ? 'All poll checks passed.' : `${failures} check(s) failed.`);
    process.exit(failures === 0 ? 0 : 1);
  });
