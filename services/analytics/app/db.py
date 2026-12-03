from collections.abc import Iterator
from contextlib import contextmanager

import psycopg
from psycopg.rows import dict_row

from .config import get_settings


@contextmanager
def database_connection() -> Iterator[psycopg.Connection]:
    settings = get_settings()
    with psycopg.connect(
        settings.database_url,
        row_factory=dict_row,
        connect_timeout=5,
        application_name="supplysphere-analytics",
    ) as connection:
        yield connection


def fetch_all(sql: str, params: tuple | dict | None = None) -> list[dict]:
    with database_connection() as connection:
        with connection.cursor() as cursor:
            cursor.execute(sql, params or ())
            return list(cursor.fetchall())


def fetch_one(sql: str, params: tuple | dict | None = None) -> dict | None:
    with database_connection() as connection:
        with connection.cursor() as cursor:
            cursor.execute(sql, params or ())
            return cursor.fetchone()


def healthcheck() -> bool:
    with database_connection() as connection:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
            return cursor.fetchone() is not None
