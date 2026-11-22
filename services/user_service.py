import mysql.connector
from mysql.connector import errorcode
from werkzeug.security import generate_password_hash

from config.database import get_mysql_connection


def create_user(full_name: str, email: str, password: str) -> bool:
    """Create a user and return False when the email already exists."""
    connection = get_mysql_connection()
    cursor = None

    try:
        cursor = connection.cursor()
        cursor.execute(
            "SELECT id FROM users WHERE LOWER(email) = %s LIMIT 1",
            (email,),
        )
        if cursor.fetchone() is not None:
            return False

        password_hash = generate_password_hash(password)
        cursor.execute(
            """
            INSERT INTO users (full_name, email, password_hash)
            VALUES (%s, %s, %s)
            """,
            (full_name, email, password_hash),
        )
        connection.commit()
        return True
    except mysql.connector.IntegrityError as error:
        connection.rollback()
        if error.errno == errorcode.ER_DUP_ENTRY:
            return False
        raise
    except Exception:
        connection.rollback()
        raise
    finally:
        if cursor is not None:
            cursor.close()
        connection.close()
