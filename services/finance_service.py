"""User-scoped financial operations backed by TiDB transactions.

Design rules enforced here:

* Every query is filtered by ``user_id``.
* ``accounts.current_balance`` is changed only inside :func:`transaction`.
* ``money_movements`` is the only table that records balance-changing events.
* ``cash_counts`` snapshots never change an account balance.
* Edits and deletes are append-only: the old movement is voided and an
  optional replacement row is inserted with ``replaces_movement_id``.
* All money values are ``decimal.Decimal`` instances with two decimal places.
"""

import json
from datetime import date, datetime
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP

from mysql.connector import Error as MySQLError

from config.database import get_connection, transaction

TWOPLACES = Decimal("0.01")
ZERO = Decimal("0.00")

MOVEMENT_TYPES = {"income", "expense", "transfer", "adjustment"}
DIRECTIONS = {"in", "out"}


# ---------------------------------------------------------------------------
# Validation helpers
# ---------------------------------------------------------------------------


def _user_id(value) -> int:
    if isinstance(value, bool) or not isinstance(value, (int, str)):
        raise ValueError("A valid user_id is required.")
    try:
        user_id = int(value)
    except (TypeError, ValueError) as exc:
        raise ValueError("A valid user_id is required.") from exc
    if user_id <= 0:
        raise ValueError("A valid user_id is required.")
    return user_id


def _account_id(value, field: str = "account_id") -> int:
    if isinstance(value, bool) or value is None:
        raise ValueError(f"A valid {field} is required.")
    try:
        account_id = int(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"A valid {field} is required.") from exc
    if account_id <= 0:
        raise ValueError(f"A valid {field} is required.")
    return account_id


def _amount(value, *, allow_zero: bool = False) -> Decimal:
    """Return a positive (or non-negative) two-decimal money value."""
    if isinstance(value, bool) or value is None:
        raise ValueError("Enter a valid amount.")
    try:
        amount = Decimal(str(value)).quantize(TWOPLACES, rounding=ROUND_HALF_UP)
    except (InvalidOperation, TypeError, ValueError) as exc:
        raise ValueError("Enter a valid amount.") from exc
    if not amount.is_finite():
        raise ValueError("Enter a valid amount.")
    if allow_zero:
        if amount < ZERO:
            raise ValueError("Amount cannot be negative.")
    elif amount <= ZERO:
        raise ValueError("Amount must be greater than zero.")
    return amount


def _text(value, field: str, max_length: int, *, required: bool = False) -> str | None:
    text = "" if value is None else str(value).strip()
    if required and not text:
        raise ValueError(f"{field} is required.")
    if len(text) > max_length:
        raise ValueError(f"{field} must be at most {max_length} characters.")
    return text or None


def _movement_date(value) -> date:
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    try:
        return date.fromisoformat(str(value))
    except (TypeError, ValueError) as exc:
        raise ValueError("Enter a valid movement date.") from exc


def _counted_at(value) -> datetime:
    if value is None:
        return datetime.now()
    if isinstance(value, datetime):
        return value
    try:
        return datetime.fromisoformat(str(value))
    except (TypeError, ValueError) as exc:
        raise ValueError("Enter a valid count date and time.") from exc


def _normalise_movement(data: dict) -> dict:
    """Validate and clean a movement payload before any SQL is executed."""
    if not isinstance(data, dict):
        raise ValueError("Movement data must be a dictionary.")

    movement_type = str(data.get("movement_type", "")).strip().lower()
    direction = str(data.get("direction", "")).strip().lower()
    if movement_type not in MOVEMENT_TYPES:
        raise ValueError("Unknown movement type.")
    if direction not in DIRECTIONS:
        raise ValueError("Unknown direction.")

    account_id = _account_id(data.get("account_id"))
    to_account_id = data.get("to_account_id")
    if to_account_id is not None:
        to_account_id = _account_id(to_account_id, "to_account_id")

    if movement_type == "transfer":
        if to_account_id is None:
            raise ValueError("A transfer requires a destination account.")
        if to_account_id == account_id:
            raise ValueError("A transfer needs two different accounts.")
        if direction != "out":
            raise ValueError("A transfer must move money out of the source account.")
    elif to_account_id is not None:
        raise ValueError("Only transfers can have a destination account.")

    if movement_type == "income" and direction != "in":
        raise ValueError("Income must move money into the account.")
    if movement_type == "expense" and direction != "out":
        raise ValueError("An expense must move money out of the account.")

    notes = _text(data.get("notes"), "Notes", 500)
    if movement_type == "adjustment" and not notes:
        raise ValueError("An adjustment requires a note explaining the correction.")

    return {
        "movement_type": movement_type,
        "direction": direction,
        "amount": _amount(data.get("amount")),
        "account_id": account_id,
        "to_account_id": to_account_id,
        "title": _text(data.get("title"), "Title", 150, required=True),
        "category": _text(data.get("category"), "Category", 100),
        "description": _text(data.get("description"), "Description", 255),
        "payment_method": _text(data.get("payment_method"), "Payment method", 30),
        "movement_date": _movement_date(data.get("movement_date")),
        "notes": notes,
        "idempotency_key": _text(data.get("idempotency_key"), "Idempotency key", 100),
        "source_reference": _text(data.get("source_reference"), "Source reference", 100),
    }


# ---------------------------------------------------------------------------
# Internal transaction helpers
# ---------------------------------------------------------------------------


def _movement_deltas(movement: dict) -> dict[int, Decimal]:
    """Map account ids to the balance change for one active movement."""
    movement_type = movement["movement_type"]
    direction = movement["direction"]
    amount = movement["amount"]
    account_id = movement["account_id"]
    to_account_id = movement["to_account_id"]

    if movement_type == "income":
        return {account_id: amount}
    if movement_type == "expense":
        return {account_id: -amount}
    if movement_type == "transfer":
        return {account_id: -amount, to_account_id: amount}
    if movement_type == "adjustment":
        return {account_id: amount if direction == "in" else -amount}
    raise ValueError("Unknown movement type.")


def _lock_accounts(cursor, user_id: int, account_ids, *, allowed_types=None) -> dict:
    """Lock and return the user's accounts; never returns another user's row."""
    unique_ids = sorted({int(account_id) for account_id in account_ids})
    accounts = {}
    for account_id in unique_ids:
        cursor.execute(
            "SELECT id, account_type, status, current_balance "
            "FROM accounts WHERE user_id = %s AND id = %s FOR UPDATE",
            (user_id, account_id),
        )
        row = cursor.fetchone()
        if row is None:
            raise LookupError("Account not found for this user.")
        if row["status"] != "active":
            raise ValueError("Account is closed.")
        if allowed_types is not None and row["account_type"] not in allowed_types:
            raise ValueError("Account type is not allowed for this operation.")
        accounts[row["id"]] = row
    return accounts


def _apply_balance_deltas(cursor, user_id: int, deltas: dict[int, Decimal]) -> None:
    for account_id in sorted(deltas):
        cursor.execute(
            "UPDATE accounts SET current_balance = current_balance + %s "
            "WHERE user_id = %s AND id = %s",
            (deltas[account_id], user_id, account_id),
        )
        if cursor.rowcount != 1:
            raise RuntimeError("Balance update failed.")


def _insert_movement(cursor, user_id: int, movement: dict, replaces_movement_id=None) -> int:
    cursor.execute(
        """
        INSERT INTO money_movements (
            user_id, movement_type, direction, amount, account_id, to_account_id,
            title, category, description, payment_method, movement_date, notes,
            status, replaces_movement_id, idempotency_key, source_reference
        ) VALUES (
            %s, %s, %s, %s, %s, %s,
            %s, %s, %s, %s, %s, %s,
            'active', %s, %s, %s
        )
        """,
        (
            user_id,
            movement["movement_type"],
            movement["direction"],
            movement["amount"],
            movement["account_id"],
            movement["to_account_id"],
            movement["title"],
            movement["category"],
            movement["description"],
            movement["payment_method"],
            movement["movement_date"],
            movement["notes"],
            replaces_movement_id,
            movement["idempotency_key"],
            movement["source_reference"],
        ),
    )
    return cursor.lastrowid


# ---------------------------------------------------------------------------
# Read operations
# ---------------------------------------------------------------------------


def list_accounts(user_id, *, include_closed: bool = False) -> list[dict]:
    """Return only the requested user's accounts."""
    user_id = _user_id(user_id)
    sql = (
        "SELECT id, user_id, name, account_type, institution, masked_number, "
        "opening_balance, current_balance, currency, status, is_default_cash "
        "FROM accounts WHERE user_id = %s"
    )
    params = [user_id]
    if not include_closed:
        sql += " AND status = 'active'"
    sql += " ORDER BY account_type, id"

    connection = get_connection()
    try:
        cursor = connection.cursor(dictionary=True)
        cursor.execute(sql, tuple(params))
        rows = cursor.fetchall()
        cursor.close()
        return rows
    finally:
        connection.close()


def get_account(user_id, account_id) -> dict | None:
    """Return one account owned by the user, or None."""
    user_id = _user_id(user_id)
    account_id = _account_id(account_id)
    connection = get_connection()
    try:
        cursor = connection.cursor(dictionary=True)
        cursor.execute(
            "SELECT id, user_id, name, account_type, institution, masked_number, "
            "opening_balance, current_balance, currency, status, is_default_cash "
            "FROM accounts WHERE user_id = %s AND id = %s",
            (user_id, account_id),
        )
        row = cursor.fetchone()
        cursor.close()
        return row
    finally:
        connection.close()


def get_default_cash_account(user_id) -> dict | None:
    """Return the user's single default physical-cash account."""
    user_id = _user_id(user_id)
    connection = get_connection()
    try:
        cursor = connection.cursor(dictionary=True)
        cursor.execute(
            "SELECT id, user_id, name, account_type, opening_balance, current_balance "
            "FROM accounts WHERE user_id = %s AND account_type = 'cash' "
            "AND is_default_cash = 1 LIMIT 1",
            (user_id,),
        )
        row = cursor.fetchone()
        cursor.close()
        return row
    finally:
        connection.close()


def create_account(
    user_id,
    *,
    name,
    account_type,
    institution=None,
    masked_number=None,
    opening_balance="0.00",
) -> int:
    """Create a bank or wallet account with its opening balance."""
    user_id = _user_id(user_id)
    name = _text(name, "Name", 100, required=True)
    account_type = str(account_type or "").strip().lower()
    if account_type not in {"bank", "wallet"}:
        raise ValueError("Only bank and wallet accounts can be created.")
    institution = _text(institution, "Institution", 100)
    masked_number = _text(masked_number, "Masked number", 20)
    if isinstance(opening_balance, bool) or opening_balance is None:
        raise ValueError("Enter a valid opening balance.")
    try:
        balance = Decimal(str(opening_balance)).quantize(
            TWOPLACES, rounding=ROUND_HALF_UP
        )
    except (InvalidOperation, TypeError, ValueError) as exc:
        raise ValueError("Enter a valid opening balance.") from exc
    if not balance.is_finite() or abs(balance) >= Decimal("10000000000000"):
        raise ValueError("Enter a valid opening balance.")

    with transaction() as connection:
        cursor = connection.cursor()
        cursor.execute(
            """
            INSERT INTO accounts (
                user_id, name, account_type, institution, masked_number,
                opening_balance, current_balance, is_default_cash
            ) VALUES (%s, %s, %s, %s, %s, %s, %s, 0)
            """,
            (
                user_id,
                name,
                account_type,
                institution,
                masked_number,
                balance,
                balance,
            ),
        )
        account_id = cursor.lastrowid
        cursor.close()
        return account_id


def get_movement(user_id, movement_id, *, status=None) -> dict | None:
    """Return one movement owned by the user, or None."""
    user_id = _user_id(user_id)
    movement_id = _account_id(movement_id, "movement_id")
    where = "user_id = %s AND id = %s"
    params = [user_id, movement_id]
    if status in ("active", "voided"):
        where += " AND status = %s"
        params.append(status)

    connection = get_connection()
    try:
        cursor = connection.cursor(dictionary=True)
        cursor.execute(f"SELECT * FROM money_movements WHERE {where}", tuple(params))
        row = cursor.fetchone()
        cursor.close()
        return row
    finally:
        connection.close()


def list_movements(
    user_id,
    *,
    status="active",
    search=None,
    date_from=None,
    date_to=None,
    movement_type=None,
    category=None,
    payment_method=None,
    account_id=None,
    limit=None,
    offset=None,
) -> list[dict]:
    """Return filtered movements for one user, newest first."""
    user_id = _user_id(user_id)
    where = ["user_id = %s"]
    params = [user_id]

    if status in ("active", "voided"):
        where.append("status = %s")
        params.append(status)
    elif status not in (None, "all"):
        raise ValueError("Unknown movement status.")

    if date_from is not None:
        where.append("movement_date >= %s")
        params.append(_movement_date(date_from))
    if date_to is not None:
        where.append("movement_date <= %s")
        params.append(_movement_date(date_to))
    if movement_type is not None:
        movement_type = str(movement_type).strip().lower()
        if movement_type not in MOVEMENT_TYPES:
            raise ValueError("Unknown movement type.")
        where.append("movement_type = %s")
        params.append(movement_type)
    if category is not None:
        where.append("category = %s")
        params.append(str(category))
    if payment_method is not None:
        where.append("payment_method = %s")
        params.append(str(payment_method))
    if account_id is not None:
        where.append("(account_id = %s OR to_account_id = %s)")
        account_id = _account_id(account_id)
        params.extend([account_id, account_id])
    if search:
        like = f"%{str(search).strip()}%"
        where.append(
            "(title LIKE %s OR description LIKE %s OR category LIKE %s "
            "OR notes LIKE %s OR payment_method LIKE %s)"
        )
        params.extend([like] * 5)

    sql = (
        "SELECT id, user_id, movement_type, direction, amount, account_id, "
        "to_account_id, title, category, description, payment_method, "
        "movement_date, notes, status, replaces_movement_id, idempotency_key, "
        "source_reference, created_at "
        f"FROM money_movements WHERE {' AND '.join(where)} "
        "ORDER BY movement_date DESC, id DESC"
    )
    if limit is not None:
        if isinstance(limit, bool) or int(limit) <= 0:
            raise ValueError("Limit must be positive.")
        sql += " LIMIT %s"
        params.append(int(limit))
        if offset is not None:
            if isinstance(offset, bool) or int(offset) < 0:
                raise ValueError("Offset cannot be negative.")
            sql += " OFFSET %s"
            params.append(int(offset))

    connection = get_connection()
    try:
        cursor = connection.cursor(dictionary=True)
        cursor.execute(sql, tuple(params))
        rows = cursor.fetchall()
        cursor.close()
        return rows
    finally:
        connection.close()


def get_dashboard_totals(user_id, *, date_from=None, date_to=None) -> dict:
    """Compute balances and income/expense totals for one user.

    Total balance is bank + wallet + physical cash. Transfers and adjustments
    are deliberately excluded from income and expense totals.
    """
    user_id = _user_id(user_id)
    connection = get_connection()
    try:
        cursor = connection.cursor(dictionary=True)

        cursor.execute(
            """
            SELECT
                COALESCE(SUM(CASE WHEN account_type = 'bank' THEN current_balance ELSE 0 END), 0.00)
                    AS bank_balance,
                COALESCE(SUM(CASE WHEN account_type = 'wallet' THEN current_balance ELSE 0 END), 0.00)
                    AS wallet_balance,
                COALESCE(SUM(CASE WHEN account_type = 'cash' THEN current_balance ELSE 0 END), 0.00)
                    AS cash_balance
            FROM accounts WHERE user_id = %s AND status = 'active'
            """,
            (user_id,),
        )
        balances = cursor.fetchone()

        movement_where = ["user_id = %s", "status = 'active'"]
        movement_params = [user_id]
        if date_from is not None:
            movement_where.append("movement_date >= %s")
            movement_params.append(_movement_date(date_from))
        if date_to is not None:
            movement_where.append("movement_date <= %s")
            movement_params.append(_movement_date(date_to))
        movement_sql = " AND ".join(movement_where)

        cursor.execute(
            f"""
            SELECT
                COALESCE(SUM(CASE WHEN movement_type = 'income' THEN amount ELSE 0 END), 0.00)
                    AS income,
                COALESCE(SUM(CASE WHEN movement_type = 'expense' THEN amount ELSE 0 END), 0.00)
                    AS expenses
            FROM money_movements WHERE {movement_sql}
            """,
            tuple(movement_params),
        )
        flows = cursor.fetchone()
        cursor.close()
    finally:
        connection.close()

    bank = balances["bank_balance"]
    wallet = balances["wallet_balance"]
    cash = balances["cash_balance"]
    income = flows["income"]
    expenses = flows["expenses"]

    return {
        "bank_balance": bank,
        "wallet_balance": wallet,
        "cash_balance": cash,
        "online_balance": bank + wallet,
        "total_balance": bank + wallet + cash,
        "income": income,
        "expenses": expenses,
        "net_saved": income - expenses,
    }


# ---------------------------------------------------------------------------
# Write operations
# ---------------------------------------------------------------------------


def create_movement(user_id, **data) -> int:
    """Insert an active movement and apply its balance effect atomically."""
    user_id = _user_id(user_id)
    movement = _normalise_movement(data)
    account_ids = [movement["account_id"]]
    if movement["to_account_id"] is not None:
        account_ids.append(movement["to_account_id"])

    try:
        with transaction() as connection:
            cursor = connection.cursor(dictionary=True)
            _lock_accounts(cursor, user_id, account_ids)
            movement_id = _insert_movement(cursor, user_id, movement)
            _apply_balance_deltas(cursor, user_id, _movement_deltas(movement))
            cursor.close()
            return movement_id
    except MySQLError as exc:
        if getattr(exc, "errno", None) == 1062:
            raise ValueError("That idempotency key has already been used for this user.") from exc
        raise


def void_movement(user_id, movement_id, *, replacement=None) -> int | None:
    """Void a movement, reverse its effect, and optionally add a replacement.

    The original row keeps its audit history but becomes ``voided`` and gives
    up its idempotency key. A replacement is a new active row that points back
    to the original through ``replaces_movement_id``.
    """
    user_id = _user_id(user_id)
    movement_id = _account_id(movement_id, "movement_id")
    replacement_data = _normalise_movement(replacement) if replacement is not None else None

    try:
        with transaction() as connection:
            cursor = connection.cursor(dictionary=True)
            cursor.execute(
                "SELECT * FROM money_movements "
                "WHERE user_id = %s AND id = %s AND status = 'active' FOR UPDATE",
                (user_id, movement_id),
            )
            movement = cursor.fetchone()
            if movement is None:
                raise LookupError("Active movement not found for this user.")

            account_ids = [movement["account_id"]]
            if movement["to_account_id"] is not None:
                account_ids.append(movement["to_account_id"])
            if replacement_data is not None:
                account_ids.append(replacement_data["account_id"])
                if replacement_data["to_account_id"] is not None:
                    account_ids.append(replacement_data["to_account_id"])
            _lock_accounts(cursor, user_id, account_ids)

            reverse = {
                account_id: -delta
                for account_id, delta in _movement_deltas(movement).items()
            }
            _apply_balance_deltas(cursor, user_id, reverse)

            cursor.execute(
                "UPDATE money_movements SET status = 'voided', idempotency_key = NULL "
                "WHERE user_id = %s AND id = %s",
                (user_id, movement_id),
            )
            if cursor.rowcount != 1:
                raise RuntimeError("Could not void the movement.")

            replacement_id = None
            if replacement_data is not None:
                replacement_id = _insert_movement(
                    cursor, user_id, replacement_data, replaces_movement_id=movement_id
                )
                _apply_balance_deltas(cursor, user_id, _movement_deltas(replacement_data))

            cursor.close()
            return replacement_id
    except MySQLError as exc:
        if getattr(exc, "errno", None) == 1062:
            raise ValueError("That idempotency key has already been used for this user.") from exc
        raise


def record_cash_count(
    user_id,
    *,
    account_id,
    counted_amount,
    counted_at=None,
    denominations=None,
    notes=None,
) -> int:
    """Store a cash-count snapshot without changing any account balance."""
    user_id = _user_id(user_id)
    account_id = _account_id(account_id)
    counted = _amount(counted_amount, allow_zero=True)
    counted_time = _counted_at(counted_at)
    notes = _text(notes, "Notes", 500)

    denominations_json = None
    if denominations is not None:
        denominations_json = json.dumps(denominations)

    with transaction() as connection:
        cursor = connection.cursor(dictionary=True)
        account = _lock_accounts(
            cursor, user_id, [account_id], allowed_types={"cash"}
        )[account_id]
        expected = account["current_balance"]

        cursor.execute(
            """
            INSERT INTO cash_counts (
                user_id, account_id, counted_at, counted_amount,
                expected_amount, denominations, notes
            ) VALUES (%s, %s, %s, %s, %s, %s, %s)
            """,
            (
                user_id,
                account_id,
                counted_time,
                counted,
                expected,
                denominations_json,
                notes,
            ),
        )
        count_id = cursor.lastrowid
        cursor.close()
        return count_id


def list_cash_counts(user_id, *, limit=None) -> list[dict]:
    """Return the user's cash-count snapshots, newest first."""
    user_id = _user_id(user_id)
    sql = (
        "SELECT id, user_id, account_id, counted_at, counted_amount, "
        "expected_amount, difference, denominations, notes, created_at "
        "FROM cash_counts WHERE user_id = %s ORDER BY counted_at DESC, id DESC"
    )
    params = [user_id]
    if limit is not None:
        if isinstance(limit, bool) or int(limit) <= 0:
            raise ValueError("Limit must be positive.")
        sql += " LIMIT %s"
        params.append(int(limit))

    connection = get_connection()
    try:
        cursor = connection.cursor(dictionary=True)
        cursor.execute(sql, tuple(params))
        rows = cursor.fetchall()
        cursor.close()
        return rows
    finally:
        connection.close()


def get_cash_summary(user_id) -> dict | None:
    """Return the user's default-cash balance, movement totals and latest count."""
    user_id = _user_id(user_id)
    account = get_default_cash_account(user_id)
    if account is None:
        return None

    account_id = account["id"]
    movements = list_movements(user_id, status="active", account_id=account_id)
    received = ZERO
    spent = ZERO
    for movement in movements:
        movement_type = movement["movement_type"]
        if movement_type == "transfer":
            if movement["to_account_id"] == account_id:
                received += movement["amount"]
            elif movement["account_id"] == account_id:
                spent += movement["amount"]
        elif movement_type == "income" and movement["account_id"] == account_id:
            received += movement["amount"]
        elif movement_type == "expense" and movement["account_id"] == account_id:
            spent += movement["amount"]
        elif movement_type == "adjustment":
            if movement["direction"] == "in":
                received += movement["amount"]
            else:
                spent += movement["amount"]

    counts = list_cash_counts(user_id, limit=1)
    latest_count = counts[0] if counts else None
    return {
        "cash_account_id": account_id,
        "expected_balance": account["current_balance"],
        "total_received": received,
        "total_spent": spent,
        "movement_count": len(movements),
        "last_counted_at": latest_count["counted_at"] if latest_count else None,
        "last_counted_amount": latest_count["counted_amount"] if latest_count else None,
        "last_difference": latest_count["difference"] if latest_count else None,
    }
