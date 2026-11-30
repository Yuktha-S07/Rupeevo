"""Integration tests for cash management and bank-account pages."""

import unittest
import uuid
from datetime import date
from decimal import Decimal

from dotenv import load_dotenv
from werkzeug.security import generate_password_hash

load_dotenv()

from app import create_app  # noqa: E402
from config.database import get_connection, transaction  # noqa: E402
from services import finance_service  # noqa: E402
from services.user_service import create_user  # noqa: E402


class CashBanksIntegrationTests(unittest.TestCase):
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
        cls.email_a = f"rupeevo-cash-a-{suffix}@example.invalid"
        cls.email_b = f"rupeevo-cash-b-{suffix}@example.invalid"
        cls.user_a = create_user(
            "Cash Test User A",
            cls.email_a,
            generate_password_hash("TestPass123!"),
        )
        cls.user_b = create_user(
            "Cash Test User B",
            cls.email_b,
            generate_password_hash("TestPass123!"),
        )
        cls.cash_a = finance_service.get_default_cash_account(cls.user_a)["id"]
        cls.cash_b = finance_service.get_default_cash_account(cls.user_b)["id"]
        cls.bank_a = finance_service.create_account(
            cls.user_a,
            name="Cash Test Bank A",
            account_type="bank",
            opening_balance="2500.00",
        )
        cls.bank_b = finance_service.create_account(
            cls.user_b,
            name="Cash Test Bank B",
            account_type="bank",
            opening_balance="1500.00",
        )
        cls.movement_b = finance_service.create_movement(
            cls.user_b,
            movement_type="expense",
            direction="out",
            amount="4.00",
            account_id=cls.cash_b,
            title=f"private-cash-{suffix}",
            movement_date=date.today(),
        )
        cls.cash_count_b = finance_service.record_cash_count(
            cls.user_b,
            account_id=cls.cash_b,
            counted_amount="1.00",
            notes="Private test count",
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

    def test_a_cash_income_and_expense_update_cash_balance(self):
        self._login_as(self.user_a)
        before = self._balance(self.user_a, self.cash_a)
        income = self._post(
            "/api/transactions",
            {
                "movement_type": "income",
                "amount": "125.50",
                "account_id": self.cash_a,
                "title": "Temporary cash income",
                "movement_date": date.today().isoformat(),
            },
        )
        expense = self._post(
            "/api/transactions",
            {
                "movement_type": "expense",
                "amount": "22.25",
                "account_id": self.cash_a,
                "title": "Temporary cash expense",
                "movement_date": date.today().isoformat(),
            },
        )
        self.assertEqual(income.status_code, 201, income.get_data(as_text=True))
        self.assertEqual(expense.status_code, 201, expense.get_data(as_text=True))
        self.assertEqual(
            self._balance(self.user_a, self.cash_a),
            before + Decimal("103.25"),
        )
        for response, movement_type in ((income, "income"), (expense, "expense")):
            movement_id = response.get_json()["transaction"]["id"]
            movement = finance_service.get_movement(self.user_a, movement_id)
            self.assertEqual(movement["movement_type"], movement_type)
            self.assertEqual(movement["status"], "active")

    def test_b_atm_withdrawal_and_deposit_are_transfers_not_flows(self):
        self._login_as(self.user_a)
        before_bank = self._balance(self.user_a, self.bank_a)
        before_cash = self._balance(self.user_a, self.cash_a)
        before_totals = finance_service.get_dashboard_totals(self.user_a)

        withdrawal = self._post(
            "/api/transactions",
            {
                "movement_type": "transfer",
                "direction": "out",
                "amount": "300.00",
                "account_id": self.bank_a,
                "to_account_id": self.cash_a,
                "title": "Temporary ATM withdrawal",
                "category": "Bank withdrawal",
                "payment_method": "ATM",
                "movement_date": date.today().isoformat(),
            },
        )
        deposit = self._post(
            "/api/transactions",
            {
                "movement_type": "transfer",
                "direction": "out",
                "amount": "75.00",
                "account_id": self.cash_a,
                "to_account_id": self.bank_a,
                "title": "Temporary cash deposit",
                "category": "Transfer to bank",
                "payment_method": "Cash",
                "movement_date": date.today().isoformat(),
            },
        )
        self.assertEqual(withdrawal.status_code, 201, withdrawal.get_data(as_text=True))
        self.assertEqual(deposit.status_code, 201, deposit.get_data(as_text=True))
        self.assertEqual(
            self._balance(self.user_a, self.bank_a),
            before_bank - Decimal("225.00"),
        )
        self.assertEqual(
            self._balance(self.user_a, self.cash_a),
            before_cash + Decimal("225.00"),
        )
        for response in (withdrawal, deposit):
            movement = finance_service.get_movement(
                self.user_a, response.get_json()["transaction"]["id"]
            )
            self.assertEqual(movement["movement_type"], "transfer")
            self.assertEqual(movement["direction"], "out")
        self.assertEqual(
            finance_service.get_dashboard_totals(self.user_a)["income"],
            before_totals["income"],
        )
        self.assertEqual(
            finance_service.get_dashboard_totals(self.user_a)["expenses"],
            before_totals["expenses"],
        )

    def test_c_cash_summary_matches_user_cash_movements_and_count(self):
        self._login_as(self.user_a)
        income = finance_service.create_movement(
            self.user_a,
            movement_type="income",
            direction="in",
            amount="15.20",
            account_id=self.cash_a,
            title="Summary cash income",
            movement_date=date.today(),
        )
        del income
        finance_service.create_movement(
            self.user_a,
            movement_type="transfer",
            direction="out",
            amount="7.10",
            account_id=self.bank_a,
            to_account_id=self.cash_a,
            title="Summary cash withdrawal",
            movement_date=date.today(),
        )
        finance_service.record_cash_count(
            self.user_a,
            account_id=self.cash_a,
            counted_amount="3.00",
            notes="Summary test count",
        )

        response = self.client.get("/api/cash/summary")
        self.assertEqual(response.status_code, 200)
        summary = response.get_json()
        movements = finance_service.list_movements(
            self.user_a, account_id=self.cash_a
        )
        expected_received = sum(
            (
                row["amount"]
                for row in movements
                if (
                    row["movement_type"] == "income"
                    or (
                        row["movement_type"] == "transfer"
                        and row["to_account_id"] == self.cash_a
                    )
                    or (
                        row["movement_type"] == "adjustment"
                        and row["direction"] == "in"
                    )
                )
            ),
            Decimal("0.00"),
        )
        expected_spent = sum(
            (
                row["amount"]
                for row in movements
                if (
                    row["movement_type"] == "expense"
                    or (
                        row["movement_type"] == "transfer"
                        and row["account_id"] == self.cash_a
                    )
                    or (
                        row["movement_type"] == "adjustment"
                        and row["direction"] == "out"
                    )
                )
            ),
            Decimal("0.00"),
        )
        latest_count = finance_service.list_cash_counts(self.user_a, limit=1)[0]
        self.assertEqual(summary["cash_account_id"], self.cash_a)
        self.assertEqual(summary["expected_balance"], format(
            self._balance(self.user_a, self.cash_a), ".2f"
        ))
        self.assertEqual(summary["total_received"], format(expected_received, ".2f"))
        self.assertEqual(summary["total_spent"], format(expected_spent, ".2f"))
        self.assertEqual(summary["movement_count"], len(movements))
        self.assertEqual(summary["last_counted_amount"], format(latest_count["counted_amount"], ".2f"))
        self.assertEqual(summary["last_difference"], format(latest_count["difference"], ".2f"))

    def test_d_cash_count_does_not_change_balances_or_create_movement(self):
        self._login_as(self.user_a)
        balances_before = {
            account["id"]: account["current_balance"]
            for account in finance_service.list_accounts(self.user_a)
        }
        movement_count_before = len(
            finance_service.list_movements(self.user_a, status="all")
        )
        counts_before = len(finance_service.list_cash_counts(self.user_a))

        response = self._post(
            "/api/cash/counts",
            {"account_id": self.cash_a, "counted_amount": "12.34"},
        )
        self.assertEqual(response.status_code, 201, response.get_data(as_text=True))
        balances_after = {
            account["id"]: account["current_balance"]
            for account in finance_service.list_accounts(self.user_a)
        }
        self.assertEqual(balances_after, balances_before)
        self.assertEqual(
            len(finance_service.list_movements(self.user_a, status="all")),
            movement_count_before,
        )
        self.assertEqual(
            len(finance_service.list_cash_counts(self.user_a)),
            counts_before + 1,
        )

    def test_e_accounts_api_creates_bank_and_wallet_but_not_cash(self):
        self._login_as(self.user_a)
        bank = self._post(
            "/api/accounts",
            {
                "name": "Temporary API Bank",
                "account_type": "bank",
                "institution": "Test Institution",
                "masked_number": "1234",
                "opening_balance": "42.50",
            },
        )
        wallet = self._post(
            "/api/accounts",
            {
                "name": "Temporary API Wallet",
                "account_type": "wallet",
                "opening_balance": "10.25",
            },
        )
        cash = self._post(
            "/api/accounts",
            {"name": "Forbidden Cash", "account_type": "cash"},
        )
        self.assertEqual(bank.status_code, 201, bank.get_data(as_text=True))
        self.assertEqual(wallet.status_code, 201, wallet.get_data(as_text=True))
        self.assertEqual(cash.status_code, 400)
        self.assertEqual(bank.get_json()["account"]["current_balance"], "42.50")
        self.assertEqual(wallet.get_json()["account"]["current_balance"], "10.25")

    def test_f_cash_and_banks_pages_use_live_scripts_without_old_globals(self):
        self._login_as(self.user_a)
        for path, script, old_globals in (
            (
                "/cash",
                "/static/js/cash.js",
                ("RUPEEVO_CASH_STORAGE_KEY", "window.RUPEEVO_CASH"),
            ),
            (
                "/banks",
                "/static/js/banks.js",
                ("sample.accounts",),
            ),
        ):
            with self.subTest(path=path):
                response = self.client.get(path)
                self.assertEqual(response.status_code, 200)
                html = response.get_data(as_text=True)
                self.assertIn('<meta name="csrf-token" content="', html)
                self.assertIn("/static/js/api-client.js", html)
                self.assertIn(script, html)
                for old_global in old_globals:
                    self.assertNotIn(old_global, html)

    def test_g_user_cannot_access_another_users_accounts_movements_or_counts(self):
        self._login_as(self.user_a)
        accounts = self.client.get("/api/accounts").get_json()["accounts"]
        counts = self.client.get("/api/cash/counts").get_json()["cash_counts"]
        movements = self.client.get(
            "/api/transactions?status=all"
        ).get_json()["transactions"]
        self.assertNotIn(self.bank_b, {account["id"] for account in accounts})
        self.assertNotIn(self.cash_count_b, {count["id"] for count in counts})
        self.assertNotIn(self.movement_b, {movement["id"] for movement in movements})

        csrf = self._csrf_headers()
        other_movement_edit = self.client.put(
            f"/api/transactions/{self.movement_b}",
            json={"title": "Unauthorized"},
            headers=csrf,
        )
        other_movement_delete = self.client.delete(
            f"/api/transactions/{self.movement_b}",
            headers=csrf,
        )
        other_account_use = self.client.post(
            "/api/transactions",
            json={
                "movement_type": "expense",
                "amount": "1.00",
                "account_id": self.bank_b,
                "title": "Unauthorized",
                "movement_date": date.today().isoformat(),
            },
            headers=csrf,
        )
        other_cash_count = self.client.post(
            "/api/cash/counts",
            json={"account_id": self.cash_b, "counted_amount": "1.00"},
            headers=csrf,
        )
        self.assertEqual(other_movement_edit.status_code, 404)
        self.assertEqual(other_movement_delete.status_code, 404)
        self.assertEqual(other_account_use.status_code, 404)
        self.assertEqual(other_cash_count.status_code, 404)
        self.assertEqual(
            finance_service.get_movement(self.user_b, self.movement_b)["status"],
            "active",
        )


if __name__ == "__main__":
    unittest.main(verbosity=2)
