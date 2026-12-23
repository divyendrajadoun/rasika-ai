"""Postgres access for the worker (psycopg, dict rows).

`JobStore` persists progress (`jobs` + `projects.status`); `Repo` reads/writes the project rows
the pipeline needs (assets, transcripts, edit plans, jobs). Column names follow
apps/web/src/db/schema.ts.
"""

from __future__ import annotations

import contextlib
import json
import uuid
from typing import Any

import psycopg
import structlog
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from rasika_worker.protocol import JobStatus

log = structlog.get_logger("rasika.worker.db")


class JobStore:
    """Tolerates an unreachable database (logs a warning) so progress publishing never crashes."""

    def __init__(self, database_url: str) -> None:
        self._url = database_url
        self._conn: psycopg.Connection[Any] | None = None
        self._warned = False

    def _connect(self) -> psycopg.Connection[Any] | None:
        if self._conn is not None and not self._conn.closed:
            return self._conn
        try:
            self._conn = psycopg.connect(self._url, autocommit=True, connect_timeout=3)
            self._warned = False
            return self._conn
        except Exception as exc:
            if not self._warned:
                log.warning("db_unavailable", error=str(exc))
                self._warned = True
            return None

    def runnable(self, project_id: str, job_id: str, stage: str) -> bool:
        """Wait out a web submission transaction before reading the newly inserted job."""
        conn = self._connect()
        if conn is None:
            raise ConnectionError("Job state unavailable")
        with conn.transaction(), conn.cursor() as cur:
            cur.execute(
                "SELECT deleted_at FROM projects WHERE id = %s::uuid FOR SHARE", (project_id,)
            )
            project = cur.fetchone()
            if not project or (project[0] is not None and stage != "cleanup"):
                return False
            cur.execute(
                """SELECT id::text, type, status FROM jobs WHERE project_id = %s::uuid
                   ORDER BY created_at DESC LIMIT 1""",
                (project_id,),
            )
            job = cur.fetchone()
            return bool(
                job
                and job[0] == job_id
                and job[1] == stage
                and job[2] not in ("done", "failed", "canceled")
            )

    def update(
        self,
        job_id: str,
        project_id: str,
        status: JobStatus,
        progress: int,
        message: str,
        timings: dict[str, float],
        error: str | None = None,
    ) -> None:
        for attempt in (0, 1):  # a connection dropped while idle gets one fresh try
            conn = self._connect()
            if conn is None:
                return
            try:
                with conn.transaction(), conn.cursor() as cur:
                    # Match the retry action's lock order, project then job.
                    cur.execute(
                        "SELECT id FROM projects WHERE id = %s::uuid FOR UPDATE", (project_id,)
                    )
                    cur.execute(
                        """
                        UPDATE jobs
                           SET status = %s, progress = %s, message = %s, error = %s,
                               timings = timings || %s::jsonb, updated_at = now()
                         WHERE id = %s::uuid AND status NOT IN ('canceled', 'failed', 'done')
                        """,
                        (status.value, progress, message, error, json.dumps(timings), job_id),
                    )
                    if not cur.rowcount:
                        return
                    cur.execute(
                        """UPDATE projects SET status = %s, updated_at = now()
                           WHERE id = %s::uuid AND deleted_at IS NULL
                             AND %s::uuid = (SELECT id FROM jobs WHERE project_id = projects.id
                                              ORDER BY created_at DESC LIMIT 1)""",
                        (status.value, project_id, job_id),
                    )
                return
            except Exception as exc:
                if attempt:
                    log.warning("db_update_failed", job_id=job_id, error=str(exc))
                with contextlib.suppress(Exception):
                    conn.close()
                self._conn = None


class Repo:
    """Project data the pipeline reads and writes. Raises on DB errors (the job then fails)."""

    def __init__(self, database_url: str) -> None:
        self._url = database_url
        self._conn: psycopg.Connection[Any] | None = None

    def conn(self) -> psycopg.Connection[Any]:
        if self._conn is None or self._conn.closed:
            self._conn = psycopg.connect(
                self._url, autocommit=True, connect_timeout=5, row_factory=dict_row
            )
        return self._conn

    def _run(self, sql: str, params: tuple[Any, ...], fetch: str | None) -> Any:
        """One statement; a connection the server or the pooler closed while the worker sat idle
        (`SSL error: unexpected eof`, `server closed the connection`) is reopened and the statement
        sent once more. Only when the connection is dead: the statement never reached the server."""
        for attempt in (0, 1):
            conn = self.conn()
            in_transaction = getattr(conn, "info", None) is not None and (
                conn.info.transaction_status == psycopg.pq.TransactionStatus.INTRANS
            )
            try:
                with conn.cursor() as cur:
                    cur.execute(sql, params)
                    if fetch == "one":
                        row = cur.fetchone()
                        return dict(row) if row else None
                    if fetch == "all":
                        return [dict(r) for r in cur.fetchall()]
                    return None
            except psycopg.OperationalError as exc:
                if in_transaction or attempt or not (conn.broken or conn.closed):
                    raise
                log.warning("db_reconnect", error=str(exc))
                with contextlib.suppress(Exception):
                    conn.close()
                self._conn = None
        return None

    def one(self, sql: str, params: tuple[Any, ...] = ()) -> dict[str, Any] | None:
        return self._run(sql, params, "one")  # type: ignore[no-any-return]

    def all(self, sql: str, params: tuple[Any, ...] = ()) -> list[dict[str, Any]]:
        return self._run(sql, params, "all")  # type: ignore[no-any-return]

    def exec(self, sql: str, params: tuple[Any, ...] = ()) -> None:
        self._run(sql, params, None)

    # ── reads ──
    def project(self, project_id: str) -> dict[str, Any] | None:
        return self.one("SELECT * FROM projects WHERE id = %s::uuid", (project_id,))

    def assets(self, project_id: str, kind: str | None = None) -> list[dict[str, Any]]:
        if kind:
            return self.all(
                "SELECT * FROM assets WHERE project_id = %s::uuid AND kind = %s ORDER BY created_at",
                (project_id, kind),
            )
        return self.all(
            "SELECT * FROM assets WHERE project_id = %s::uuid ORDER BY created_at", (project_id,)
        )

    def asset(self, asset_id: str) -> dict[str, Any] | None:
        return self.one("SELECT * FROM assets WHERE id = %s::uuid", (asset_id,))

    def latest_transcript(self, project_id: str) -> dict[str, Any] | None:
        return self.one(
            "SELECT * FROM transcripts WHERE project_id = %s::uuid ORDER BY version DESC LIMIT 1",
            (project_id,),
        )

    def plan(self, project_id: str, version: int | None = None) -> dict[str, Any] | None:
        if version is None:
            return self.one(
                "SELECT * FROM edit_plans WHERE project_id = %s::uuid ORDER BY version DESC LIMIT 1",
                (project_id,),
            )
        return self.one(
            "SELECT * FROM edit_plans WHERE project_id = %s::uuid AND version = %s",
            (project_id, version),
        )

    def job(self, job_id: str) -> dict[str, Any] | None:
        return self.one("SELECT * FROM jobs WHERE id = %s::uuid", (job_id,))

    def business_profile(self, user_id: str) -> dict[str, Any] | None:
        """The Simple-mode business profile: the user's brand kit marked `endCard.simple`
        (apps/web/src/app/simple/profile.ts) as {name, handle, businessType}, or None."""
        row = self.one(
            """SELECT name, handle, end_card FROM brand_kits
               WHERE user_id = %s::uuid AND end_card->>'simple' = 'true'
               ORDER BY created_at LIMIT 1""",
            (user_id,),
        )
        if not row:
            return None
        card = row.get("end_card") or {}
        return {
            "name": str(row.get("name") or ""),
            "handle": str(row.get("handle") or ""),
            "businessType": str(card.get("businessType") or "") if isinstance(card, dict) else "",
        }

    # ── writes ──
    def insert_asset(
        self,
        project_id: str,
        user_id: str,
        kind: str,
        storage_key: str,
        filename: str,
        mime: str,
        size_bytes: int,
        meta: dict[str, Any] | None = None,
        asset_id: str | None = None,
    ) -> str:
        aid = asset_id or str(uuid.uuid4())
        self.exec(
            """
            INSERT INTO assets (id, project_id, user_id, kind, storage_key, filename, mime, size_bytes, meta)
            VALUES (%s::uuid, %s::uuid, %s::uuid, %s, %s, %s, %s, %s, %s)
            ON CONFLICT (id) DO UPDATE SET storage_key = EXCLUDED.storage_key,
                size_bytes = EXCLUDED.size_bytes, meta = EXCLUDED.meta
            """,
            (
                aid,
                project_id,
                user_id,
                kind,
                storage_key,
                filename,
                mime,
                size_bytes,
                Jsonb(meta or {}),
            ),
        )
        return aid

    def merge_asset_meta(self, asset_id: str, patch: dict[str, Any]) -> None:
        """Add keys to an asset's meta (what it already records stays)."""
        self.exec(
            "UPDATE assets SET meta = meta || %s::jsonb WHERE id = %s::uuid",
            (Jsonb(patch), asset_id),
        )

    def replace_assets(self, project_id: str, kind: str) -> list[str]:
        """Delete this kind's rows (idempotent re-runs) and return their storage keys."""
        rows = self.assets(project_id, kind)
        self.exec(
            "DELETE FROM assets WHERE project_id = %s::uuid AND kind = %s", (project_id, kind)
        )
        return [r["storage_key"] for r in rows]

    def insert_transcript(self, project_id: str, language: str, words: list[dict[str, Any]]) -> int:
        row = self.one(
            "SELECT COALESCE(MAX(version), 0) + 1 AS v FROM transcripts WHERE project_id = %s::uuid",
            (project_id,),
        )
        version = int(row["v"]) if row else 1
        self.exec(
            "INSERT INTO transcripts (project_id, language, words, version) VALUES (%s::uuid, %s, %s, %s)",
            (project_id, language, Jsonb(words), version),
        )
        return version

    def insert_plan(
        self,
        project_id: str,
        plan: dict[str, Any],
        created_by: str = "llm",
        report: dict[str, Any] | None = None,
    ) -> int:
        row = self.one(
            "SELECT COALESCE(MAX(version), 0) + 1 AS v FROM edit_plans WHERE project_id = %s::uuid",
            (project_id,),
        )
        version = int(row["v"]) if row else 1
        self.exec(
            """INSERT INTO edit_plans (project_id, version, plan, validator_report, created_by)
               VALUES (%s::uuid, %s, %s, %s, %s)""",
            (project_id, version, Jsonb(plan), Jsonb(report) if report else None, created_by),
        )
        return version

    def insert_job(
        self, project_id: str, user_id: str, job_type: str, job_id: str | None = None
    ) -> str:
        jid = job_id or str(uuid.uuid4())
        self.exec(
            "INSERT INTO jobs (id, project_id, user_id, type, status) VALUES (%s::uuid, %s::uuid, %s::uuid, %s, 'uploaded')",
            (jid, project_id, user_id, job_type),
        )
        return jid

    def set_job_type(self, job_id: str, job_type: str) -> None:
        self.exec(
            "UPDATE jobs SET type = %s, updated_at = now() WHERE id = %s::uuid", (job_type, job_id)
        )

    def update_project(self, project_id: str, **fields: Any) -> None:
        cols = {
            "duration_sec": "duration_sec",
            "thumbnail_asset_id": "thumbnail_asset_id",
            "status": "status",
            "title": "title",
            "style_options": "style_options",
            "style_preset": "style_preset",
        }
        casts = {"thumbnail_asset_id": "::uuid", "style_options": "::jsonb"}
        sets: list[str] = []
        vals: list[Any] = []
        for k, v in fields.items():
            sets.append(f"{cols[k]} = %s" + casts.get(k, ""))
            vals.append(json.dumps(v) if k == "style_options" else v)
        if not sets:
            return
        vals.append(project_id)
        self.exec(
            f"UPDATE projects SET {', '.join(sets)}, updated_at = now() WHERE id = %s::uuid",
            tuple(vals),
        )

    def audit(
        self, user_id: str | None, action: str, entity: str, entity_id: str, meta: dict[str, Any]
    ) -> None:
        self.exec(
            "INSERT INTO audit_log (user_id, action, entity, entity_id, meta) VALUES (%s, %s, %s, %s, %s)",
            (user_id, action, entity, entity_id, Jsonb(meta)),
        )
