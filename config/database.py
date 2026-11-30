"""Database configuration and connection helpers for Rupeevo."""

import os
from contextlib import contextmanager
from pathlib import Path

import mysql.connector
from mysql.connector import Error

# Rupeevo only ever connects to this database. It is intentionally hardcoded
# so a mistyped DB_NAME in a local .env cannot point the app elsewhere.
DB_NAME = "rupeevo"

# Public CA certificate shipped with the project. It contains no secret key,
# so it is safe to keep in version control. TLS verification is mandatory.
CA_CERT_PATH = Path(__file__).resolve().parent.parent / "certs" / "isrgrootx1.pem"


def get_db_config() -> dict:
    """Build MySQL connection settings from the environment / .env file.

    TiDB Cloud Starter accepts connections only over TLS. Certificate and
    hostname verification are always enabled and cannot be turned off here.
    """
    if not CA_CERT_PATH.is_file():
        raise FileNotFoundError(f"TLS CA certificate not found: {CA_CERT_PATH}")

    return {
        "host": os.getenv("DB_HOST", ""),
        "user": os.getenv("DB_USER", ""),
        "password": os.getenv("DB_PASSWORD", ""),
        "database": DB_NAME,
        "port": int(os.getenv("DB_PORT", "4000")),
        "ssl_ca": str(CA_CERT_PATH),
        "ssl_verify_cert": True,
        "ssl_verify_identity": True,
    }


def get_connection():
    """Open a new connection to the rupeevo database."""
    return mysql.connector.connect(**get_db_config())


@contextmanager
def transaction():
    """Run a block inside one TiDB transaction.

    Every financial change goes through this helper so a movement row and its
    account balance updates either all commit or all roll back. The connection
    is always closed, and no error details are logged or returned to callers.
    """
    connection = get_connection()
    try:
        connection.autocommit = False
        connection.start_transaction()
        yield connection
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        connection.close()


def is_connected() -> bool:
    """Return True when a simple query against rupeevo succeeds."""
    connection = None
    cursor = None
    try:
        connection = get_connection()
        cursor = connection.cursor()
        cursor.execute("SELECT 1")
        return cursor.fetchone() is not None
    except (Error, OSError, ValueError):
        return False
    finally:
        if cursor is not None:
            cursor.close()
        if connection is not None and connection.is_connected():
            connection.close()
