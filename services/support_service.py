"""User-scoped operations for budgets, goals, recurring payments and settings."""

import json
import re
from datetime import date
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP

from mysql.connector import Error as MySQLError

from config.database import get_connection, transaction
from services import finance_service

TWOPLACES = Decimal("0.01")
MAX_AMOUNT = Decimal("9999999999999.99")
DEFAULT_NOTIFICATIONS = {
    "budget_alerts": True,
    "upcoming_payments": True,
    "weekly_summary": False,
}


def _user_id(value) -> int:
    if isinstance(value, bool):
        raise ValueError("A valid user id is required.")
    try:
        user_id = int(value)
    except (TypeError, ValueError) as exc:
        raise ValueError("A valid user id is required.") from exc
    if user_id <= 0:
        raise ValueError("A valid user id is required.")
    return user_id


def _resource_id(value, field="id") -> int:
    if isinstance(value, bool):
        raise ValueError(f"A valid {field} is required.")
    try:
        resource_id = int(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"A valid {field} is required.") from exc
    if resource_id <= 0:
        raise ValueError(f"A valid {field} is required.")
    return resource_id


def _text(value, field, max_length, *, required=False):
    text = "" if value is None else str(value).strip()
    if required and not text:
        raise ValueError(f"{field} is required.")
    if len(text) > max_length:
        raise ValueError(f"{field} must be at most {max_length} characters.")
    return text or None


def _amount(value, field="amount"):
    if isinstance(value, bool) or value is None:
        raise ValueError(f"Enter a valid {field}.")
    try:
        amount = Decimal(str(value)).quantize(TWOPLACES, rounding=ROUND_HALF_UP)
    except (InvalidOperation, TypeError, ValueError) as exc:
        raise ValueError(f"Enter a valid {field}.") from exc
    if not amount.is_finite() or amount <= 0 or amount > MAX_AMOUNT:
        raise ValueError(f"Enter a valid {field}.")
    return amount


def _period(value):
    text = _text(value, "Period", 7, required=True)
    if not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", text):
        raise ValueError("Period must use YYYY-MM format.")
    return text


def _date(value, field, *, optional=False):
    if optional and value in (None, ""):
        return None
    if isinstance(value, date):
        return value
    try:
        return date.fromisoformat(str(value))
    except (TypeError, ValueError) as exc:
        raise ValueError(f"Enter a valid {field}.") from exc


def _read_one(sql, params):
    connection = get_connection()
    cursor = None
    try:
        cursor = connection.cursor(dictionary=True)
        cursor.execute(sql, params)
        return cursor.fetchone()
    finally:
        if cursor is not None:
            cursor.close()
        connection.close()


def _read_all(sql, params):
    connection = get_connection()
    cursor = None
    try:
        cursor = connection.cursor(dictionary=True)
        cursor.execute(sql, params)
        return cursor.fetchall()
    finally:
        if cursor is not None:
            cursor.close()
        connection.close()


def _budget_period_bounds(period):
    year, month = (int(part) for part in period.split("-"))
    start = date(year, month, 1)
    end = date(year + 1, 1, 1) if month == 12 else date(year, month + 1, 1)
    return start, end


def list_budgets(user_id, period=None):
    user_id = _user_id(user_id)
    period = _period(period or date.today().strftime("%Y-%m"))
    start, end = _budget_period_bounds(period)
    return _read_all(
        """
        SELECT b.id, b.user_id, b.category, b.period, b.monthly_limit,
               COALESCE(SUM(m.amount), 0.00) AS spent,
               b.created_at, b.updated_at
        FROM budgets AS b
        LEFT JOIN money_movements AS m
          ON m.user_id = b.user_id
         AND m.category = b.category
         AND m.movement_type = 'expense'
         AND m.status = 'active'
         AND m.movement_date >= %s
         AND m.movement_date < %s
        WHERE b.user_id = %s AND b.period = %s
        GROUP BY b.id, b.user_id, b.category, b.period, b.monthly_limit,
                 b.created_at, b.updated_at
        ORDER BY b.category
        """,
        (start, end, user_id, period),
    )


def get_budget(user_id, budget_id):
    user_id = _user_id(user_id)
    budget_id = _resource_id(budget_id, "budget id")
    row = _read_one(
        "SELECT period FROM budgets WHERE user_id = %s AND id = %s",
        (user_id, budget_id),
    )
    if row is None:
        raise LookupError("Budget not found.")
    for budget in list_budgets(user_id, row["period"]):
        if budget["id"] == budget_id:
            return budget
    raise LookupError("Budget not found.")


def create_budget(user_id, *, category, period, monthly_limit):
    user_id = _user_id(user_id)
    category = _text(category, "Category", 100, required=True)
    period = _period(period)
    monthly_limit = _amount(monthly_limit, "monthly limit")
    try:
        with transaction() as connection:
            cursor = connection.cursor()
            cursor.execute(
                "INSERT INTO budgets (user_id, category, period, monthly_limit) "
                "VALUES (%s, %s, %s, %s)",
                (user_id, category, period, monthly_limit),
            )
            budget_id = cursor.lastrowid
            cursor.close()
    except MySQLError as exc:
        if getattr(exc, "errno", None) == 1062:
            raise ValueError("A budget already exists for this category and period.") from exc
        raise
    return budget_id


def update_budget(user_id, budget_id, *, category, period, monthly_limit):
    user_id = _user_id(user_id)
    budget_id = _resource_id(budget_id, "budget id")
    category = _text(category, "Category", 100, required=True)
    period = _period(period)
    monthly_limit = _amount(monthly_limit, "monthly limit")
    try:
        with transaction() as connection:
            cursor = connection.cursor()
            cursor.execute(
                "UPDATE budgets SET category = %s, period = %s, monthly_limit = %s "
                "WHERE user_id = %s AND id = %s",
                (category, period, monthly_limit, user_id, budget_id),
            )
            if cursor.rowcount == 0:
                cursor.execute(
                    "SELECT 1 FROM budgets WHERE user_id = %s AND id = %s",
                    (user_id, budget_id),
                )
                if cursor.fetchone() is None:
                    raise LookupError("Budget not found.")
            cursor.close()
    except MySQLError as exc:
        if getattr(exc, "errno", None) == 1062:
            raise ValueError("A budget already exists for this category and period.") from exc
        raise
    return get_budget(user_id, budget_id)


def delete_budget(user_id, budget_id):
    user_id = _user_id(user_id)
    budget_id = _resource_id(budget_id, "budget id")
    with transaction() as connection:
        cursor = connection.cursor()
        cursor.execute(
            "DELETE FROM budgets WHERE user_id = %s AND id = %s",
            (user_id, budget_id),
        )
        if cursor.rowcount != 1:
            raise LookupError("Budget not found.")
        cursor.close()


def list_goals(user_id):
    user_id = _user_id(user_id)
    return _read_all(
        """
        SELECT id, user_id, name, target_amount, saved_amount, deadline, icon,
               color, status, created_at, updated_at
        FROM savings_goals WHERE user_id = %s
        ORDER BY created_at DESC, id DESC
        """,
        (user_id,),
    )


def get_goal(user_id, goal_id):
    user_id = _user_id(user_id)
    goal_id = _resource_id(goal_id, "goal id")
    row = _read_one(
        """
        SELECT id, user_id, name, target_amount, saved_amount, deadline, icon,
               color, status, created_at, updated_at
        FROM savings_goals WHERE user_id = %s AND id = %s
        """,
        (user_id, goal_id),
    )
    if row is None:
        raise LookupError("Goal not found.")
    return row


def create_goal(user_id, *, name, target_amount, deadline=None, icon=None, color=None):
    user_id = _user_id(user_id)
    name = _text(name, "Goal name", 150, required=True)
    target_amount = _amount(target_amount, "target amount")
    deadline = _date(deadline, "deadline", optional=True)
    icon = _text(icon, "Icon", 50)
    color = _text(color, "Color", 50)
    with transaction() as connection:
        cursor = connection.cursor()
        cursor.execute(
            """
            INSERT INTO savings_goals
                (user_id, name, target_amount, saved_amount, deadline, icon, color)
            VALUES (%s, %s, %s, 0.00, %s, %s, %s)
            """,
            (user_id, name, target_amount, deadline, icon, color),
        )
        goal_id = cursor.lastrowid
        cursor.close()
    return goal_id


def update_goal(user_id, goal_id, *, name, target_amount, deadline=None, icon=None, color=None):
    user_id = _user_id(user_id)
    goal_id = _resource_id(goal_id, "goal id")
    name = _text(name, "Goal name", 150, required=True)
    target_amount = _amount(target_amount, "target amount")
    deadline = _date(deadline, "deadline", optional=True)
    icon = _text(icon, "Icon", 50)
    color = _text(color, "Color", 50)
    with transaction() as connection:
        cursor = connection.cursor(dictionary=True)
        cursor.execute(
            "SELECT saved_amount FROM savings_goals "
            "WHERE user_id = %s AND id = %s FOR UPDATE",
            (user_id, goal_id),
        )
        goal = cursor.fetchone()
        if goal is None:
            raise LookupError("Goal not found.")
        status = "completed" if goal["saved_amount"] >= target_amount else "active"
        cursor.execute(
            """
            UPDATE savings_goals
            SET name = %s, target_amount = %s, deadline = %s, icon = %s,
                color = %s, status = %s
            WHERE user_id = %s AND id = %s
            """,
            (name, target_amount, deadline, icon, color, status, user_id, goal_id),
        )
        cursor.close()
    return get_goal(user_id, goal_id)


def delete_goal(user_id, goal_id):
    user_id = _user_id(user_id)
    goal_id = _resource_id(goal_id, "goal id")
    with transaction() as connection:
        cursor = connection.cursor()
        cursor.execute(
            "SELECT id FROM savings_goals WHERE user_id = %s AND id = %s FOR UPDATE",
            (user_id, goal_id),
        )
        if cursor.fetchone() is None:
            raise LookupError("Goal not found.")
        cursor.execute(
            "DELETE FROM goal_contributions WHERE user_id = %s AND goal_id = %s",
            (user_id, goal_id),
        )
        cursor.execute(
            "DELETE FROM savings_goals WHERE user_id = %s AND id = %s",
            (user_id, goal_id),
        )
        cursor.close()


def add_goal_contribution(
    user_id, goal_id, *, amount, contribution_date=None, notes=None
):
    user_id = _user_id(user_id)
    goal_id = _resource_id(goal_id, "goal id")
    amount = _amount(amount, "contribution amount")
    contribution_date = _date(contribution_date or date.today(), "contribution date")
    notes = _text(notes, "Notes", 500)
    with transaction() as connection:
        cursor = connection.cursor(dictionary=True)
        cursor.execute(
            """
            SELECT saved_amount, target_amount
            FROM savings_goals WHERE user_id = %s AND id = %s FOR UPDATE
            """,
            (user_id, goal_id),
        )
        goal = cursor.fetchone()
        if goal is None:
            raise LookupError("Goal not found.")
        cursor.execute(
            """
            INSERT INTO goal_contributions
                (user_id, goal_id, amount, contribution_date, notes)
            VALUES (%s, %s, %s, %s, %s)
            """,
            (user_id, goal_id, amount, contribution_date, notes),
        )
        contribution_id = cursor.lastrowid
        cursor.execute(
            """
            UPDATE savings_goals
            SET status = CASE WHEN saved_amount + %s >= target_amount
                              THEN 'completed' ELSE 'active' END,
                saved_amount = saved_amount + %s
            WHERE user_id = %s AND id = %s
            """,
            (amount, amount, user_id, goal_id),
        )
        cursor.close()
    return contribution_id


def list_goal_contributions(user_id, *, limit=20):
    user_id = _user_id(user_id)
    limit = _resource_id(limit, "limit")
    if limit > 100:
        raise ValueError("Limit is outside the allowed range.")
    return _read_all(
        """
        SELECT c.id, c.user_id, c.goal_id, g.name AS goal_name, c.amount,
               c.contribution_date, c.notes, c.created_at
        FROM goal_contributions AS c
        JOIN savings_goals AS g
          ON g.id = c.goal_id AND g.user_id = c.user_id
        WHERE c.user_id = %s
        ORDER BY c.contribution_date DESC, c.id DESC
        LIMIT %s
        """,
        (user_id, limit),
    )


def list_recurring(user_id):
    user_id = _user_id(user_id)
    return _read_all(
        """
        SELECT id, user_id, name, category, amount, frequency, next_due,
               payment_method, auto_pay, status, icon, created_at, updated_at
        FROM recurring_payments WHERE user_id = %s
        ORDER BY next_due, id
        """,
        (user_id,),
    )


def get_recurring(user_id, recurring_id):
    user_id = _user_id(user_id)
    recurring_id = _resource_id(recurring_id, "recurring payment id")
    row = _read_one(
        """
        SELECT id, user_id, name, category, amount, frequency, next_due,
               payment_method, auto_pay, status, icon, created_at, updated_at
        FROM recurring_payments WHERE user_id = %s AND id = %s
        """,
        (user_id, recurring_id),
    )
    if row is None:
        raise LookupError("Recurring payment not found.")
    return row


def _recurring_fields(*, name, category, amount, frequency, next_due,
                      payment_method=None, auto_pay=False, icon=None):
    name = _text(name, "Payment name", 150, required=True)
    category = _text(category, "Category", 100, required=True)
    amount = _amount(amount)
    frequency = str(frequency or "").strip().lower()
    if frequency not in {"weekly", "monthly", "yearly"}:
        raise ValueError("Unknown recurring frequency.")
    next_due = _date(next_due, "next due date")
    payment_method = _text(payment_method, "Payment method", 30)
    if not isinstance(auto_pay, bool):
        raise ValueError("Auto-pay must be true or false.")
    icon = _text(icon, "Icon", 50)
    return name, category, amount, frequency, next_due, payment_method, auto_pay, icon


def create_recurring(
    user_id, *, name, category, amount, frequency, next_due,
    payment_method=None, auto_pay=False, icon=None
):
    user_id = _user_id(user_id)
    fields = _recurring_fields(
        name=name, category=category, amount=amount, frequency=frequency,
        next_due=next_due, payment_method=payment_method, auto_pay=auto_pay, icon=icon,
    )
    with transaction() as connection:
        cursor = connection.cursor()
        cursor.execute(
            """
            INSERT INTO recurring_payments
                (user_id, name, category, amount, frequency, next_due,
                 payment_method, auto_pay, icon)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
            """,
            (user_id, *fields),
        )
        recurring_id = cursor.lastrowid
        cursor.close()
    return recurring_id


def update_recurring(
    user_id, recurring_id, *, name, category, amount, frequency, next_due,
    payment_method=None, auto_pay=False, icon=None, status=None
):
    user_id = _user_id(user_id)
    recurring_id = _resource_id(recurring_id, "recurring payment id")
    fields = _recurring_fields(
        name=name, category=category, amount=amount, frequency=frequency,
        next_due=next_due, payment_method=payment_method, auto_pay=auto_pay, icon=icon,
    )
    if status is None:
        current = get_recurring(user_id, recurring_id)
        status = current["status"]
    status = str(status).strip().lower()
    if status not in {"upcoming", "paid", "overdue"}:
        raise ValueError("Unknown recurring payment status.")
    with transaction() as connection:
        cursor = connection.cursor()
        cursor.execute(
            """
            UPDATE recurring_payments
            SET name = %s, category = %s, amount = %s, frequency = %s,
                next_due = %s, payment_method = %s, auto_pay = %s, icon = %s,
                status = %s
            WHERE user_id = %s AND id = %s
            """,
            (*fields, status, user_id, recurring_id),
        )
        if cursor.rowcount == 0:
            cursor.execute(
                "SELECT 1 FROM recurring_payments WHERE user_id = %s AND id = %s",
                (user_id, recurring_id),
            )
            if cursor.fetchone() is None:
                raise LookupError("Recurring payment not found.")
        cursor.close()
    return get_recurring(user_id, recurring_id)


def delete_recurring(user_id, recurring_id):
    user_id = _user_id(user_id)
    recurring_id = _resource_id(recurring_id, "recurring payment id")
    with transaction() as connection:
        cursor = connection.cursor()
        cursor.execute(
            "DELETE FROM recurring_payments WHERE user_id = %s AND id = %s",
            (user_id, recurring_id),
        )
        if cursor.rowcount != 1:
            raise LookupError("Recurring payment not found.")
        cursor.close()


def mark_recurring_paid(user_id, recurring_id, *, account_id=None):
    user_id = _user_id(user_id)
    recurring_id = _resource_id(recurring_id, "recurring payment id")
    if account_id is None:
        cash_account = finance_service.get_default_cash_account(user_id)
        if cash_account is None:
            raise LookupError("Default cash account not found.")
        account_id = cash_account["id"]
    previous_status = None
    with transaction() as connection:
        cursor = connection.cursor(dictionary=True)
        cursor.execute(
            """
            SELECT id, name, category, amount, next_due, payment_method, status
            FROM recurring_payments
            WHERE user_id = %s AND id = %s FOR UPDATE
            """,
            (user_id, recurring_id),
        )
        recurring = cursor.fetchone()
        if recurring is None:
            raise LookupError("Recurring payment not found.")
        if recurring["status"] == "paid":
            raise ValueError("This recurring payment is already marked as paid.")
        previous_status = recurring["status"]
        cursor.execute(
            "UPDATE recurring_payments SET status = 'paid' "
            "WHERE user_id = %s AND id = %s",
            (user_id, recurring_id),
        )
        cursor.close()

    movement_date = date.today()
    idempotency_key = f"recurring-{recurring_id}-{recurring['next_due']}"
    try:
        movement_id = finance_service.create_movement(
            user_id,
            movement_type="expense",
            direction="out",
            amount=recurring["amount"],
            account_id=account_id,
            title=recurring["name"],
            category=recurring["category"],
            description="Recurring payment",
            payment_method=recurring["payment_method"] or "AutoPay",
            movement_date=movement_date,
            notes=f"Recurring payment #{recurring_id}",
            idempotency_key=idempotency_key,
            source_reference=idempotency_key,
        )
    except (ValueError, LookupError, MySQLError, RuntimeError):
        _restore_recurring_status(user_id, recurring_id, previous_status)
        raise
    return {
        "recurring": get_recurring(user_id, recurring_id),
        "transaction": finance_service.get_movement(user_id, movement_id),
    }


def _restore_recurring_status(user_id, recurring_id, status):
    with transaction() as connection:
        cursor = connection.cursor()
        cursor.execute(
            "UPDATE recurring_payments SET status = %s "
            "WHERE user_id = %s AND id = %s AND status = 'paid'",
            (status, user_id, recurring_id),
        )
        cursor.close()


def get_profile(user_id):
    user_id = _user_id(user_id)
    row = _read_one(
        """
        SELECT u.id, u.full_name, u.email, u.created_at,
               p.mobile, p.city, p.bio, p.avatar_url
        FROM users AS u
        LEFT JOIN user_profiles AS p ON p.user_id = u.id
        WHERE u.id = %s
        """,
        (user_id,),
    )
    if row is None:
        raise LookupError("User not found.")
    return row


def create_profile(user_id, *, mobile=None):
    user_id = _user_id(user_id)
    mobile = _text(mobile, "Mobile number", 20)
    with transaction() as connection:
        cursor = connection.cursor()
        cursor.execute(
            """
            INSERT INTO user_profiles (user_id, mobile)
            VALUES (%s, %s)
            ON DUPLICATE KEY UPDATE mobile = VALUES(mobile)
            """,
            (user_id, mobile),
        )
        cursor.close()


def update_profile(user_id, data):
    user_id = _user_id(user_id)
    if not isinstance(data, dict):
        raise ValueError("Profile data must be an object.")
    current = get_profile(user_id)
    values = {}
    for field, max_length in (
        ("mobile", 20), ("city", 100), ("bio", 500), ("avatar_url", 500)
    ):
        values[field] = (
            _text(data[field], field.replace("_", " ").title(), max_length)
            if field in data else current[field]
        )
    with transaction() as connection:
        cursor = connection.cursor()
        cursor.execute(
            """
            INSERT INTO user_profiles (user_id, mobile, city, bio, avatar_url)
            VALUES (%s, %s, %s, %s, %s)
            ON DUPLICATE KEY UPDATE mobile = VALUES(mobile), city = VALUES(city),
                bio = VALUES(bio), avatar_url = VALUES(avatar_url)
            """,
            (user_id, values["mobile"], values["city"], values["bio"], values["avatar_url"]),
        )
        cursor.close()
    return get_profile(user_id)


def _decode_notifications(value):
    if value is None:
        return dict(DEFAULT_NOTIFICATIONS)
    if isinstance(value, str):
        value = json.loads(value)
    if not isinstance(value, dict):
        raise ValueError("Stored notification preferences are invalid.")
    return value


def get_settings(user_id):
    user_id = _user_id(user_id)
    row = _read_one(
        """
        SELECT currency, week_start, date_format, theme, notifications,
               created_at, updated_at
        FROM user_settings WHERE user_id = %s
        """,
        (user_id,),
    )
    if row is None:
        return {
            "currency": "INR",
            "week_start": "monday",
            "date_format": "DD MMM YYYY",
            "theme": "light",
            "notifications": dict(DEFAULT_NOTIFICATIONS),
        }
    row["notifications"] = _decode_notifications(row["notifications"])
    return row


def update_settings(user_id, data):
    user_id = _user_id(user_id)
    if not isinstance(data, dict):
        raise ValueError("Settings data must be an object.")
    current = get_settings(user_id)
    currency = str(data.get("currency", current["currency"])).strip().upper()
    if not re.fullmatch(r"[A-Z]{3}", currency):
        raise ValueError("Currency must be a three-letter code.")
    week_start = str(data.get("week_start", current["week_start"])).strip().lower()
    if week_start not in {"monday", "sunday"}:
        raise ValueError("Week start must be Monday or Sunday.")
    date_format = _text(
        data.get("date_format", current["date_format"]), "Date format", 30, required=True
    )
    theme = str(data.get("theme", current["theme"])).strip().lower()
    if theme not in {"light", "dark", "system"}:
        raise ValueError("Unknown theme.")
    notifications = data.get("notifications", current["notifications"])
    if notifications is None:
        notifications = None
    elif not isinstance(notifications, dict) or any(
        key not in DEFAULT_NOTIFICATIONS or not isinstance(value, bool)
        for key, value in notifications.items()
    ):
        raise ValueError("Notification preferences are invalid.")
    else:
        notifications = {
            **DEFAULT_NOTIFICATIONS,
            **notifications,
        }
    encoded_notifications = (
        json.dumps(notifications, separators=(",", ":"))
        if notifications is not None else None
    )
    with transaction() as connection:
        cursor = connection.cursor()
        cursor.execute(
            """
            INSERT INTO user_settings
                (user_id, currency, week_start, date_format, theme, notifications)
            VALUES (%s, %s, %s, %s, %s, %s)
            ON DUPLICATE KEY UPDATE currency = VALUES(currency),
                week_start = VALUES(week_start), date_format = VALUES(date_format),
                theme = VALUES(theme), notifications = VALUES(notifications)
            """,
            (user_id, currency, week_start, date_format, theme, encoded_notifications),
        )
        cursor.close()
    return get_settings(user_id)
