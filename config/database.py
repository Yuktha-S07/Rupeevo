import os

import mysql.connector
from dotenv import load_dotenv

load_dotenv()

DATABASE_NAME = "rupeevo"


def get_mysql_connection():
    """Open and return a connection to the existing Rupeevo database."""
    host = os.getenv("DB_HOST", "localhost").strip()
    user = os.getenv("DB_USER", "").strip()
    database = os.getenv("DB_NAME", DATABASE_NAME).strip()

    if not host or not user:
        raise ValueError("DB_HOST and DB_USER must be configured.")
    if database != DATABASE_NAME:
        raise ValueError("DB_NAME must be set to rupeevo.")

    try:
        port = int(os.getenv("DB_PORT", "3306"))
    except ValueError as error:
        raise ValueError("DB_PORT must be a valid port number.") from error

    return mysql.connector.connect(
        host=host,
        user=user,
        password=os.getenv("DB_PASSWORD", ""),
        database=DATABASE_NAME,
        port=port,
        connection_timeout=5,
    )
