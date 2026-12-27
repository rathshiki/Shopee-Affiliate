from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import declarative_base, sessionmaker
from sqlalchemy.pool import NullPool

from backend.config import settings

db_url = settings.database_url
connect_args = {}
engine_kwargs = {"future": True}
if db_url.startswith("sqlite"):
    connect_args = {"check_same_thread": False, "timeout": 30.0}
    # NullPool closes OS file handles immediately on db.close(), preventing stale WinFsp/Google Drive locks
    engine_kwargs["poolclass"] = NullPool

engine = create_engine(
    db_url,
    connect_args=connect_args,
    **engine_kwargs,
)

if db_url.startswith("sqlite"):
    @event.listens_for(engine, "connect")
    def _set_sqlite_pragmas(dbapi_connection, connection_record):
        cursor = dbapi_connection.cursor()
        # Keep SQLite in single-file DELETE journal mode so Google Drive syncs cleanly without .wal/.shm drift
        cursor.execute("PRAGMA journal_mode=DELETE;")
        cursor.execute("PRAGMA synchronous=NORMAL;")
        cursor.execute("PRAGMA busy_timeout=30000;")
        cursor.execute("PRAGMA temp_store=MEMORY;")
        cursor.close()

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine, future=True)
Base = declarative_base()


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def _ensure_sqlite_columns() -> None:
    """Add newer columns to existing SQLite tables idempotently without losing user data."""
    if not db_url.startswith("sqlite"):
        return

    migrations = {
        "products": [
            ("affiliate_link_shopee", "TEXT"),
            ("affiliate_link_fb", "TEXT"),
            ("affiliate_sub_id_1", "VARCHAR(100)"),
        ],
        "projects": [
            ("affiliate_link_shopee", "TEXT"),
            ("affiliate_link_fb", "TEXT"),
            ("affiliate_sub_id_1", "VARCHAR(100)"),
            ("scene_background", "TEXT"),
            ("headline_mode", "VARCHAR(32)"),
            ("independent_headlines_json", "TEXT"),
        ],
    }

    with engine.begin() as conn:
        for table_name, columns in migrations.items():
            rows = conn.execute(text(f"PRAGMA table_info({table_name})")).fetchall()
            existing_cols = {row[1] for row in rows}
            for col_name, col_type in columns:
                if col_name not in existing_cols:
                    conn.execute(
                        text(f"ALTER TABLE {table_name} ADD COLUMN {col_name} {col_type}")
                    )


def init_db():
    from backend import models  # noqa: F401
    Base.metadata.create_all(bind=engine)
    _ensure_sqlite_columns()
