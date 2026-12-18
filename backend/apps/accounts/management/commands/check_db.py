"""Management command to validate live MySQL database connectivity and settings."""

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import DatabaseError, connection


class Command(BaseCommand):
    help = "Validate MySQL database configuration and live server connectivity."

    def handle(self, *args, **options):
        db = settings.DATABASES.get("default", {})
        engine = db.get("ENGINE", "")
        if engine != "django.db.backends.mysql":
            raise CommandError(
                f"Expected MySQL engine ('django.db.backends.mysql'), found '{engine}'."
            )

        if not db.get("NAME") or not db.get("USER"):
            raise CommandError(
                "DATABASE_NAME and DATABASE_USER must be configured in backend/.env "
                "before validating live MySQL connectivity."
            )

        try:
            with connection.cursor() as cursor:
                cursor.execute("SELECT VERSION(), @@character_set_database, @@sql_mode")
                version, charset, sql_mode = cursor.fetchone()
        except DatabaseError as exc:
            raise CommandError(
                f"Unable to connect to MySQL at {db.get('HOST')}:{db.get('PORT')} "
                f"for database '{db.get('NAME')}': {exc}"
            ) from exc

        self.stdout.write(
            self.style.SUCCESS(
                f"MySQL connection OK | version={version} | database={db.get('NAME')} | "
                f"charset={charset} | timezone={settings.TIME_ZONE}"
            )
        )
        self.stdout.write(f"sql_mode={sql_mode}")
