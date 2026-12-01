"""Integration tests for the Phase 2 support-data API and pages."""

import unittest
import re
import uuid
from datetime import date
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import patch

from dotenv import load_dotenv
from werkzeug.security import generate_password_hash

load_dotenv()

from app import create_app  # noqa: E402
from config.database import get_connection, transaction  # noqa: E402
from services import finance_service, support_service  # noqa: E402
from services.user_service import create_user  # noqa: E402


TABLES = (
    "users",
    "accounts",
    "money_movements",
    "cash_counts",
    "budgets",
    "savings_goals",
    "goal_contributions",
    "recurring_payments",
    "user_profiles",
    "user_settings",
)


class SupportDataIntegrationTests(unittest.TestCase):
    @staticmethod
    def _counts():
        connection = get_connection()
        try:
            cursor = connection.cursor()
            counts = {}
            for table in TABLES:
                cursor.execute(f"SELECT COUNT(*) FROM `{table}`")
                counts[table] = cursor.fetchone()[0]
            cursor.close()
            return counts
        finally:
            connection.close()

    @classmethod
    def setUpClass(cls):
        cls.initial_counts = cls._counts()
        cls.extra_users = []
        suffix = uuid.uuid4().hex
        cls.email_a = f"rupeevo-support-a-{suffix}@example.invalid"
        cls.email_b = f"rupeevo-support-b-{suffix}@example.invalid"
        cls.user_a = create_user(
            "Support Test User A",
            cls.email_a,
            generate_password_hash("TestPass123!"),
        )
        cls.user_b = create_user(
            "Support Test User B",
            cls.email_b,
            generate_password_hash("TestPass123!"),
        )
        support_service.create_profile(cls.user_a, mobile="9876543210")
        support_service.create_profile(cls.user_b, mobile="9876543211")
        cls.bank_a = finance_service.create_account(
            cls.user_a,
            name="Support Test Bank A",
            account_type="bank",
            opening_balance="1000.00",
        )
        cls.bank_b = finance_service.create_account(
            cls.user_b,
            name="Support Test Bank B",
            account_type="bank",
            opening_balance="1000.00",
        )

    @classmethod
    def tearDownClass(cls):
        with transaction() as connection:
            cursor = connection.cursor()
            temporary_users = [
                (cls.user_a, cls.email_a),
                (cls.user_b, cls.email_b),
                *cls.extra_users,
            ]
            for user_id, email in temporary_users:
                cursor.execute(
                    "UPDATE money_movements SET replaces_movement_id = NULL "
                    "WHERE user_id = %s",
                    (user_id,),
                )
                cursor.execute("DELETE FROM goal_contributions WHERE user_id = %s", (user_id,))
                cursor.execute("DELETE FROM savings_goals WHERE user_id = %s", (user_id,))
                cursor.execute("DELETE FROM budgets WHERE user_id = %s", (user_id,))
                cursor.execute("DELETE FROM recurring_payments WHERE user_id = %s", (user_id,))
                cursor.execute("DELETE FROM user_profiles WHERE user_id = %s", (user_id,))
                cursor.execute("DELETE FROM user_settings WHERE user_id = %s", (user_id,))
                cursor.execute("DELETE FROM cash_counts WHERE user_id = %s", (user_id,))
                cursor.execute("DELETE FROM money_movements WHERE user_id = %s", (user_id,))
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

    def _csrf_headers(self):
        response = self.client.get("/api/csrf")
        self.assertEqual(response.status_code, 200)
        return {"X-CSRFToken": response.get_json()["csrf_token"]}

    def _write(self, method, path, body=None):
        return self.client.open(
            path,
            method=method,
            json=body,
            headers=self._csrf_headers(),
        )

    def _expense(self, user_id, account_id, amount, category):
        return finance_service.create_movement(
            user_id,
            movement_type="expense",
            direction="out",
            amount=amount,
            account_id=account_id,
            title=f"Support test {category}",
            category=category,
            movement_date=date.today(),
        )

    def test_a_budget_crud_spent_is_computed_and_user_scoped(self):
        self._login_as(self.user_a)
        period = date.today().strftime("%Y-%m")
        self._expense(self.user_a, self.bank_a, "35.25", "Food")
        self._expense(self.user_b, self.bank_b, "88.00", "Food")

        created = self._write(
            "POST",
            "/api/budgets",
            {"category": "Food", "period": period, "monthly_limit": "200.00"},
        )
        self.assertEqual(created.status_code, 201, created.get_data(as_text=True))
        budget = created.get_json()["budget"]
        self.assertEqual(budget["spent"], "35.25")
        self.assertEqual(budget["monthly_limit"], "200.00")

        listed = self.client.get(f"/api/budgets?period={period}").get_json()["budgets"]
        self.assertEqual([row["id"] for row in listed], [budget["id"]])
        self.assertEqual(listed[0]["spent"], "35.25")

        updated = self._write(
            "PUT",
            f"/api/budgets/{budget['id']}",
            {"category": "Dining", "period": period, "monthly_limit": "250.00"},
        )
        self.assertEqual(updated.status_code, 200, updated.get_data(as_text=True))
        self.assertEqual(updated.get_json()["budget"]["category"], "Dining")
        self.assertEqual(updated.get_json()["budget"]["spent"], "0.00")

        deleted = self._write("DELETE", f"/api/budgets/{budget['id']}")
        self.assertEqual(deleted.status_code, 200, deleted.get_data(as_text=True))
        self.assertEqual(self.client.get(f"/api/budgets?period={period}").get_json()["budgets"], [])

    def test_b_goal_contribution_is_atomic_and_does_not_change_balances(self):
        self._login_as(self.user_a)
        before = finance_service.get_account(self.user_a, self.bank_a)["current_balance"]
        created = self._write(
            "POST",
            "/api/goals",
            {"name": "Test reserve", "target_amount": "50.00", "deadline": None},
        )
        self.assertEqual(created.status_code, 201, created.get_data(as_text=True))
        goal = created.get_json()["goal"]
        self.assertEqual(goal["saved_amount"], "0.00")

        contribution = self._write(
            "POST",
            f"/api/goals/{goal['id']}/contributions",
            {"amount": "30.25", "contribution_date": date.today().isoformat(), "notes": "Test"},
        )
        self.assertEqual(contribution.status_code, 201, contribution.get_data(as_text=True))
        self.assertEqual(contribution.get_json()["goal"]["saved_amount"], "30.25")
        self.assertEqual(
            finance_service.get_account(self.user_a, self.bank_a)["current_balance"],
            before,
        )
        contributions = support_service.list_goal_contributions(self.user_a)
        self.assertEqual(
            sum((item["amount"] for item in contributions), Decimal("0.00")),
            Decimal("30.25"),
        )

        edited = self._write(
            "PUT",
            f"/api/goals/{goal['id']}",
            {"name": "Updated reserve", "target_amount": "25.00"},
        )
        self.assertEqual(edited.status_code, 200, edited.get_data(as_text=True))
        self.assertEqual(edited.get_json()["goal"]["status"], "completed")
        self.assertEqual(edited.get_json()["goal"]["saved_amount"], "30.25")

        deleted = self._write("DELETE", f"/api/goals/{goal['id']}")
        self.assertEqual(deleted.status_code, 200, deleted.get_data(as_text=True))
        self.assertNotIn(
            goal["id"],
            [item["id"] for item in self.client.get("/api/goals").get_json()["goals"]],
        )
        self.assertFalse(
            any(
                item["goal_id"] == goal["id"]
                for item in support_service.list_goal_contributions(self.user_a)
            )
        )

    def test_c_recurring_crud_and_mark_paid_creates_expense(self):
        self._login_as(self.user_a)
        before = finance_service.get_account(self.user_a, self.bank_a)["current_balance"]
        created = self._write(
            "POST",
            "/api/recurring",
            {
                "name": "Test Internet",
                "category": "Utilities",
                "amount": "55.25",
                "frequency": "monthly",
                "next_due": date.today().isoformat(),
                "payment_method": "Bank",
                "auto_pay": False,
            },
        )
        self.assertEqual(created.status_code, 201, created.get_data(as_text=True))
        recurring = created.get_json()["recurring"]

        updated = self._write(
            "PUT",
            f"/api/recurring/{recurring['id']}",
            {
                "name": recurring["name"],
                "category": recurring["category"],
                "amount": recurring["amount"],
                "frequency": recurring["frequency"],
                "next_due": date.today().isoformat(),
                "payment_method": "Bank",
                "auto_pay": True,
            },
        )
        self.assertEqual(updated.status_code, 200, updated.get_data(as_text=True))
        self.assertEqual(updated.get_json()["recurring"]["auto_pay"], 1)

        paid = self._write(
            "POST",
            f"/api/recurring/{recurring['id']}/mark-paid",
            {"account_id": self.bank_a},
        )
        self.assertEqual(paid.status_code, 200, paid.get_data(as_text=True))
        transaction = paid.get_json()["transaction"]
        self.assertEqual(transaction["movement_type"], "expense")
        self.assertEqual(transaction["amount"], "55.25")
        self.assertEqual(
            finance_service.get_account(self.user_a, self.bank_a)["current_balance"],
            before - Decimal("55.25"),
        )
        repeated = self._write(
            "POST",
            f"/api/recurring/{recurring['id']}/mark-paid",
            {"account_id": self.bank_a},
        )
        self.assertEqual(repeated.status_code, 400)

        deleted = self._write("DELETE", f"/api/recurring/{recurring['id']}")
        self.assertEqual(deleted.status_code, 200, deleted.get_data(as_text=True))

    def test_d_profile_and_settings_save_and_reload(self):
        self._login_as(self.user_a)
        profile = self.client.get("/api/profile").get_json()["profile"]
        self.assertEqual(profile["mobile"], "9876543210")
        self.assertEqual(profile["email"], self.email_a)
        saved_profile = self._write(
            "PUT",
            "/api/profile",
            {"mobile": "9876500000", "city": "Pune", "bio": "Test profile"},
        )
        self.assertEqual(saved_profile.status_code, 200, saved_profile.get_data(as_text=True))
        self.assertEqual(self.client.get("/api/profile").get_json()["profile"]["city"], "Pune")

        defaults = self.client.get("/api/settings").get_json()["settings"]
        self.assertEqual(defaults["currency"], "INR")
        saved_settings = self._write(
            "PUT",
            "/api/settings",
            {
                "currency": "USD",
                "week_start": "sunday",
                "date_format": "MM/DD/YYYY",
                "theme": "system",
                "notifications": {
                    "budget_alerts": False,
                    "upcoming_payments": True,
                    "weekly_summary": True,
                },
            },
        )
        self.assertEqual(saved_settings.status_code, 200, saved_settings.get_data(as_text=True))
        reloaded = self.client.get("/api/settings").get_json()["settings"]
        self.assertEqual(reloaded["currency"], "USD")
        self.assertEqual(reloaded["week_start"], "sunday")
        self.assertFalse(reloaded["notifications"]["budget_alerts"])
        self.assertTrue(reloaded["notifications"]["weekly_summary"])

    def test_e_users_cannot_read_or_modify_each_others_support_data(self):
        period = date.today().strftime("%Y-%m")
        budget_id = support_service.create_budget(
            self.user_b, category="Private", period=period, monthly_limit="10.00"
        )
        goal_id = support_service.create_goal(
            self.user_b, name="Private goal", target_amount="20.00"
        )
        recurring_id = support_service.create_recurring(
            self.user_b,
            name="Private recurring",
            category="Other",
            amount="5.00",
            frequency="monthly",
            next_due=date.today(),
        )

        self._login_as(self.user_a)
        self.assertEqual(
            self.client.get(f"/api/budgets?period={period}").get_json()["budgets"], []
        )
        self.assertEqual(self.client.get("/api/goals").get_json()["goals"], [])
        self.assertEqual(self.client.get("/api/recurring").get_json()["recurring"], [])
        self.assertEqual(
            self._write("PUT", f"/api/budgets/{budget_id}", {"category": "Changed"}).status_code,
            404,
        )
        self.assertEqual(self._write("DELETE", f"/api/goals/{goal_id}").status_code, 404)
        self.assertEqual(
            self._write("POST", f"/api/goals/{goal_id}/contributions", {"amount": "1.00"}).status_code,
            404,
        )
        self.assertEqual(self._write("DELETE", f"/api/recurring/{recurring_id}").status_code, 404)
        self.assertEqual(
            self.client.get("/api/profile").get_json()["profile"]["email"], self.email_a
        )
        self.assertEqual(
            support_service.get_settings(self.user_b)["currency"], "INR"
        )

    def test_f_support_page_templates_use_api_bridge_and_real_data(self):
        self._login_as(self.user_a)
        pages = {
            "/budgets": "budgets.js",
            "/goals": "savings.js",
            "/recurring": "recurring.js",
            "/profile": "account-settings.js",
            "/settings": "account-settings.js",
        }
        for path, script in pages.items():
            with self.subTest(path=path):
                response = self.client.get(path)
                self.assertEqual(response.status_code, 200)
                html = response.get_data(as_text=True)
                self.assertIn("api-client.js", html)
                self.assertIn(script, html)
                self.assertNotIn("Aarav Sharma", html)
                self.assertNotIn("Netflix", html)
        profile_html = self.client.get("/profile").get_data(as_text=True)
        self.assertIn(self.email_a, profile_html)
        self.assertIn("csrf-token", profile_html)

    def test_g_csrf_is_required_for_support_writes(self):
        self._login_as(self.user_a)
        response = self.client.post(
            "/api/budgets",
            json={
                "category": "No token",
                "period": date.today().strftime("%Y-%m"),
                "monthly_limit": "10.00",
            },
        )
        self.assertIn(response.status_code, (400, 403))

    def test_h_registration_persists_validated_mobile_in_profile_table(self):
        response = self.client.get("/register")
        self.assertEqual(response.status_code, 200)
        match = re.search(
            r'name="csrf_token"[^>]*value="([^"]+)"',
            response.get_data(as_text=True),
        )
        self.assertIsNotNone(match)
        email = f"rupeevo-register-{uuid.uuid4().hex}@example.invalid"
        with patch(
            "routes.auth.validate_email_address",
            return_value=SimpleNamespace(normalized=email),
        ):
            registered = self.client.post(
                "/register",
                data={
                    "csrf_token": match.group(1),
                    "full_name": "Temporary Registered User",
                    "email": email,
                    "mobile": "+91 98765 40000",
                    "password": "TestPass123!",
                    "confirm_password": "TestPass123!",
                    "terms": "y",
                    "submit": "Create account",
                },
            )
        with self.client.session_transaction() as flask_session:
            user_id = flask_session.get("user_id")
        if user_id:
            self.extra_users.append((user_id, email))
        self.assertEqual(registered.status_code, 302, registered.get_data(as_text=True))
        self.assertIsNotNone(user_id)
        profile = self.client.get("/api/profile")
        self.assertEqual(profile.status_code, 200, profile.get_data(as_text=True))
        self.assertEqual(profile.get_json()["profile"]["mobile"], "9876540000")


if __name__ == "__main__":
    unittest.main()
