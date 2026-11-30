"""Integration tests for the database-backed dashboard and transactions pages."""

import unittest
import uuid

from dotenv import load_dotenv
from flask.signals import template_rendered
from werkzeug.security import generate_password_hash

load_dotenv()

from app import create_app  # noqa: E402
from config.database import get_connection, transaction  # noqa: E402
from services import finance_service  # noqa: E402
from services.user_service import create_user  # noqa: E402


class UiApiIntegrationTests(unittest.TestCase):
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
        cls.email_a = f"rupeevo-ui-a-{suffix}@example.invalid"
        cls.email_b = f"rupeevo-ui-b-{suffix}@example.invalid"
        cls.title_a = f"UI user A income {suffix}"
        cls.title_b = f"UI user B expense {suffix}"
        cls.user_a = create_user(
            "UI Test User A",
            cls.email_a,
            generate_password_hash("TestPass123!"),
        )
        cls.user_b = create_user(
            "UI Test User B",
            cls.email_b,
            generate_password_hash("TestPass123!"),
        )
        cls.cash_a = finance_service.get_default_cash_account(cls.user_a)["id"]
        cls.cash_b = finance_service.get_default_cash_account(cls.user_b)["id"]
        cls.movement_a = finance_service.create_movement(
            cls.user_a,
            movement_type="income",
            direction="in",
            amount="123.45",
            account_id=cls.cash_a,
            title=cls.title_a,
            description="Temporary dashboard income",
            movement_date="2026-11-30",
        )
        cls.movement_b = finance_service.create_movement(
            cls.user_b,
            movement_type="expense",
            direction="out",
            amount="9.87",
            account_id=cls.cash_b,
            title=cls.title_b,
            description="Private temporary expense",
            movement_date="2026-11-30",
        )

    @classmethod
    def tearDownClass(cls):
        with transaction() as connection:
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
            cursor.close()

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

    def test_dashboard_receives_real_totals_and_movements(self):
        self._login_as(self.user_a)
        captured = {}

        def capture_template(_sender, template, context, **_extra):
            if template.name == "dashboard.html":
                captured.update(context)

        with template_rendered.connected_to(capture_template, self.app):
            response = self.client.get("/dashboard")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            captured["summary"], finance_service.get_dashboard_totals(self.user_a)
        )
        self.assertIn(
            self.movement_a,
            {movement["id"] for movement in captured["transactions"]},
        )
        self.assertNotIn(
            self.movement_b,
            {movement["id"] for movement in captured["transactions"]},
        )

    def test_pages_include_csrf_and_api_client_without_old_globals(self):
        self._login_as(self.user_a)
        for path in ("/dashboard", "/transactions"):
            with self.subTest(path=path):
                response = self.client.get(path)
                self.assertEqual(response.status_code, 200)
                html = response.get_data(as_text=True)
                self.assertIn(
                    '<meta name="csrf-token" content="',
                    html,
                )
                self.assertIn("/static/js/api-client.js", html)
                self.assertNotIn("RUPEEVO_TRANSACTIONS_STORAGE_KEY", html)
                self.assertNotIn("window.RUPEEVO_TRANSACTIONS", html)

    def test_another_users_movement_is_not_in_dashboard_response(self):
        self._login_as(self.user_b)
        response = self.client.get("/dashboard")
        html = response.get_data(as_text=True)
        self.assertEqual(response.status_code, 200)
        self.assertIn(self.title_b, html)
        self.assertNotIn(self.title_a, html)


if __name__ == "__main__":
    unittest.main(verbosity=2)
