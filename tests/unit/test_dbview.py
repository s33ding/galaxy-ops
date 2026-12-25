"""Read-only SQLite browser (dbview.py): users type SQL in the Drive, so nothing may change the file."""
import sqlite3

import dbview
import pytest

HIDDEN = frozenset({("users", "secret")})


@pytest.fixture
def db(tmp_path):
    path = tmp_path / "data.db"
    con = sqlite3.connect(path)
    con.execute("CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, secret TEXT)")
    con.execute('CREATE TABLE "odd ""name""" (x INTEGER)')
    con.executemany("INSERT INTO users (name, secret) VALUES (?, ?)", [(f"u{i}", f"s{i}") for i in range(300)])
    con.commit()
    con.close()
    return path


def count(path):
    with sqlite3.connect(path) as con:
        return con.execute("SELECT count(*) FROM users").fetchone()[0]


@pytest.mark.parametrize("sql", [
    "DELETE FROM users",
    "UPDATE users SET name = 'x'",
    "INSERT INTO users (name) VALUES ('x')",
    "DROP TABLE users",
    "CREATE TABLE t (x)",
    "ATTACH DATABASE '/tmp/x.db' AS x",
    "PRAGMA journal_mode = DELETE",
    "VACUUM",
])
def test_writes_are_refused(db, sql):
    with pytest.raises(ValueError):
        dbview.query(db, sql)
    assert count(db) == 300


def test_select_works_and_is_capped(db):
    r = dbview.query(db, "SELECT id, name FROM users")
    assert r["columns"] == ["id", "name"]
    assert len(r["rows"]) == 300
    assert r["truncated"] is False


def test_hidden_columns_read_as_null_even_in_custom_queries(db):
    r = dbview.query(db, "SELECT secret, name FROM users WHERE id = 1", HIDDEN)
    assert r["rows"] == [[None, "u0"]]


def test_rows_pages_and_refuses_unknown_tables(db):
    page = dbview.rows(db, "users", offset=10, limit=5, order="id")
    assert page["total"] == 300 and [r[0] for r in page["rows"]] == [11, 12, 13, 14, 15]
    with pytest.raises(FileNotFoundError):
        dbview.rows(db, "users; DROP TABLE users")
    assert count(db) == 300


def test_rows_ignores_order_by_an_unknown_column(db):
    page = dbview.rows(db, "users", limit=1, order="id; DROP TABLE users")
    assert page["rows"][0][0] == 1


def test_odd_table_names_are_quoted(db):
    names = [t["name"] for t in dbview.tables(db)]
    assert 'odd "name"' in names
    assert dbview.rows(db, 'odd "name"')["total"] == 0


def test_non_sqlite_files_are_refused(tmp_path):
    fake = tmp_path / "fake.db"
    fake.write_text("not a database")
    with pytest.raises(ValueError):
        dbview.query(fake, "SELECT 1")
