from collections.abc import Generator

from sqlalchemy import Engine, create_engine, select
from sqlalchemy.orm import Session, sessionmaker

from app.config import get_settings
from app.models import Base, Product

_engine: Engine | None = None
_SessionLocal: sessionmaker[Session] | None = None


def get_engine() -> Engine:
    global _engine
    if _engine is None:
        settings = get_settings()
        is_sqlite = settings.database_url.startswith("sqlite")
        connect_args = {"check_same_thread": False} if is_sqlite else {}
        _engine = create_engine(
            settings.database_url, connect_args=connect_args, pool_pre_ping=True
        )
    return _engine


def get_session_factory() -> sessionmaker[Session]:
    global _SessionLocal
    if _SessionLocal is None:
        _SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=get_engine())
    return _SessionLocal


def init_db() -> None:
    engine = get_engine()
    Base.metadata.create_all(bind=engine)
    factory = get_session_factory()
    with factory() as db:
        existing = db.scalar(select(Product.id).limit(1))
        if existing is None:
            seed_products = [
                Product(
                    sku="SKU-001",
                    name="Mechanical Keyboard",
                    category="electronics",
                    price_cents=12999,
                    stock=50,
                ),
                Product(
                    sku="SKU-002",
                    name="Ergonomic Mouse",
                    category="electronics",
                    price_cents=7950,
                    stock=120,
                ),
                Product(
                    sku="SKU-003",
                    name="USB-C Hub 7-in-1",
                    category="accessories",
                    price_cents=4500,
                    stock=200,
                ),
                Product(
                    sku="SKU-004",
                    name="4K Monitor Stand",
                    category="furniture",
                    price_cents=8999,
                    stock=35,
                ),
                Product(
                    sku="SKU-005",
                    name="Noise Cancelling Headphones",
                    category="audio",
                    price_cents=24900,
                    stock=25,
                ),
            ]
            db.add_all(seed_products)
            db.commit()


def get_db() -> Generator[Session, None, None]:
    factory = get_session_factory()
    db = factory()
    try:
        yield db
    finally:
        db.close()
