"""Traffic request counters and disclosure metrics on an isolated PostgreSQL DB."""

import json
import os
import secrets
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import psycopg
import pytest
from psycopg.conninfo import make_conninfo
from test_product_funnel_postgres import ADMIN, MEMBER, ROOT, SECRET, call, role, summary
from test_product_funnel_postgres import funnel_db as funnel_db

pytestmark = pytest.mark.postgres


@pytest.fixture
def arrival_db(funnel_db):
    db = funnel_db
    db.execute("""
        DO $$ BEGIN
          IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role; END IF;
        END $$;
        CREATE TABLE app_private.sb_disclosure_gateway_credential(
          singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
          token_sha256 bytea NOT NULL CHECK(octet_length(token_sha256)=32)
        );
        ALTER TABLE app_private.sb_disclosure_gateway_credential ENABLE ROW LEVEL SECURITY;
        REVOKE ALL ON app_private.sb_disclosure_gateway_credential FROM PUBLIC,anon,authenticated,service_role;
    """)
    files = list((ROOT / "supabase/migrations").glob("*_traffic_arrival_observability.sql"))
    assert len(files) == 1
    db.execute(files[0].read_text())
    token = secrets.token_hex(32)
    db.execute("INSERT INTO app_private.sb_disclosure_gateway_credential VALUES(true,sha256(convert_to(%s,'UTF8')))", (token,))
    return db, token


def record(db, token, **extra):
    p = {"page": "public_filings_ad", "source": "kakao", "release": "abcdef1", **extra}
    return db.execute("SELECT public.sb_record_traffic_arrival(%s::jsonb,%s)", (json.dumps(p), token))


def arrivals(db, source="all"):
    return db.execute("""SELECT public.sb_traffic_arrivals(day,day,%s)
        FROM (SELECT (now() AT TIME ZONE 'Asia/Seoul')::date AS day) d""", (source,)).fetchone()[0]


def test_arrival_counter_concurrent_writers_cannot_lose_requests(arrival_db):
    db, token = arrival_db
    connection_info = make_conninfo(
        os.environ["SB_TEST_POSTGRES_URL"].replace("postgresql+psycopg://", "postgresql://"),
        dbname=db.info.dbname,
    )

    def write_batch(_):
        with psycopg.connect(connection_info, autocommit=True) as writer:
            role(writer)
            for _ in range(8):
                record(writer, token)

    with ThreadPoolExecutor(max_workers=4) as executor:
        list(executor.map(write_batch, range(4)))
    role(db, ADMIN)
    result = arrivals(db)
    assert result["total"] == 32
    assert result["pages"] == [{"page": "public_filings_ad", "requests": 32}]
    assert result["sources"] == [{"source": "kakao", "requests": 32}]
    assert result["last_received_at"] is not None
    db.execute("RESET ROLE")
    assert db.execute("SELECT count(*) FROM app_private.traffic_visitors").fetchone()[0] == 0
    assert db.execute("SELECT count(*) FROM app_private.traffic_arrival_rollups").fetchone()[0] == 1


def test_arrival_capability_and_report_access_are_independent(arrival_db):
    db, token = arrival_db
    role(db)
    with pytest.raises(psycopg.Error) as denied:
        record(db, secrets.token_hex(32))
    assert denied.value.sqlstate == "PT403"
    with pytest.raises(psycopg.Error) as denied:
        record(db, token, user_id=MEMBER)
    assert denied.value.sqlstate == "PT422"
    record(db, token)
    with pytest.raises(psycopg.Error) as denied:
        arrivals(db)
    assert denied.value.sqlstate == "42501"
    role(db, MEMBER)
    with pytest.raises(psycopg.Error) as denied:
        arrivals(db)
    assert denied.value.sqlstate == "PT403"
    role(db, ADMIN)
    assert arrivals(db, "kakao")["total"] == 1
    assert arrivals(db, "naver")["total"] == 0
    db.execute("RESET ROLE")
    for who in ["anon", "authenticated", "service_role"]:
        assert not db.execute("SELECT has_table_privilege(%s,'app_private.traffic_arrival_rollups','SELECT,INSERT,UPDATE,DELETE')", (who,)).fetchone()[0]
    assert db.execute("SELECT relrowsecurity FROM pg_class WHERE oid='app_private.traffic_arrival_rollups'::regclass").fetchone()[0]


def test_disclosure_views_reach_main_totals_and_preserve_withdrawal(arrival_db):
    db, _ = arrival_db
    visitor = str(uuid4())
    role(db)
    for page in ["public_filings_ad", "public_filings", "public_filing_detail"]:
        view = {"action": "record", "visitor_id": visitor, "secret": SECRET, "id": str(uuid4()),
                "kind": "page_view", "page": page, "source": "kakao"}
        assert call(db, view)["recorded"]
        assert not call(db, view)["recorded"]
        assert call(db, {"action": "surface", "visitor_id": visitor, "secret": SECRET,
                         "id": str(uuid4()), "source": "kakao", "surface": page,
                         "release": "abcdef1", "active_ms": 0, "consent_version": "2026-11-26"})["recorded"]
    result = summary(db)
    assert result["totals"]["visitors"] == 1
    assert result["totals"]["pageviews"] == 3
    assert len(result["surface_times"]) == 3
    role(db)
    call(db, {"action": "erase", "visitor_id": visitor, "secret": SECRET})
    assert summary(db)["totals"]["visitors"] == 0
    assert summary(db)["surface_times"] == []
