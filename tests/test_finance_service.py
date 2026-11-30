"""Integration tests for the TiDB-backed finance service.

These tests create their own temporary users and remove only that data.
The two existing registered users are never read, modified, or used.
"""

import unittest
import uuid
from datetime import date
from decimal import Decimal

from dotenv import load_dotenv
from werkzeug.security import generate_password_hash

load_dotenv()

from config.database import get_connection, transaction  # noqa: E402
from services import finance_service  # noqa: E402
from services.user_service import create_user  # noqa: E402


class FinanceServiceIntegrationTests(unittest.TestCase):
    @staticmethod
    def _counts() -> dict:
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

    @staticmethod
    def _default_cash_id(user_id) -> int:
        account = finance_service.get_default_cash_account(user_id)
        if account is None:
            raise AssertionError("The registration default cash account is missing.")
        return account["id"]

    @classmethod
    def setUpClass(cls):
        cls.initial_counts = cls._counts()

        suffix = uuid.uuid4().hex
        cls.email_1 = f"rupeevo-test-{suffix}@example.invalid"
        cls.email_2 = f"rupeevo-test-other-{suffix}@example.invalid"

        # create_user is the real registration helper; this also verifies that
        # registration still creates the default cash account in one commit.
        cls.user_id_1 = create_user(
            "Rupeevo Test User", cls.email_1, generate_password_hash("TestPass123!")
        )
        cls.user_id_2 = create_user(
            "Rupeevo Test User Two", cls.email_2, generate_password_hash("TestPass123!")
        )

        with transaction() as connection:
            cursor = connection.cursor()
            cursor.execute(
                """
                INSERT INTO accounts (
                    user_id, name, account_type, institution, masked_number,
                    opening_balance, current_balance, is_default_cash
                ) VALUES (%s, %s, 'bank', %s, %s, 0.00, 5000.00, 0)
                """,
                (cls.user_id_1, "Test Bank", "Test Bank", "0001"),
            )
            cls.bank_id = cursor.lastrowid
            cursor.execute(
                """
                INSERT INTO accounts (
                    user_id, name, account_type, institution,
                    opening_balance, current_balance, is_default_cash
                ) VALUES (%s, %s, 'wallet', %s, 0.00, 750.25, 0)
                """,
                (cls.user_id_1, "Test Wallet", "Test Wallet"),
            )
            cls.wallet_id = cursor.lastrowid
            cursor.close()

        cls.cash_id_1 = cls._default_cash_id(cls.user_id_1)
        cls.cash_id_2 = cls._default_cash_id(cls.user_id_2)

    @classmethod
    def tearDownClass(cls):
        with transaction() as connection:
            cursor = connection.cursor()
            for user_id in (cls.user_id_1, cls.user_id_2):
                # Break the self-referencing audit chain before deleting rows.
                cursor.execute(
                    "UPDATE money_movements SET replaces_movement_id = NULL "
                    "WHERE user_id = %s",
                    (user_id,),
                )
                cursor.execute("DELETE FROM cash_counts WHERE user_id = %s", (user_id,))
                cursor.execute("DELETE FROM money_movements WHERE user_id = %s", (user_id,))
                cursor.execute("DELETE FROM accounts WHERE user_id = %s", (user_id,))
                cursor.execute(
                    "DELETE FROM users WHERE id = %s AND email IN (%s, %s)",
                    (user_id, cls.email_1, cls.email_2),
                )
            cursor.close()

        remaining = cls._counts()
        if remaining != cls.initial_counts:
            raise AssertionError(
                f"Temporary cleanup incomplete. Before={cls.initial_counts} "
                f"after={remaining}"
            )

    # ------------------------------------------------------------------
    # Helpers
    # ------------------------------------------------------------------

    def _balance(self, user_id, account_id) -> Decimal:
        for account in finance_service.list_accounts(user_id):
            if account["id"] == account_id:
                return account["current_balance"]
        raise AssertionError(f"Account {account_id} not found for user {user_id}.")

    def _movement_count(self, user_id) -> int:
        return len(finance_service.list_movements(user_id, status="all"))

    @staticmethod
    def _today() -> str:
        return date.today().isoformat()

    def _new_key(self, label: str) -> str:
        return f"test-{label}-{uuid.uuid4().hex}"

    # ------------------------------------------------------------------
    # Tests
    # ------------------------------------------------------------------

    def test_01_registration_default_cash_account_preserved(self):
        for user_id in (self.user_id_1, self.user_id_2):
            cash_account = finance_service.get_default_cash_account(user_id)
            self.assertIsNotNone(cash_account)
            self.assertEqual(cash_account["account_type"], "cash")
            defaults = [
                account
                for account in finance_service.list_accounts(user_id)
                if account["account_type"] == "cash" and account["is_default_cash"] == 1
            ]
            self.assertEqual(len(defaults), 1)

    def test_02_income_increases_balance(self):
        before = self._balance(self.user_id_1, self.cash_id_1)
        movement_id = finance_service.create_movement(
            self.user_id_1,
            movement_type="income",
            direction="in",
            amount="1000.50",
            account_id=self.cash_id_1,
            title="Test salary credit",
            category="Income",
            payment_method="NEFT",
            movement_date=self._today(),
            idempotency_key=self._new_key("income"),
        )
        after = self._balance(self.user_id_1, self.cash_id_1)
        self.assertEqual(after - before, Decimal("1000.50"))

        row = finance_service.get_movement(self.user_id_1, movement_id)
        self.assertEqual(row["status"], "active")
        self.assertEqual(row["movement_type"], "income")
        self.assertEqual(row["amount"], Decimal("1000.50"))

    def test_03_expense_decreases_balance(self):
        before = self._balance(self.user_id_1, self.cash_id_1)
        movement_id = finance_service.create_movement(
            self.user_id_1,
            movement_type="expense",
            direction="out",
            amount="250.25",
            account_id=self.cash_id_1,
            title="Test cash purchase",
            category="Groceries",
            payment_method="Cash",
            movement_date=self._today(),
        )
        after = self._balance(self.user_id_1, self.cash_id_1)
        self.assertEqual(before - after, Decimal("250.25"))
        self.assertEqual(
            finance_service.get_movement(self.user_id_1, movement_id)["status"], "active"
        )

    def test_04_transfers_move_money_without_affecting_income_or_expenses(self):
        bank_before = self._balance(self.user_id_1, self.bank_id)
        cash_before = self._balance(self.user_id_1, self.cash_id_1)
        totals_before = finance_service.get_dashboard_totals(self.user_id_1)

        finance_service.create_movement(
            self.user_id_1,
            movement_type="transfer",
            direction="out",
            amount="1500.00",
            account_id=self.bank_id,
            to_account_id=self.cash_id_1,
            title="Test ATM withdrawal",
            category="Bank withdrawal",
            payment_method="ATM",
            movement_date=self._today(),
        )

        bank_after_withdrawal = self._balance(self.user_id_1, self.bank_id)
        cash_after_withdrawal = self._balance(self.user_id_1, self.cash_id_1)
        self.assertEqual(bank_before - bank_after_withdrawal, Decimal("1500.00"))
        self.assertEqual(cash_after_withdrawal - cash_before, Decimal("1500.00"))

        finance_service.create_movement(
            self.user_id_1,
            movement_type="transfer",
            direction="out",
            amount="500.00",
            account_id=self.cash_id_1,
            to_account_id=self.bank_id,
            title="Test cash deposit",
            category="Transfer to bank",
            payment_method="Cash",
            movement_date=self._today(),
        )

        bank_after_deposit = self._balance(self.user_id_1, self.bank_id)
        cash_after_deposit = self._balance(self.user_id_1, self.cash_id_1)
        self.assertEqual(bank_after_deposit - bank_after_withdrawal, Decimal("500.00"))
        self.assertEqual(cash_after_withdrawal - cash_after_deposit, Decimal("500.00"))

        totals_after = finance_service.get_dashboard_totals(self.user_id_1)
        self.assertEqual(totals_after["income"], totals_before["income"])
        self.assertEqual(totals_after["expenses"], totals_before["expenses"])

    def test_05_adjustments_apply_explicit_direction_only(self):
        before = self._balance(self.user_id_1, self.cash_id_1)
        totals_before = finance_service.get_dashboard_totals(self.user_id_1)

        finance_service.create_movement(
            self.user_id_1,
            movement_type="adjustment",
            direction="in",
            amount="17.75",
            account_id=self.cash_id_1,
            title="Test approved correction",
            movement_date=self._today(),
            notes="Integration test increase",
        )
        finance_service.create_movement(
            self.user_id_1,
            movement_type="adjustment",
            direction="out",
            amount="3.25",
            account_id=self.cash_id_1,
            title="Test approved correction reversal",
            movement_date=self._today(),
            notes="Integration test decrease",
        )

        after = self._balance(self.user_id_1, self.cash_id_1)
        self.assertEqual(after - before, Decimal("14.50"))

        totals_after = finance_service.get_dashboard_totals(self.user_id_1)
        self.assertEqual(totals_after["income"], totals_before["income"])
        self.assertEqual(totals_after["expenses"], totals_before["expenses"])

    def test_06_void_reverses_balance_and_releases_idempotency_key(self):
        before = self._balance(self.user_id_1, self.cash_id_1)
        key = self._new_key("void")
        movement_id = finance_service.create_movement(
            self.user_id_1,
            movement_type="expense",
            direction="out",
            amount="400.00",
            account_id=self.cash_id_1,
            title="Test movement to void",
            movement_date=self._today(),
            idempotency_key=key,
        )
        self.assertEqual(self._balance(self.user_id_1, self.cash_id_1), before - Decimal("400.00"))

        finance_service.void_movement(self.user_id_1, movement_id)

        self.assertEqual(self._balance(self.user_id_1, self.cash_id_1), before)
        row = finance_service.get_movement(self.user_id_1, movement_id)
        self.assertEqual(row["status"], "voided")
        self.assertIsNone(row["idempotency_key"])

    def test_07_replace_voids_original_and_applies_only_replacement(self):
        before = self._balance(self.user_id_1, self.cash_id_1)
        key = self._new_key("replace")
        original_id = finance_service.create_movement(
            self.user_id_1,
            movement_type="expense",
            direction="out",
            amount="300.00",
            account_id=self.cash_id_1,
            title="Test original expense",
            movement_date=self._today(),
            idempotency_key=key,
        )

        replacement_id = finance_service.void_movement(
            self.user_id_1,
            original_id,
            replacement={
                "movement_type": "expense",
                "direction": "out",
                "amount": "450.00",
                "account_id": self.cash_id_1,
                "title": "Test corrected expense",
                "category": "Shopping",
                "movement_date": self._today(),
                "idempotency_key": key,
            },
        )

        self.assertIsNotNone(replacement_id)
        self.assertEqual(self._balance(self.user_id_1, self.cash_id_1), before - Decimal("450.00"))
        original = finance_service.get_movement(self.user_id_1, original_id)
        replacement = finance_service.get_movement(self.user_id_1, replacement_id)
        self.assertEqual(original["status"], "voided")
        self.assertIsNone(original["idempotency_key"])
        self.assertEqual(replacement["status"], "active")
        self.assertEqual(replacement["replaces_movement_id"], original_id)
        self.assertEqual(replacement["idempotency_key"], key)

    def test_08_duplicate_idempotency_key_is_rejected(self):
        key = self._new_key("duplicate")
        before = self._balance(self.user_id_1, self.cash_id_1)
        finance_service.create_movement(
            self.user_id_1,
            movement_type="income",
            direction="in",
            amount="100.00",
            account_id=self.cash_id_1,
            title="Test idempotent income",
            movement_date=self._today(),
            idempotency_key=key,
        )
        with self.assertRaises(ValueError):
            finance_service.create_movement(
                self.user_id_1,
                movement_type="income",
                direction="in",
                amount="100.00",
                account_id=self.cash_id_1,
                title="Test duplicate income",
                movement_date=self._today(),
                idempotency_key=key,
            )
        self.assertEqual(self._balance(self.user_id_1, self.cash_id_1), before + Decimal("100.00"))
        matches = [
            movement
            for movement in finance_service.list_movements(self.user_id_1, status="all")
            if movement["idempotency_key"] == key
        ]
        self.assertEqual(len(matches), 1)

    def test_09_cash_count_never_changes_balance(self):
        expected = self._balance(self.user_id_1, self.cash_id_1)
        counts_before = len(finance_service.list_cash_counts(self.user_id_1))
        movements_before = self._movement_count(self.user_id_1)
        counted = expected + Decimal("12.34")

        count_id = finance_service.record_cash_count(
            self.user_id_1,
            account_id=self.cash_id_1,
            counted_amount=counted,
            denominations=[{"note": "2000", "count": 1}],
            notes="Integration test count",
        )

        self.assertEqual(self._balance(self.user_id_1, self.cash_id_1), expected)
        self.assertEqual(len(finance_service.list_cash_counts(self.user_id_1)), counts_before + 1)
        self.assertEqual(self._movement_count(self.user_id_1), movements_before)

        row = next(
            row for row in finance_service.list_cash_counts(self.user_id_1)
            if row["id"] == count_id
        )
        self.assertEqual(row["expected_amount"], expected)
        self.assertEqual(row["counted_amount"], counted)
        self.assertEqual(row["difference"], Decimal("12.34"))

    def test_10_user_cannot_access_another_users_account_or_movement(self):
        balance_1_before = self._balance(self.user_id_1, self.cash_id_1)
        balance_2_before = self._balance(self.user_id_2, self.cash_id_2)
        owned_id = finance_service.create_movement(
            self.user_id_1,
            movement_type="income",
            direction="in",
            amount="75.00",
            account_id=self.cash_id_1,
            title="Test user one income",
            movement_date=self._today(),
        )

        with self.assertRaises(LookupError):
            finance_service.create_movement(
                self.user_id_2,
                movement_type="income",
                direction="in",
                amount="10.00",
                account_id=self.cash_id_1,
                title="Test cross-user access",
                movement_date=self._today(),
            )

        self.assertEqual(
            self._balance(self.user_id_1, self.cash_id_1), balance_1_before + Decimal("75.00")
        )
        self.assertEqual(self._balance(self.user_id_2, self.cash_id_2), balance_2_before)
        self.assertIsNone(finance_service.get_account(self.user_id_2, self.cash_id_1))
        self.assertIsNone(finance_service.get_movement(self.user_id_2, owned_id))
        self.assertNotIn(
            owned_id,
            [row["id"] for row in finance_service.list_movements(self.user_id_2, status="all")],
        )

    def test_11_dashboard_totals_follow_the_required_formula(self):
        accounts = finance_service.list_accounts(self.user_id_1)
        bank = sum(
            (account["current_balance"] for account in accounts if account["account_type"] == "bank"),
            Decimal("0"),
        )
        wallet = sum(
            (account["current_balance"] for account in accounts if account["account_type"] == "wallet"),
            Decimal("0"),
        )
        cash = sum(
            (account["current_balance"] for account in accounts if account["account_type"] == "cash"),
            Decimal("0"),
        )
        totals = finance_service.get_dashboard_totals(self.user_id_1)

        self.assertEqual(totals["bank_balance"], bank)
        self.assertEqual(totals["wallet_balance"], wallet)
        self.assertEqual(totals["cash_balance"], cash)
        self.assertEqual(totals["online_balance"], bank + wallet)
        self.assertEqual(totals["total_balance"], bank + wallet + cash)

        income = sum(
            (
                row["amount"]
                for row in finance_service.list_movements(self.user_id_1, movement_type="income")
            ),
            Decimal("0"),
        )
        expenses = sum(
            (
                row["amount"]
                for row in finance_service.list_movements(self.user_id_1, movement_type="expense")
            ),
            Decimal("0"),
        )
        self.assertEqual(totals["income"], income)
        self.assertEqual(totals["expenses"], expenses)
        self.assertEqual(totals["net_saved"], income - expenses)

    def test_12_movement_search_and_filters_are_user_scoped(self):
        unique_title = f"Test unique {uuid.uuid4().hex}"
        finance_service.create_movement(
            self.user_id_1,
            movement_type="expense",
            direction="out",
            amount="12.34",
            account_id=self.cash_id_1,
            title=unique_title,
            category="Utilities",
            payment_method="UPI",
            movement_date=self._today(),
        )

        matched = finance_service.list_movements(
            self.user_id_1, search=unique_title, movement_type="expense"
        )
        self.assertEqual(len(matched), 1)
        self.assertEqual(matched[0]["title"], unique_title)
        self.assertEqual(matched[0]["user_id"], self.user_id_1)

        other_matched = finance_service.list_movements(self.user_id_2, search=unique_title)
        self.assertEqual(other_matched, [])


if __name__ == "__main__":
    unittest.main(verbosity=2)
