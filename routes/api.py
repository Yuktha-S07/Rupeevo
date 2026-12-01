"""Session-authenticated JSON API for user-scoped financial data."""

from datetime import date, datetime
from decimal import Decimal

from flask import Blueprint, current_app, jsonify, request, session
from flask_wtf.csrf import CSRFError, generate_csrf
from mysql.connector import Error as MySQLError

from config.database import get_connection
from services import finance_service, support_service

api_bp = Blueprint("api", __name__, url_prefix="/api")

TRANSACTION_CATEGORIES = [
    "Food & Dining",
    "Shopping",
    "Transport",
    "Utilities",
    "Entertainment",
    "Subscriptions",
    "Health",
    "Housing",
    "Transfer",
    "Savings",
    "Income",
    "Other",
]
PAYMENT_METHODS = [
    "UPI",
    "Card",
    "Net Banking",
    "AutoPay",
    "NEFT",
    "Cash",
    "Bank",
]
CASH_CATEGORIES = [
    "Bank withdrawal",
    "Cash income",
    "Refund",
    "Groceries",
    "Food & Dining",
    "Transport",
    "Shopping",
    "Bills & Utilities",
    "Transfer to bank",
    "Other",
]


def _json_safe(value):
    """Convert database values to stable JSON representations recursively."""
    if isinstance(value, Decimal):
        return format(value.quantize(Decimal("0.01")), ".2f")
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, dict):
        return {key: _json_safe(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_json_safe(item) for item in value]
    return value


def _json_response(data, status=200):
    return jsonify(_json_safe(data)), status


def _json_body():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        raise ValueError("A JSON object is required.")
    return data


def _value(data, *keys, default=None):
    for key in keys:
        if key in data:
            return data[key]
    return default


def _movement_payload(data, defaults=None):
    defaults = defaults or {}
    movement_type = str(
        _value(data, "movement_type", "type", default=defaults.get("movement_type", ""))
    ).strip().lower()
    direction = _value(data, "direction", default=defaults.get("direction"))
    if movement_type == "income":
        direction = "in"
    elif movement_type in {"expense", "transfer"}:
        direction = "out"

    to_account_id = _value(
        data, "to_account_id", default=defaults.get("to_account_id")
    )
    if (
        movement_type != "transfer"
        and movement_type != defaults.get("movement_type")
        and "to_account_id" not in data
    ):
        to_account_id = None

    return {
        "movement_type": movement_type,
        "direction": direction,
        "amount": _value(data, "amount", default=defaults.get("amount")),
        "account_id": _value(data, "account_id", default=defaults.get("account_id")),
        "to_account_id": to_account_id,
        "title": _value(data, "title", "name", default=defaults.get("title")),
        "category": _value(data, "category", default=defaults.get("category")),
        "description": _value(data, "description", default=defaults.get("description")),
        "payment_method": _value(
            data, "payment_method", "method", default=defaults.get("payment_method")
        ),
        "movement_date": _value(
            data,
            "movement_date",
            "date_iso",
            "date",
            default=defaults.get("movement_date"),
        ),
        "notes": _value(data, "notes", default=defaults.get("notes")),
        "idempotency_key": _value(
            data, "idempotency_key", default=defaults.get("idempotency_key")
        ),
        "source_reference": _value(
            data, "source_reference", default=defaults.get("source_reference")
        ),
    }


def _query_int(name, default, *, minimum):
    raw_value = request.args.get(name)
    if raw_value is None:
        return default
    try:
        value = int(raw_value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{name} must be an integer.") from exc
    if value < minimum:
        raise ValueError(f"{name} is outside the allowed range.")
    return value


@api_bp.before_request
def require_api_session():
    if session.get("user_id") is None:
        return _json_response({"error": "Authentication required."}, 401)
    return None


@api_bp.errorhandler(ValueError)
def invalid_request(_error):
    return _json_response({"error": "Invalid request."}, 400)


@api_bp.errorhandler(LookupError)
def not_found(_error):
    return _json_response({"error": "Resource not found."}, 404)


@api_bp.errorhandler(MySQLError)
def database_unavailable(_error):
    current_app.logger.error("A database error occurred while serving the JSON API.")
    return _json_response({"error": "The database is temporarily unavailable."}, 503)


@api_bp.errorhandler(CSRFError)
def csrf_rejected(_error):
    return _json_response({"error": "CSRF token is missing or invalid."}, 400)


@api_bp.get("/csrf")
def csrf_token():
    return _json_response({"csrf_token": generate_csrf()})


@api_bp.get("/bootstrap")
def bootstrap():
    user_id = session["user_id"]
    connection = get_connection()
    try:
        cursor = connection.cursor(dictionary=True)
        cursor.execute(
            "SELECT id, full_name, email, created_at FROM users WHERE id = %s",
            (user_id,),
        )
        user = cursor.fetchone()
        cursor.close()
    finally:
        connection.close()

    if user is None:
        raise LookupError("User not found.")

    return _json_response(
        {
            "user": user,
            "accounts": finance_service.list_accounts(user_id),
            "movements": finance_service.list_movements(user_id, status="active"),
            "cash_counts": finance_service.list_cash_counts(user_id, limit=10),
            "dashboard_totals": finance_service.get_dashboard_totals(user_id),
            "options": {
                "movement_types": ["income", "expense", "transfer", "adjustment"],
                "account_types": ["bank", "wallet"],
                "directions": ["in", "out"],
                "categories": TRANSACTION_CATEGORIES,
                "payment_methods": PAYMENT_METHODS,
                "cash_categories": CASH_CATEGORIES,
            },
        }
    )


@api_bp.get("/accounts")
def accounts():
    return _json_response(
        {"accounts": finance_service.list_accounts(session["user_id"])}
    )


@api_bp.post("/accounts")
def create_account():
    data = _json_body()
    account_id = finance_service.create_account(
        session["user_id"],
        name=data.get("name"),
        account_type=data.get("account_type"),
        institution=data.get("institution"),
        masked_number=data.get("masked_number"),
        opening_balance=data.get("opening_balance", "0.00"),
    )
    return _json_response(
        {"account": finance_service.get_account(session["user_id"], account_id)}, 201
    )


@api_bp.get("/transactions")
def transactions():
    limit = _query_int("limit", 100, minimum=1)
    offset = _query_int("offset", 0, minimum=0)
    movement_type = request.args.get("type", request.args.get("movement_type"))
    rows = finance_service.list_movements(
        session["user_id"],
        status=request.args.get("status", "active"),
        search=request.args.get("search"),
        date_from=request.args.get("date_from"),
        date_to=request.args.get("date_to"),
        movement_type=movement_type,
        category=request.args.get("category"),
        payment_method=request.args.get("payment_method"),
        account_id=request.args.get("account_id"),
        limit=limit,
        offset=offset,
    )
    return _json_response({"transactions": rows, "limit": limit, "offset": offset})


@api_bp.post("/transactions")
def create_transaction():
    payload = _movement_payload(_json_body())
    movement_id = finance_service.create_movement(session["user_id"], **payload)
    return _json_response(
        {
            "transaction": finance_service.get_movement(
                session["user_id"], movement_id
            )
        },
        201,
    )


@api_bp.put("/transactions/<int:movement_id>")
def replace_transaction(movement_id):
    data = _json_body()
    user_id = session["user_id"]
    existing = finance_service.get_movement(user_id, movement_id, status="active")
    if existing is None:
        raise LookupError("Active movement not found.")
    defaults = {
        "movement_type": existing["movement_type"],
        "direction": existing["direction"],
        "amount": existing["amount"],
        "account_id": existing["account_id"],
        "to_account_id": existing["to_account_id"],
        "title": existing["title"],
        "category": existing["category"],
        "description": existing["description"],
        "payment_method": existing["payment_method"],
        "movement_date": existing["movement_date"],
        "notes": existing["notes"],
        "idempotency_key": existing["idempotency_key"],
        "source_reference": existing["source_reference"],
    }
    replacement_id = finance_service.void_movement(
        user_id,
        movement_id,
        replacement=_movement_payload(data, defaults),
    )
    return _json_response(
        {
            "transaction": finance_service.get_movement(user_id, replacement_id),
            "replaced_movement_id": movement_id,
        }
    )


@api_bp.delete("/transactions/<int:movement_id>")
def delete_transaction(movement_id):
    finance_service.void_movement(session["user_id"], movement_id)
    return _json_response({"voided": True, "movement_id": movement_id})


@api_bp.get("/cash/counts")
def cash_counts():
    limit = _query_int("limit", 10, minimum=1)
    return _json_response(
        {"cash_counts": finance_service.list_cash_counts(session["user_id"], limit=limit)}
    )


@api_bp.get("/cash/summary")
def cash_summary():
    summary = finance_service.get_cash_summary(session["user_id"])
    if summary is None:
        raise LookupError("Default cash account not found.")
    return _json_response(summary)


@api_bp.post("/cash/counts")
def create_cash_count():
    data = _json_body()
    user_id = session["user_id"]
    account_id = data.get("account_id")
    if account_id is None:
        account = finance_service.get_default_cash_account(user_id)
        if account is None:
            raise LookupError("Default cash account not found.")
        account_id = account["id"]
    count_id = finance_service.record_cash_count(
        user_id,
        account_id=account_id,
        counted_amount=data.get("counted_amount"),
        counted_at=data.get("counted_at"),
        denominations=data.get("denominations"),
        notes=data.get("notes"),
    )
    return _json_response({"cash_count_id": count_id}, 201)


@api_bp.get("/cash/entries")
def cash_entries():
    user_id = session["user_id"]
    account = finance_service.get_default_cash_account(user_id)
    if account is None:
        raise LookupError("Default cash account not found.")

    entries = []
    for movement in finance_service.list_movements(
        user_id, status="active", account_id=account["id"]
    ):
        if movement["movement_type"] == "transfer":
            entry_type = "in" if movement["to_account_id"] == account["id"] else "out"
        elif movement["movement_type"] == "adjustment":
            entry_type = movement["direction"]
        else:
            entry_type = movement["direction"]
        entries.append(
            {
                "id": movement["id"],
                "date": movement["movement_date"],
                "date_iso": movement["movement_date"],
                "description": movement["title"],
                "category": movement["category"],
                "type": entry_type,
                "amount": movement["amount"],
                "notes": movement["notes"],
                "account_id": movement["account_id"],
                "to_account_id": movement["to_account_id"],
            }
        )
    return _json_response({"entries": entries})


@api_bp.get("/budgets")
def budgets():
    period = request.args.get("period")
    return _json_response(
        {"budgets": support_service.list_budgets(session["user_id"], period)}
    )


@api_bp.post("/budgets")
def create_budget():
    data = _json_body()
    budget_id = support_service.create_budget(
        session["user_id"],
        category=data.get("category"),
        period=data.get("period"),
        monthly_limit=data.get("monthly_limit"),
    )
    return _json_response(
        {"budget": support_service.get_budget(session["user_id"], budget_id)}, 201
    )


@api_bp.put("/budgets/<int:budget_id>")
def update_budget(budget_id):
    data = _json_body()
    existing = support_service.get_budget(session["user_id"], budget_id)
    budget = support_service.update_budget(
        session["user_id"],
        budget_id,
        category=data.get("category", existing["category"]),
        period=data.get("period", existing["period"]),
        monthly_limit=data.get("monthly_limit", existing["monthly_limit"]),
    )
    return _json_response({"budget": budget})


@api_bp.delete("/budgets/<int:budget_id>")
def delete_budget(budget_id):
    support_service.delete_budget(session["user_id"], budget_id)
    return _json_response({"deleted": True, "budget_id": budget_id})


@api_bp.get("/goals")
def goals():
    user_id = session["user_id"]
    return _json_response(
        {
            "goals": support_service.list_goals(user_id),
            "contributions": support_service.list_goal_contributions(user_id),
        }
    )


@api_bp.post("/goals")
def create_goal():
    data = _json_body()
    goal_id = support_service.create_goal(
        session["user_id"],
        name=data.get("name"),
        target_amount=data.get("target_amount"),
        deadline=data.get("deadline"),
        icon=data.get("icon"),
        color=data.get("color"),
    )
    return _json_response(
        {"goal": support_service.get_goal(session["user_id"], goal_id)}, 201
    )


@api_bp.put("/goals/<int:goal_id>")
def update_goal(goal_id):
    data = _json_body()
    existing = support_service.get_goal(session["user_id"], goal_id)
    goal = support_service.update_goal(
        session["user_id"],
        goal_id,
        name=data.get("name", existing["name"]),
        target_amount=data.get("target_amount", existing["target_amount"]),
        deadline=data.get("deadline", existing["deadline"]),
        icon=data.get("icon", existing["icon"]),
        color=data.get("color", existing["color"]),
    )
    return _json_response({"goal": goal})


@api_bp.delete("/goals/<int:goal_id>")
def delete_goal(goal_id):
    support_service.delete_goal(session["user_id"], goal_id)
    return _json_response({"deleted": True, "goal_id": goal_id})


@api_bp.post("/goals/<int:goal_id>/contributions")
def add_goal_contribution(goal_id):
    data = _json_body()
    contribution_id = support_service.add_goal_contribution(
        session["user_id"],
        goal_id,
        amount=data.get("amount"),
        contribution_date=data.get("contribution_date"),
        notes=data.get("notes"),
    )
    return _json_response(
        {
            "contribution_id": contribution_id,
            "goal": support_service.get_goal(session["user_id"], goal_id),
        },
        201,
    )


@api_bp.get("/recurring")
def recurring():
    return _json_response(
        {"recurring": support_service.list_recurring(session["user_id"])}
    )


@api_bp.post("/recurring")
def create_recurring():
    data = _json_body()
    recurring_id = support_service.create_recurring(
        session["user_id"],
        name=data.get("name"),
        category=data.get("category"),
        amount=data.get("amount"),
        frequency=data.get("frequency"),
        next_due=data.get("next_due"),
        payment_method=data.get("payment_method"),
        auto_pay=data.get("auto_pay", False),
        icon=data.get("icon"),
    )
    return _json_response(
        {"recurring": support_service.get_recurring(session["user_id"], recurring_id)},
        201,
    )


@api_bp.put("/recurring/<int:recurring_id>")
def update_recurring(recurring_id):
    data = _json_body()
    existing = support_service.get_recurring(session["user_id"], recurring_id)
    recurring_payment = support_service.update_recurring(
        session["user_id"],
        recurring_id,
        name=data.get("name", existing["name"]),
        category=data.get("category", existing["category"]),
        amount=data.get("amount", existing["amount"]),
        frequency=data.get("frequency", existing["frequency"]),
        next_due=data.get("next_due", existing["next_due"]),
        payment_method=data.get("payment_method", existing["payment_method"]),
        auto_pay=data.get("auto_pay", bool(existing["auto_pay"])),
        icon=data.get("icon", existing["icon"]),
        status=existing["status"],
    )
    return _json_response({"recurring": recurring_payment})


@api_bp.delete("/recurring/<int:recurring_id>")
def delete_recurring(recurring_id):
    support_service.delete_recurring(session["user_id"], recurring_id)
    return _json_response({"deleted": True, "recurring_id": recurring_id})


@api_bp.post("/recurring/<int:recurring_id>/mark-paid")
def mark_recurring_paid(recurring_id):
    data = _json_body()
    return _json_response(
        support_service.mark_recurring_paid(
            session["user_id"], recurring_id, account_id=data.get("account_id")
        )
    )


@api_bp.get("/profile")
def profile():
    return _json_response(
        {"profile": support_service.get_profile(session["user_id"])}
    )


@api_bp.put("/profile")
def update_profile():
    return _json_response(
        {"profile": support_service.update_profile(session["user_id"], _json_body())}
    )


@api_bp.get("/settings")
def settings():
    return _json_response(
        {"settings": support_service.get_settings(session["user_id"])}
    )


@api_bp.put("/settings")
def update_settings():
    return _json_response(
        {"settings": support_service.update_settings(session["user_id"], _json_body())}
    )
