"""Integration tests for the session-authenticated JSON API."""

import unittest
import uuid
from datetime import date
from decimal import Decimal

from dotenv import load_dotenv
from werkzeug.security import generate_password_hash

load_dotenv()

from app import create_app  # noqa: E402
from config.database import get_connection  # noqa: E402
from services import finance_service  # noqa: E402
from services.user_service import create_user  # noqa: E402


class ApiIntegrationTests(unittest.TestCase):
    @staticmethod
    def _counts():
        connection = get_connection()
        try:
            cursor = connection.cursor()
            counts = {}
            for table in ("users", "accounts", "money_movements", "cash_counts"):
                cursor.execute(f"SELECT COUNT(*) FROM `{table}`")
                counts[table] = cursor.fetchone()[0]
            cursor.close()
            return counts
        finally:
            connection.close()

    @classmethod
    def setUpClass(cls):
        cls.initial_counts = cls._counts()
        suffix = uuid.uuid4().hex
        cls.email_a = f"rupeevo-api-a-{suffix}@example.invalid"
        cls.email_b = f"rupeevo-api-b-{suffix}@example.invalid"
        cls.user_a = create_user(
            "API Test User A",
            cls.email_a,
            generate_password_hash("TestPass123!"),
        )
        cls.user_b = create_user(
            "API Test User B",
            cls.email_b,
            generate_password_hash("TestPass123!"),
        )
        cls.account_a = finance_service.create_account(
            cls.user_a,
            name="API Test Bank A",
            account_type="bank",
            opening_balance="1000.00",
        )
        cls.account_b = finance_service.create_account(
            cls.user_b,
            name="API Test Bank B",
            account_type="bank",
            opening_balance="2000.00",
        )
        cls.other_user_movement = finance_service.create_movement(
            cls.user_b,
            movement_type="expense",
            direction="out",
            amount="5.00",
            account_id=cls.account_b,
            title=f"private-{suffix}",
            movement_date=date.today(),
        )

    @classmethod
    def tearDownClass(cls):
        with get_connection() as connection:
            try:
                connection.start_transaction()
                cursor = connection.cursor()
                for user_id, email in (
                    (cls.user_a, cls.email_a),
                    (cls.user_b, cls.email_b),
                ):
                    cursor.execute(
                        "UPDATE money_movements SET replaces_movement_id = NULL "
                        "WHERE user_id = %s",
                        (user_id,),
                    )
                    cursor.execute("DELETE FROM cash_counts WHERE user_id = %s", (user_id,))
                    cursor.execute(
                        "DELETE FROM money_movements WHERE user_id = %s", (user_id,)
                    )
                    cursor.execute("DELETE FROM accounts WHERE user_id = %s", (user_id,))
                    cursor.execute(
                        "DELETE FROM users WHERE id = %s AND email = %s",
                        (user_id, email),
                    )
                connection.commit()
                cursor.close()
            except Exception:
                connection.rollback()
                raise

        remaining = cls._counts()
        if remaining != cls.initial_counts:
            raise AssertionError(
                f"Temporary cleanup incomplete. Before={cls.initial_counts} "
                f"after={remaining}"
            )

    def setUp(self):
        self.app = create_app()
        self.app.config.update(TESTING=True)
        self.client = self.app.test_client()

    def _login_as(self, user_id):
        with self.client.session_transaction() as flask_session:
            flask_session["user_id"] = user_id

    def _csrf_headers(self):
        response = self.client.get("/api/csrf")
        self.assertEqual(response.status_code, 200)
        return {"X-CSRFToken": response.get_json()["csrf_token"]}

    def _post(self, path, body):
        return self.client.post(path, json=body, headers=self._csrf_headers())

    def _balance(self, user_id, account_id):
        account = finance_service.get_account(user_id, account_id)
        self.assertIsNotNone(account)
        return account["current_balance"]

    def _movement(self, movement_type="expense", amount="10.00", **extra):
        payload = {
            "movement_type": movement_type,
            "amount": amount,
            "account_id": self.account_a,
            "movement_date": date.today().isoformat(),
            "title": f"API movement {uuid.uuid4().hex}",
        }
        payload.update(extra)
        return payload

    def test_01_unauthenticated_bootstrap_returns_json_401(self):
        response = self.client.get("/api/bootstrap")
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.get_json()["error"], "Authentication required.")

    def test_02_bootstrap_returns_only_the_session_users_data(self):
        self._login_as(self.user_a)
        response = self.client.get("/api/bootstrap")
        self.assertEqual(response.status_code, 200)
        data = response.get_json()

        self.assertEqual(data["user"]["id"], self.user_a)
        self.assertEqual(data["user"]["email"], self.email_a)
        self.assertEqual(
            {account["id"] for account in data["accounts"]},
            {self.account_a, finance_service.get_default_cash_account(self.user_a)["id"]},
        )
        self.assertNotIn(self.account_b, {row["id"] for row in data["accounts"]})
        self.assertNotIn(
            self.other_user_movement, {row["id"] for row in data["movements"]}
        )
        self.assertIn("dashboard_totals", data)
        self.assertIn("cash_counts", data)
        self.assertIn("categories", data["options"])

    def test_03_state_change_without_csrf_is_rejected(self):
        self._login_as(self.user_a)
        response = self.client.post(
            "/api/transactions", json=self._movement()
        )
        self.assertIn(response.status_code, (400, 403))

    def test_04_csrf_protected_post_creates_transaction_and_updates_balance(self):
        self._login_as(self.user_a)
        before = self._balance(self.user_a, self.account_a)
        response = self._post(
            "/api/transactions",
            {
                "type": "expense",
                "amount": "23.45",
                "account_id": self.account_a,
                "name": "Legacy UI expense",
                "date_iso": date.today().isoformat(),
                "method": "UPI",
            },
        )
        self.assertEqual(response.status_code, 201, response.get_data(as_text=True))
        transaction = response.get_json()["transaction"]
        self.assertEqual(transaction["title"], "Legacy UI expense")
        self.assertEqual(transaction["amount"], "23.45")
        self.assertEqual(self._balance(self.user_a, self.account_a), before - Decimal("23.45"))

    def test_05_put_voids_original_and_creates_replacement(self):
        self._login_as(self.user_a)
        create_response = self._post(
            "/api/transactions", self._movement(amount="20.00")
        )
        original_id = create_response.get_json()["transaction"]["id"]
        response = self.client.put(
            f"/api/transactions/{original_id}",
            json={"amount": "35.00", "name": "Corrected expense"},
            headers=self._csrf_headers(),
        )
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        replacement_id = response.get_json()["transaction"]["id"]

        original = finance_service.get_movement(self.user_a, original_id)
        replacement = finance_service.get_movement(self.user_a, replacement_id)
        self.assertEqual(original["status"], "voided")
        self.assertEqual(replacement["status"], "active")
        self.assertEqual(replacement["replaces_movement_id"], original_id)
        self.assertEqual(replacement["amount"], Decimal("35.00"))

    def test_06_delete_voids_movement_and_reverses_balance(self):
        self._login_as(self.user_a)
        before = self._balance(self.user_a, self.account_a)
        create_response = self._post(
            "/api/transactions", self._movement(amount="18.25")
        )
        movement_id = create_response.get_json()["transaction"]["id"]
        self.assertEqual(self._balance(self.user_a, self.account_a), before - Decimal("18.25"))

        response = self.client.delete(
            f"/api/transactions/{movement_id}", headers=self._csrf_headers()
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self._balance(self.user_a, self.account_a), before)
        self.assertEqual(
            finance_service.get_movement(self.user_a, movement_id)["status"], "voided"
        )

    def test_07_cash_count_does_not_change_any_account_balance(self):
        self._login_as(self.user_a)
        balances_before = {
            account["id"]: account["current_balance"]
            for account in finance_service.list_accounts(self.user_a)
        }
        response = self._post(
            "/api/cash/counts",
            {"counted_amount": "12.34", "notes": "API count test"},
        )
        self.assertEqual(response.status_code, 201, response.get_data(as_text=True))
        balances_after = {
            account["id"]: account["current_balance"]
            for account in finance_service.list_accounts(self.user_a)
        }
        self.assertEqual(balances_after, balances_before)
        self.assertEqual(len(finance_service.list_cash_counts(self.user_a)), 1)

    def test_08_user_cannot_read_or_modify_another_users_records(self):
        self._login_as(self.user_a)
        accounts_response = self.client.get("/api/accounts")
        self.assertEqual(accounts_response.status_code, 200)
        self.assertNotIn(
            self.account_b,
            {row["id"] for row in accounts_response.get_json()["accounts"]},
        )
        transactions_response = self.client.get(
            "/api/transactions?status=all"
        )
        self.assertNotIn(
            self.other_user_movement,
            {row["id"] for row in transactions_response.get_json()["transactions"]},
        )

        csrf = self._csrf_headers()
        update_response = self.client.put(
            f"/api/transactions/{self.other_user_movement}",
            json={"title": "Unauthorized edit"},
            headers=csrf,
        )
        delete_response = self.client.delete(
            f"/api/transactions/{self.other_user_movement}", headers=csrf
        )
        create_response = self.client.post(
            "/api/transactions",
            json=self._movement(account_id=self.account_b),
            headers=csrf,
        )
        self.assertEqual(update_response.status_code, 404)
        self.assertEqual(delete_response.status_code, 404)
        self.assertEqual(create_response.status_code, 404)
        self.assertEqual(
            finance_service.get_movement(self.user_b, self.other_user_movement)["status"],
            "active",
        )

    def test_09_transaction_filters_search_and_pagination_are_user_scoped(self):
        self._login_as(self.user_a)
        marker = f"scope-{uuid.uuid4().hex}"
        first = self._movement(
            amount="7.00",
            title=f"{marker} first",
            category="Utilities",
            payment_method="UPI",
        )
        second = self._movement(
            amount="8.00",
            title=f"{marker} second",
            category="Utilities",
            payment_method="UPI",
        )
        first_id = self._post("/api/transactions", first).get_json()["transaction"]["id"]
        second_id = self._post("/api/transactions", second).get_json()["transaction"]["id"]
        finance_service.create_movement(
            self.user_b,
            movement_type="expense",
            direction="out",
            amount="9.00",
            account_id=self.account_b,
            title=f"{marker} other user",
            category="Utilities",
            payment_method="UPI",
            movement_date=date.today(),
        )

        filters = {
            "search": marker,
            "date_from": date.today().isoformat(),
            "date_to": date.today().isoformat(),
            "type": "expense",
            "category": "Utilities",
            "payment_method": "UPI",
            "account_id": str(self.account_a),
            "status": "active",
            "limit": "1",
            "offset": "0",
        }
        response = self.client.get("/api/transactions", query_string=filters)
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        page_one = response.get_json()
        self.assertEqual(len(page_one["transactions"]), 1)
        self.assertEqual(page_one["transactions"][0]["id"], second_id)

        filters["offset"] = "1"
        page_two = self.client.get("/api/transactions", query_string=filters).get_json()
        self.assertEqual([row["id"] for row in page_two["transactions"]], [first_id])

    def test_10_account_creation_allows_bank_wallet_but_not_cash(self):
        self._login_as(self.user_a)
        response = self._post(
            "/api/accounts",
            {
                "name": "New API Wallet",
                "account_type": "wallet",
                "institution": "Test Wallet Co.",
                "masked_number": "••1234",
                "opening_balance": "42.50",
            },
        )
        self.assertEqual(response.status_code, 201, response.get_data(as_text=True))
        account = response.get_json()["account"]
        self.assertEqual(account["account_type"], "wallet")
        self.assertEqual(account["opening_balance"], "42.50")
        self.assertEqual(account["current_balance"], "42.50")

        rejected = self._post(
            "/api/accounts", {"name": "Not allowed", "account_type": "cash"}
        )
        self.assertEqual(rejected.status_code, 400)


if __name__ == "__main__":
    unittest.main(verbosity=2)
