import { test, expect } from '@playwright/test';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// Row Level Security test against the Supabase test project.
//
// The other isolation tests check what the UI shows. This one talks to the database and to
// storage directly, as User A (signed in with the public key) and as a signed-out visitor, and
// checks that User B's rows and files cannot be read, changed, planted, or searched.
// Data is seeded with the service-role key, which bypasses RLS, and removed afterwards.

const DIMENSIONS = 768; // must match vector(768)
const runId = Date.now();
const PREFIX = `rls-isolation-${runId}`;
const BUCKET = 'documents';

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} must be set`);
  return value;
}

// A unit vector that only uses the first two dimensions.
function vector(x: number, y: number): number[] {
  const norm = Math.hypot(x, y);
  const values = new Array<number>(DIMENSIONS).fill(0);
  values[0] = x / norm;
  values[1] = y / norm;
  return values;
}

const clientOptions = { auth: { persistSession: false, autoRefreshToken: false } };

async function userIdByEmail(admin: SupabaseClient, email: string): Promise<string> {
  const { data, error } = await admin.auth.admin.listUsers({ perPage: 200 });
  if (error) throw new Error(`Failed to list users: ${error.message}`);
  const user = data.users.find((u) => u.email === email);
  if (!user) throw new Error(`Test user ${email} does not exist in the test project`);
  return user.id;
}

interface SeededDocument {
  id: string;
  path: string;
  title: string;
  chunkContent: string;
}

test.describe('Row Level Security: one user cannot reach another user’s data', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'Database test: run once');
  test.describe.configure({ mode: 'serial' });

  let admin: SupabaseClient; // service role: seeding and verification only
  let userA: SupabaseClient; // signed in as User A, public key
  let anon: SupabaseClient; // public key, not signed in
  let userAId: string;
  let userBId: string;
  let docA: SeededDocument;
  let docB: SeededDocument;
  const extraStoragePaths: string[] = [];

  async function seed(userId: string, label: string): Promise<SeededDocument> {
    const title = `${PREFIX}-${label}`;
    const path = `${userId}/${title}.txt`;
    const chunkContent = `${title}-chunk`;

    const upload = await admin.storage
      .from(BUCKET)
      .upload(path, Buffer.from(`content of ${title}`), { contentType: 'text/plain' });
    if (upload.error) throw upload.error;

    const { data: doc, error: docError } = await admin
      .from('documents')
      .insert({
        user_id: userId,
        title,
        file_path: path,
        raw_text: `content of ${title}`,
        status: 'completed',
      })
      .select()
      .single();
    if (docError) throw docError;

    const { error: chunkError } = await admin.from('document_chunks').insert({
      user_id: userId,
      document_id: doc.id,
      content: chunkContent,
      metadata: { fileName: `${title}.txt` },
      embedding: JSON.stringify(vector(1, 0)) as unknown as string,
    });
    if (chunkError) throw chunkError;

    return { id: doc.id, path, title, chunkContent };
  }

  test.beforeAll(async () => {
    const url = requireEnv('NEXT_PUBLIC_SUPABASE_URL');
    const anonKey = requireEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY');
    const serviceKey = requireEnv('SUPABASE_SERVICE_ROLE_KEY');
    const emailA = requireEnv('TEST_USER_EMAIL');
    const passwordA = requireEnv('TEST_USER_PASSWORD');
    const emailB = requireEnv('TEST_USER_B_EMAIL');

    admin = createClient(url, serviceKey, clientOptions);
    anon = createClient(url, anonKey, clientOptions);
    userA = createClient(url, anonKey, clientOptions);

    const { error } = await userA.auth.signInWithPassword({ email: emailA, password: passwordA });
    if (error) throw new Error(`User A could not sign in: ${error.message}`);

    userAId = await userIdByEmail(admin, emailA);
    userBId = await userIdByEmail(admin, emailB);
    docA = await seed(userAId, 'a');
    docB = await seed(userBId, 'b');
  });

  test.afterAll(async () => {
    if (!admin) return;

    // Also removes anything a failing test managed to create (for example a forged row).
    const { data: docs } = await admin.from('documents').select('id').like('title', `${PREFIX}-%`);
    const ids = (docs ?? []).map((d) => d.id as string);
    if (ids.length > 0) {
      await admin.from('document_chunks').delete().in('document_id', ids);
      await admin.from('documents').delete().in('id', ids);
    }
    const paths = [docA?.path, docB?.path, ...extraStoragePaths].filter((p): p is string =>
      Boolean(p)
    );
    if (paths.length > 0) await admin.storage.from(BUCKET).remove(paths);
  });

  test('control: User A can read and download their own data', async () => {
    // If this fails, the checks below would pass for the wrong reason (wrong table, bad sign-in).
    const docs = await userA.from('documents').select('id').eq('id', docA.id);
    expect(docs.error).toBeNull();
    expect(docs.data).toHaveLength(1);

    const chunks = await userA.from('document_chunks').select('id').eq('document_id', docA.id);
    expect(chunks.error).toBeNull();
    expect(chunks.data).toHaveLength(1);

    const file = await userA.storage.from(BUCKET).download(docA.path);
    expect(file.error).toBeNull();
    expect(file.data).not.toBeNull();
  });

  test('User A cannot read User B’s document or chunks', async () => {
    const docs = await userA.from('documents').select('id').eq('id', docB.id);
    expect(docs.error).toBeNull();
    expect(docs.data).toEqual([]);

    const chunks = await userA.from('document_chunks').select('id').eq('document_id', docB.id);
    expect(chunks.error).toBeNull();
    expect(chunks.data).toEqual([]);
  });

  test('a broad query as User A returns only User A’s rows', async () => {
    const { data, error } = await userA
      .from('documents')
      .select('id, user_id')
      .like('title', `${PREFIX}-%`);

    expect(error).toBeNull();
    expect((data ?? []).map((row) => row.id)).toEqual([docA.id]);
    expect((data ?? []).every((row) => row.user_id === userAId)).toBe(true);
  });

  test('User A cannot change or delete User B’s rows', async () => {
    await userA
      .from('documents')
      .update({ title: `${PREFIX}-hijacked` })
      .eq('id', docB.id);
    await userA.from('documents').delete().eq('id', docB.id);
    await userA.from('document_chunks').delete().eq('document_id', docB.id);

    // Verify with the service role, which sees everything.
    const doc = await admin.from('documents').select('title').eq('id', docB.id).single();
    expect(doc.error).toBeNull();
    expect(doc.data?.title).toBe(docB.title);

    const chunks = await admin.from('document_chunks').select('id').eq('document_id', docB.id);
    expect(chunks.data).toHaveLength(1);
  });

  test('User A cannot create a document owned by User B', async () => {
    const { error } = await userA.from('documents').insert({
      user_id: userBId,
      title: `${PREFIX}-forged`,
      file_path: `${userBId}/${PREFIX}-forged.txt`,
      raw_text: 'forged',
      status: 'completed',
    });

    expect(error).not.toBeNull();
  });

  test('User A cannot download, list, or plant files in User B’s storage folder', async () => {
    const download = await userA.storage.from(BUCKET).download(docB.path);
    expect(download.data).toBeNull();
    expect(download.error).not.toBeNull();

    const list = await userA.storage.from(BUCKET).list(userBId);
    expect(list.data ?? []).toEqual([]);

    const plantedPath = `${userBId}/${PREFIX}-planted.txt`;
    extraStoragePaths.push(plantedPath); // removed in afterAll if the upload unexpectedly works
    const planted = await userA.storage
      .from(BUCKET)
      .upload(plantedPath, Buffer.from('planted'), { contentType: 'text/plain' });
    expect(planted.error).not.toBeNull();
  });

  test('a signed-out visitor with only the public key sees nothing', async () => {
    for (const doc of [docA, docB]) {
      const docs = await anon.from('documents').select('id').eq('id', doc.id);
      expect(docs.data ?? []).toEqual([]);

      const chunks = await anon.from('document_chunks').select('id').eq('document_id', doc.id);
      expect(chunks.data ?? []).toEqual([]);

      const file = await anon.storage.from(BUCKET).download(doc.path);
      expect(file.data).toBeNull();
      expect(file.error).not.toBeNull();
    }
  });

  test('match_documents does not return User B’s chunks when called by someone else', async () => {
    // The function takes the user id as an argument. If it ignores RLS (for example because it
    // runs as SECURITY DEFINER), anyone could pass another user's id and read their chunks.
    const args = {
      query_embedding: JSON.stringify(vector(1, 0)),
      match_count: 10,
      match_threshold: 0,
      filter_user_id: userBId,
    };

    for (const [who, client] of [
      ['User A', userA],
      ['a signed-out visitor', anon],
    ] as const) {
      const { data } = await client.rpc('match_documents', args);
      const contents = ((data ?? []) as { content: string }[]).map((row) => row.content);
      expect(contents, `${who} must not receive User B's chunks`).not.toContain(docB.chunkContent);
    }
  });
});
