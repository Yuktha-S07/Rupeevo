from flask_wtf import FlaskForm
from wtforms import EmailField, PasswordField, StringField, SubmitField
from wtforms.validators import DataRequired, Email, EqualTo, Length


class RegistrationForm(FlaskForm):
    full_name = StringField(
        "Full Name",
        filters=[lambda value: (value or "").strip()],
        validators=[
            DataRequired(message="Please enter your full name."),
            Length(max=100, message="Full name must be 100 characters or fewer."),
        ],
    )
    email = EmailField(
        "Email Address",
        filters=[lambda value: (value or "").strip().casefold()],
        validators=[
            DataRequired(message="Please enter your email address."),
            Email(message="Enter a valid email address."),
            Length(max=254, message="Email address must be 254 characters or fewer."),
        ],
    )
    password = PasswordField(
        "Password",
        validators=[
            DataRequired(message="Please enter a password."),
            Length(
                min=8,
                max=128,
                message="Password must be between 8 and 128 characters.",
            ),
        ],
    )
    confirm_password = PasswordField(
        "Confirm Password",
        validators=[
            DataRequired(message="Please confirm your password."),
            EqualTo("password", message="The passwords do not match."),
        ],
    )
    submit = SubmitField("Create account")
