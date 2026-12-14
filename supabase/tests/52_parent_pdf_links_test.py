"""Throwaway Postgres only. Run with pgserver and psycopg2 installed."""
from pathlib import Path
import tempfile
import pgserver
import psycopg2

with tempfile.TemporaryDirectory() as tmp:
    srv = pgserver.get_server(tmp, cleanup_mode="stop")
    conn = psycopg2.connect(srv.get_uri())
    conn.autocommit = True
    cur = conn.cursor()
    cur.execute("""
        create role anon;
        create role authenticated;
        create schema auth;
        create schema storage;
        create function auth.uid() returns uuid language sql as $$
          select current_setting('test.uid')::uuid $$;
        create function a4_can_view_student(uuid) returns boolean language sql as $$select true$$;
        create table check_sessions(id uuid primary key,teacher_id uuid,assignment_id uuid,rubric jsonb);
        create table check_sheets(id uuid primary key,session_id uuid,teacher_id uuid,student_id uuid,status text,submission_id uuid);
        create table storage.objects(bucket_id text,name text);
        insert into check_sessions values(gen_random_uuid(),gen_random_uuid(),null,null);
        insert into check_sheets select gen_random_uuid(),id,teacher_id,null,'approved',null from check_sessions;
        insert into storage.objects select 'answer-sheets', teacher_id||'/'||session_id||'/'||id||'/rendered/parent_'||repeat('a',64)||'.pdf' from check_sheets;
        select id,teacher_id from check_sheets;
    """)
    sheet, teacher = cur.fetchone()
    cur.execute((Path(__file__).resolve().parents[1] / 'migrations/52_parent_pdf_links.sql').read_text())
    assert cur.fetchone() == (False, False, True)
    create = "select create_parent_pdf_link(%s,'parent_'||repeat('a',64)||'.pdf','signed')"
    cur.execute("set role authenticated; select set_config('test.uid',gen_random_uuid()::text,false)")
    try:
        cur.execute(create, (sheet,))
        raise AssertionError("wrong owner accepted")
    except psycopg2.errors.RaiseException:
        pass
    cur.execute("select set_config('test.uid',%s,false)", (teacher,))
    cur.execute(create, (sheet,))
    token = cur.fetchone()[0]
    assert len(token) == 22
    cur.execute("set role anon")
    resolve = "select resolve_parent_pdf_link(%s)"
    cur.execute(resolve, (token,))
    assert sheet in cur.fetchone()[0]['path']
    cur.execute(resolve, ('bad',))
    assert cur.fetchone()[0] is None
    cur.execute("reset role; update parent_pdf_links set expires_at=now(); set role anon")
    cur.execute(resolve, (token,))
    assert cur.fetchone()[0] is None
    conn.close()
    srv.cleanup()
    print("Parent PDF grants, ownership, resolution and expiry passed")
