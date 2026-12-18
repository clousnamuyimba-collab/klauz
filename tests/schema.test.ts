// Runs the real migration in PGlite (Postgres compiled to WASM) and checks
// row-level security the way Supabase applies it.
import { describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";

const MIGRATION = readFileSync(new URL("../supabase/migrations/20261219000000_klauzmeet.sql", import.meta.url), "utf8");

// Minimal stand-in for Supabase's auth schema and roles.
const SUPABASE_STUB = `
create schema if not exists auth;
create table auth.users (id uuid primary key, email text, is_anonymous boolean default false, raw_user_meta_data jsonb default '{}');
create or replace function auth.uid() returns uuid language sql stable as
  $$ select nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', '')::uuid $$;
do $$ begin
  if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
  if not exists (select from pg_roles where rolname = 'anon') then create role anon; end if;
end $$;
grant usage on schema public, auth to authenticated, anon;
`;

const A = "11111111-1111-1111-1111-111111111111";
const B = "22222222-2222-2222-2222-222222222222";

async function db() {
  const pg = new PGlite();
  await pg.exec(SUPABASE_STUB);
  await pg.exec(MIGRATION);
  await pg.exec(`grant select, insert, update, delete on all tables in schema public to authenticated, anon;
                 grant usage on all sequences in schema public to authenticated;`);
  await pg.exec(`insert into auth.users (id, email) values ('${A}', 'a@x.io');
                 insert into auth.users (id, is_anonymous) values ('${B}', true);`);
  const as = async (uid: string, sql: string) => {
    await pg.exec(`set role authenticated; select set_config('request.jwt.claims', '{"sub":"${uid}","role":"authenticated"}', false);`);
    try {
      return await pg.query(sql);
    } finally {
      await pg.exec(`reset role; select set_config('request.jwt.claims', '', false);`);
    }
  };
  return { pg, as };
}

describe("database schema & row-level security", () => {
  it("creates a public.users row for every auth user (anonymous too)", async () => {
    const { pg } = await db();
    const r = await pg.query<{ id: string; is_anonymous: boolean }>("select id, is_anonymous from public.users order by id");
    expect(r.rows).toEqual([
      { id: A, is_anonymous: false },
      { id: B, is_anonymous: true },
    ]);
  });

  it("anyone (even an anonymous guest) can create a meeting and becomes its host", async () => {
    const { as } = await db();
    await as(B, `insert into public.meetings (id, host_id, title) values ('guestmeet1', '${B}', 'Guest-hosted')`);
    const mine = await as(B, "select id, host_id from public.meetings");
    expect(mine.rows).toEqual([{ id: "guestmeet1", host_id: B }]);
  });

  it("you can't create a meeting in someone else's name or pre-load co-hosts", async () => {
    const { as } = await db();
    await expect(as(B, `insert into public.meetings (id, host_id) values ('stealmeet1', '${A}')`)).rejects.toThrow();
    await expect(as(B, `insert into public.meetings (id, host_id, co_host_ids) values ('stealmeet2', '${B}', '{${A}}')`)).rejects.toThrow();
  });

  it("other users can't read or change your meetings", async () => {
    const { as } = await db();
    await as(A, `insert into public.meetings (id, host_id, title) values ('hostmeet01', '${A}', 'Mine')`);
    expect((await as(B, "select * from public.meetings")).rows).toHaveLength(0);
    await as(B, "update public.meetings set title = 'hacked' where id = 'hostmeet01'");
    expect((await as(A, "select title from public.meetings")).rows[0]).toEqual({ title: "Mine" });
  });

  it("hosts can edit details, but host and co-host lists only change through the server", async () => {
    const { as, pg } = await db();
    await as(A, `insert into public.meetings (id, host_id, title) values ('hostmeet01', '${A}', 'Mine')`);
    await as(A, "update public.meetings set title = 'Renamed' where id = 'hostmeet01'");
    expect((await as(A, "select title from public.meetings")).rows[0]).toEqual({ title: "Renamed" });
    await expect(as(A, `update public.meetings set co_host_ids = '{${B}}' where id = 'hostmeet01'`)).rejects.toThrow(/host-action/);
    // The Edge Function (service role, no user JWT) can.
    await pg.query(`update public.meetings set co_host_ids = '{${B}}' where id = 'hostmeet01'`);
    expect((await as(B, "select id from public.meetings")).rows).toEqual([{ id: "hostmeet01" }]); // co-host can now see it
  });

  it("polls, questions and AI usage aren't writable from the browser", async () => {
    const { as, pg } = await db();
    await pg.query(`insert into public.meetings (id, host_id) values ('hostmeet01', '${A}')`);
    await expect(as(B, `insert into public.questions (meeting_id, user_id, text) values ('hostmeet01', '${B}', 'hi')`)).rejects.toThrow();
    await expect(as(B, `insert into public.ai_usage (user_id, model) values ('${B}', 'x')`)).rejects.toThrow();
    await pg.query(`insert into public.ai_usage (user_id, model, input_tokens) values ('${A}', 'm', 5), ('${B}', 'm', 9)`);
    expect((await as(B, "select input_tokens from public.ai_usage")).rows).toEqual([{ input_tokens: 9 }]);
  });

  it("booking pages are public to read but only the owner can write", async () => {
    const { as } = await db();
    await as(A, `insert into public.booking_pages (id, owner_id, config) values ('clous', '${A}', '{"v":1}')`);
    expect((await as(B, "select id from public.booking_pages")).rows).toEqual([{ id: "clous" }]);
    await expect(as(B, `insert into public.booking_pages (id, owner_id, config) values ('fake', '${A}', '{}')`)).rejects.toThrow();
  });
});
