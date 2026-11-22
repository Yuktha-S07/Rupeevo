import mysql.connector
from flask import Blueprint, current_app, jsonify, render_template

from config.database import DATABASE_NAME, get_mysql_connection

main_bp = Blueprint("main", __name__)


@main_bp.get("/")
def home():
    return render_template("index.html")


@main_bp.get("/overview")
def overview():
    return render_template("overview.html")


@main_bp.get("/accounts")
def accounts():
    return render_template("index.html")


@main_bp.get("/transactions")
def transactions():
    return render_template("transactions.html")


@main_bp.get("/budgets")
def budgets():
    return render_template("budgets.html")


@main_bp.get("/reports")
def reports():
    return render_template("reports.html")


@main_bp.get("/savings")
def savings():
    return render_template("savings.html")


@main_bp.get("/recurring")
def recurring():
    return render_template("recurring.html")


@main_bp.get("/insights")
def insights():
    return render_template("insights.html")


@main_bp.get("/profile")
def profile():
    return render_template("profile.html")


@main_bp.get("/settings")
def settings():
    return render_template("settings.html")


@main_bp.get("/health")
def health():
    return jsonify(status="ok")


@main_bp.get("/db-test")
def db_test():
    connection = None
    try:
        connection = get_mysql_connection()
        try:
            cursor = connection.cursor()
            try:
                cursor.execute("SELECT DATABASE()")
                result = cursor.fetchone()
            finally:
                cursor.close()
        finally:
            connection.close()

        if result is None or result[0] != DATABASE_NAME:
            raise ValueError("The connection did not select the expected database.")

        return jsonify(
            status="success",
            message="Connected to the database successfully.",
            database=result[0],
        ), 200
    except (mysql.connector.Error, ValueError) as error:
        current_app.logger.error(
            "Database connection test failed (%s).",
            type(error).__name__,
        )
        return jsonify(
            status="error",
            message="Could not connect to the rupeevo database. Check MySQL and your DB_* settings.",
        ), 503
