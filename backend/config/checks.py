"""Custom Django system checks enforcing ZIVORA architectural invariants."""

from django.conf import settings
from django.core.checks import Error, Tags, Warning, register


@register(Tags.database)
def check_mysql_database_configuration(app_configs, **kwargs):
    """Ensure MySQL is configured as the mandatory primary database (no SQLite)."""
    errors = []
    default_db = settings.DATABASES.get("default", {})
    engine = default_db.get("ENGINE", "")

    if engine != "django.db.backends.mysql":
        errors.append(
            Error(
                f"Invalid database engine '{engine}'. ZIVORA requires MySQL ('django.db.backends.mysql').",
                hint="Set DATABASES['default']['ENGINE'] to 'django.db.backends.mysql'. Never fall back to SQLite.",
                id="zivora.E001",
            )
        )

    options = default_db.get("OPTIONS", {})
    if options.get("charset") != "utf8mb4":
        errors.append(
            Error(
                "MySQL database OPTIONS must set 'charset': 'utf8mb4'.",
                id="zivora.E002",
            )
        )

    init_command = options.get("init_command", "")
    if "STRICT_TRANS_TABLES" not in init_command:
        errors.append(
            Error(
                "MySQL database OPTIONS must enable STRICT_TRANS_TABLES in init_command.",
                id="zivora.E003",
            )
        )

    if not default_db.get("NAME") or not default_db.get("USER"):
        errors.append(
            Warning(
                "DATABASE_NAME or DATABASE_USER is not set in the current environment.",
                hint="Configure backend/.env with your local MySQL 8.0 CE database name, user, and password before running migrations or live queries.",
                id="zivora.W001",
            )
        )

    return errors
