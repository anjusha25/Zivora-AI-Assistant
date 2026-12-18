"""
ZIVORA Django project package initialization.

Registers PyMySQL as the MySQLdb-compatible driver for Django's built-in
`django.db.backends.mysql` backend.
"""

import pymysql

pymysql.install_as_MySQLdb()
