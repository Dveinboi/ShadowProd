import asyncio
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from datetime import UTC, timedelta
from typing import Any

from fastapi import Depends, FastAPI, Header, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_db, init_db
from app.models import Order, OrderItem, Product

TAX_RATE = 0.08


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncGenerator[None, None]:
    init_db()
    yield


app = FastAPI(title="ShadowProd Demo App", version="1.0.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


def _effective_bugs(
    x_shadow_seeded_bugs: str | None = None,
    x_shadow_request: str | None = None,
) -> set[str]:
    settings = get_settings()
    if settings.app_version != "v2":
        return set()
    if x_shadow_seeded_bugs is not None and (x_shadow_request or "").lower() == "true":
        return {
            b.strip()
            for b in x_shadow_seeded_bugs.split(",")
            if b.strip() and b.strip() != "none"
        }
    return settings.active_bugs


class OrderItemRequest(BaseModel):
    product_id: int
    quantity: int = Field(gt=0, le=100)


class CreateOrderRequest(BaseModel):
    customer_email: str
    items: list[OrderItemRequest] = Field(min_length=1)


@app.get("/health")
def health() -> dict[str, str]:
    settings = get_settings()
    return {"status": "ok", "version": settings.app_version}


@app.get("/api/products")
async def list_products(
    limit: int = Query(default=10, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    category: str | None = None,
    x_shadow_seeded_bugs: str | None = Header(default=None),
    x_shadow_request: str | None = Header(default=None),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    bugs = _effective_bugs(x_shadow_seeded_bugs, x_shadow_request)
    effective_offset = offset + 1 if "pagination_off_by_one" in bugs and offset > 0 else offset

    stmt = select(Product).order_by(Product.id)
    if category:
        stmt = stmt.where(Product.category == category)
    products = list(db.scalars(stmt.offset(effective_offset).limit(limit)).all())

    if "n_plus_one_latency" in bugs:
        await asyncio.sleep(0.03 * len(products))

    items = []
    for p in products:
        item: dict[str, Any] = {
            "id": p.id,
            "sku": p.sku,
            "name": p.name,
            "category": p.category,
            "price_cents": p.price_cents,
            "stock": p.stock,
        }
        if "added_field" in bugs:
            item["promo_badge"] = "SALE" if p.price_cents < 10000 else None
        items.append(item)

    if "array_order_change" in bugs:
        items.reverse()

    return {"items": items, "count": len(items), "offset": offset, "limit": limit}


@app.get("/api/products/search")
def search_products(
    q: str = Query(min_length=1),
    x_shadow_seeded_bugs: str | None = Header(default=None),
    x_shadow_request: str | None = Header(default=None),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    bugs = _effective_bugs(x_shadow_seeded_bugs, x_shadow_request)
    if "rare_500" in bugs and q.lower() == "crash":
        raise HTTPException(status_code=500, detail="Simulated rare search failure")

    products = list(db.scalars(select(Product).order_by(Product.id)).all())
    if "case_sensitive_search" in bugs:
        matched = [p for p in products if q in p.name or q in p.category]
    else:
        q_lower = q.lower()
        matched = [
            p for p in products if q_lower in p.name.lower() or q_lower in p.category.lower()
        ]

    return {
        "query": q,
        "results": [
            {
                "id": p.id,
                "sku": p.sku,
                "name": p.name,
                "category": p.category,
                "price_cents": p.price_cents,
            }
            for p in matched
        ],
    }


@app.get("/api/products/{product_id}")
def get_product(product_id: int, db: Session = Depends(get_db)) -> dict[str, Any]:
    product = db.get(Product, product_id)
    if not product:
        raise HTTPException(status_code=404, detail="Product not found")
    return {
        "id": product.id,
        "sku": product.sku,
        "name": product.name,
        "category": product.category,
        "price_cents": product.price_cents,
        "stock": product.stock,
    }


@app.post("/api/orders", status_code=201)
def create_order(
    payload: CreateOrderRequest,
    x_shadow_request: str | None = Header(default=None),
    x_shadow_seeded_bugs: str | None = Header(default=None),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    bugs = _effective_bugs(x_shadow_seeded_bugs, x_shadow_request)
    is_shadow = (x_shadow_request or "").lower() == "true"

    if "rare_500" in bugs and any(item.quantity == 99 for item in payload.items):
        raise HTTPException(status_code=500, detail="Simulated rare order failure")

    subtotal = 0
    order_items: list[OrderItem] = []
    for req_item in payload.items:
        product = db.get(Product, req_item.product_id)
        if not product:
            raise HTTPException(status_code=404, detail=f"Product {req_item.product_id} not found")
        subtotal += product.price_cents * req_item.quantity
        order_items.append(
            OrderItem(
                product_id=product.id,
                quantity=req_item.quantity,
                unit_price_cents=product.price_cents,
            )
        )

    if "rounding_bug" in bugs:
        # Deliberate integer truncation bug instead of proper rounding
        tax_cents = int(subtotal * TAX_RATE) - 1 if subtotal > 0 else 0
    else:
        tax_cents = round(subtotal * TAX_RATE)

    total_cents = subtotal + tax_cents
    status_val = "confirmed_v2" if "enum_changed" in bugs else "CONFIRMED"

    order = Order(
        customer_email=payload.customer_email,
        status=status_val,
        subtotal_cents=subtotal,
        tax_cents=tax_cents,
        total_cents=total_cents,
        items=order_items,
    )
    db.add(order)
    db.commit()
    db.refresh(order)

    # Outbound side effects (email / external fulfillment) are skipped in shadow mode
    outbound_dispatched = not is_shadow

    resp: dict[str, Any] = {
        "id": order.id,
        "status": order.status,
        "subtotal_cents": order.subtotal_cents,
        "tax_cents": order.tax_cents,
        "total_cents": order.total_cents,
        "outbound_dispatched": outbound_dispatched,
    }
    if "field_removed" in bugs:
        resp.pop("total_cents", None)
    return resp


@app.get("/api/orders/{order_id}")
def get_order(
    order_id: int,
    x_shadow_request: str | None = Header(default=None),
    x_shadow_seeded_bugs: str | None = Header(default=None),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    bugs = _effective_bugs(x_shadow_seeded_bugs, x_shadow_request)
    order = db.get(Order, order_id)
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")

    created_at = order.created_at
    if created_at.tzinfo is None:
        created_at = created_at.replace(tzinfo=UTC)

    if "timezone_bug" in bugs:
        created_at_str = (
            (created_at + timedelta(hours=5, minutes=30)).replace(tzinfo=None).isoformat()
        )
    else:
        created_at_str = created_at.isoformat().replace("+00:00", "Z")

    items_list = [
        {
            "product_id": item.product_id,
            "quantity": item.quantity,
            "unit_price_cents": item.unit_price_cents,
        }
        for item in order.items
    ]
    if "array_order_change" in bugs:
        items_list.reverse()

    resp: dict[str, Any] = {
        "id": order.id,
        "customer_email": order.customer_email,
        "status": order.status,
        "subtotal_cents": order.subtotal_cents,
        "tax_cents": order.tax_cents,
        "total_cents": order.total_cents,
        "created_at": created_at_str,
        "items": items_list,
    }
    if "field_removed" in bugs:
        resp.pop("total_cents", None)
    if "added_field" in bugs:
        resp["loyalty_points"] = order.subtotal_cents // 100
    return resp


@app.post("/api/payments")
def process_payment() -> dict[str, str]:
    return {"status": "charged", "note": "must never be replayed in shadow"}
