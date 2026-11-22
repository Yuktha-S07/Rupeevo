import mysql.connector
from flask import Blueprint, current_app, flash, redirect, render_template, url_for

from routes.registration_forms import RegistrationForm
from services.user_service import create_user

auth_bp = Blueprint("auth", __name__)


@auth_bp.route("/register", methods=["GET", "POST"])
def register():
    form = RegistrationForm()

    if form.validate_on_submit():
        try:
            created = create_user(
                full_name=form.full_name.data,
                email=form.email.data,
                password=form.password.data,
            )
        except (mysql.connector.Error, ValueError):
            current_app.logger.exception("Registration database operation failed.")
            flash(
                "Registration is temporarily unavailable. Please try again later.",
                "error",
            )
        else:
            if not created:
                flash("An account with that email address already exists.", "error")
            else:
                flash("Your Rupeevo account has been created.", "success")
                return redirect(url_for("auth.register"))

    return render_template("register.html", form=form)
