import importlib
import os
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

DEMO_APP_DIR = str(Path(__file__).resolve().parents[1])
if DEMO_APP_DIR not in sys.path:
    sys.path.insert(0, DEMO_APP_DIR)


@pytest.fixture
def make_client(tmp_path):
    def _factory(version: str = "v1", seeded_bugs: str = "none") -> TestClient:
        db_file = tmp_path / f"test_{version}_{seeded_bugs.replace(',', '_')}.db"
        os.environ["APP_VERSION"] = version
        os.environ["DATABASE_URL"] = f"sqlite:///{db_file}"
        os.environ["SEEDED_BUGS"] = seeded_bugs

        import app.config as config_mod
        import app.db as db_mod
        import app.main as main_mod

        config_mod.get_settings.cache_clear()
        db_mod._engine = None
        db_mod._SessionLocal = None
        importlib.reload(main_mod)
        db_mod.init_db()
        return TestClient(main_mod.app)

    return _factory


def test_v1_health_and_products(make_client):
    client = make_client("v1", "none")
    r = client.get("/health")
    assert r.status_code == 200
    assert r.json() == {"status": "ok", "version": "v1"}

    r = client.get("/api/products?limit=2&offset=1")
    assert r.status_code == 200
    data = r.json()
    assert data["count"] == 2
    assert data["items"][0]["id"] == 2

    r = client.get("/api/products/999")
    assert r.status_code == 404


def test_v1_search_case_insensitive_and_orders_shadow_header(make_client):
    client = make_client("v1", "none")
    r = client.get("/api/products/search?q=keyboard")
    assert r.status_code == 200
    assert len(r.json()["results"]) == 1

    # Normal request dispatches outbound
    r = client.post(
        "/api/orders",
        json={"customer_email": "alice@example.com", "items": [{"product_id": 1, "quantity": 2}]},
    )
    assert r.status_code == 201
    order = r.json()
    assert order["status"] == "CONFIRMED"
    assert order["outbound_dispatched"] is True
    assert order["subtotal_cents"] == 25998
    assert order["tax_cents"] == round(25998 * 0.08)
    assert order["total_cents"] == order["subtotal_cents"] + order["tax_cents"]

    # Shadow request suppresses outbound side effects
    r_shadow = client.post(
        "/api/orders",
        headers={"X-Shadow-Request": "true"},
        json={"customer_email": "alice@example.com", "items": [{"product_id": 1, "quantity": 2}]},
    )
    assert r_shadow.status_code == 201
    assert r_shadow.json()["outbound_dispatched"] is False

    # Get order
    r_get = client.get(f"/api/orders/{order['id']}")
    assert r_get.status_code == 200
    assert r_get.json()["created_at"].endswith("Z")


def test_v2_good_matches_v1(make_client):
    v1 = make_client("v1", "none")
    v2 = make_client("v2", "none")
    assert v1.get("/api/products").json() == v2.get("/api/products").json()
    assert (
        v1.get("/api/products/search?q=mouse").json()
        == v2.get("/api/products/search?q=mouse").json()
    )


def test_v2_seeded_bugs(make_client):
    # field_removed + rounding_bug + enum_changed + timezone_bug + added_field
    v2 = make_client("v2", "field_removed,rounding_bug,enum_changed,timezone_bug,added_field")
    r = v2.post(
        "/api/orders",
        json={"customer_email": "bob@example.com", "items": [{"product_id": 1, "quantity": 1}]},
    )
    assert r.status_code == 201
    data = r.json()
    assert "total_cents" not in data
    assert data["status"] == "confirmed_v2"
    assert data["tax_cents"] == int(12999 * 0.08) - 1

    r_get = v2.get(f"/api/orders/{data['id']}")
    assert r_get.status_code == 200
    get_data = r_get.json()
    assert "total_cents" not in get_data
    assert not get_data["created_at"].endswith("Z")
    assert "loyalty_points" in get_data

    # rare_500 + case_sensitive_search + pagination_off_by_one + array_order_change
    v2_other = make_client(
        "v2", "rare_500,case_sensitive_search,pagination_off_by_one,array_order_change"
    )
    assert v2_other.get("/api/products/search?q=crash").status_code == 500
    assert len(v2_other.get("/api/products/search?q=keyboard").json()["results"]) == 0
    assert len(v2_other.get("/api/products/search?q=Keyboard").json()["results"]) == 1

    p = v2_other.get("/api/products?limit=2&offset=1").json()
    assert p["items"][0]["id"] == 4  # offset=1 became 2, then reversed [3, 4] -> [4, 3]

    r_500 = v2_other.post(
        "/api/orders",
        json={"customer_email": "c@example.com", "items": [{"product_id": 1, "quantity": 99}]},
    )
    assert r_500.status_code == 500
