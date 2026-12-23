import { NextResponse } from "next/server";

import { corsHeaders } from "@/lib/cors";
import { prisma } from "@/lib/prisma";

function parseDate(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return null;
  }

  const timestamp = Date.parse(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== value) {
    return null;
  }

  return new Date(timestamp);
}

function parseMonth(value: string | null) {
  if (value === null || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) {
    return null;
  }

  const [year, month] = value.split("-").map(Number);
  return {
    start: new Date(Date.UTC(year, month - 1, 1)),
    end: new Date(Date.UTC(year, month, 1)),
  };
}

export async function OPTIONS() {
  return NextResponse.json({}, { headers: corsHeaders });
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const monthValue = url.searchParams.get("month");
  const dateToValue = url.searchParams.get("dateTo");
  let end: Date | null = null;

  if (monthValue !== null) {
    const month = parseMonth(monthValue);
    if (!month) {
      return NextResponse.json(
        { error: "month must be a valid YYYY-MM value" },
        { status: 400, headers: corsHeaders },
      );
    }
    end = month.end;
  } else if (dateToValue !== null) {
    end = parseDate(dateToValue);
    if (!end) {
      return NextResponse.json(
        { error: "dateTo must be a valid YYYY-MM-DD date" },
        { status: 400, headers: corsHeaders },
      );
    }
    end = new Date(end.getTime() + 24 * 60 * 60 * 1000);
  }

  try {
    const purchases = await prisma.productProfitPurchase.findMany({
      where: {
        ...(end ? { purchase_date: { lt: end } } : {}),
      },
      include: {
        product: true,
      },
      orderBy: [{ purchase_date: "asc" }, { id: "asc" }],
    });

    return NextResponse.json(purchases, { headers: corsHeaders });
  } catch (error) {
    console.error("Failed to fetch product profit purchases", error);
    return NextResponse.json(
      { error: "Failed to fetch purchase costs" },
      { status: 500, headers: corsHeaders },
    );
  }
}

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    const value: unknown = await request.json();
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return NextResponse.json(
        { error: "A purchase entry is required" },
        { status: 400, headers: corsHeaders },
      );
    }
    body = value as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid JSON" },
      { status: 400, headers: corsHeaders },
    );
  }

  const productId = Number(body.product_id);
  const quantity = Number(body.quantity);
  const unitCost = Number(body.unit_cost);
  const purchaseDate = parseDate(body.purchase_date);

  if (!Number.isInteger(productId) || productId <= 0) {
    return NextResponse.json(
      { error: "product_id must be a positive integer" },
      { status: 400, headers: corsHeaders },
    );
  }
  if (!Number.isInteger(quantity) || quantity <= 0) {
    return NextResponse.json(
      { error: "quantity must be a positive integer" },
      { status: 400, headers: corsHeaders },
    );
  }
  if (!Number.isFinite(unitCost) || unitCost < 0) {
    return NextResponse.json(
      { error: "unit_cost must be a non-negative number" },
      { status: 400, headers: corsHeaders },
    );
  }
  if (!purchaseDate) {
    return NextResponse.json(
      { error: "purchase_date must be a valid YYYY-MM-DD date" },
      { status: 400, headers: corsHeaders },
    );
  }

  try {
    const product = await prisma.product.findUnique({
      where: { product_id: productId },
      select: { product_id: true },
    });
    if (!product) {
      return NextResponse.json(
        { error: "Product not found" },
        { status: 404, headers: corsHeaders },
      );
    }

    const purchase = await prisma.productProfitPurchase.create({
      data: {
        product_id: productId,
        purchase_date: purchaseDate,
        quantity,
        unit_cost: unitCost,
      },
      include: { product: true },
    });

    return NextResponse.json(purchase, { status: 201, headers: corsHeaders });
  } catch (error) {
    console.error("Failed to save product profit purchase", error);
    return NextResponse.json(
      { error: "Failed to save purchase cost" },
      { status: 500, headers: corsHeaders },
    );
  }
}

export async function DELETE(request: Request) {
  let body: Record<string, unknown>;
  try {
    const value: unknown = await request.json();
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return NextResponse.json(
        { error: "A purchase entry id is required" },
        { status: 400, headers: corsHeaders },
      );
    }
    body = value as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid JSON" },
      { status: 400, headers: corsHeaders },
    );
  }

  const id = Number(body.id);
  if (!Number.isInteger(id) || id <= 0) {
    return NextResponse.json(
      { error: "id must be a positive integer" },
      { status: 400, headers: corsHeaders },
    );
  }

  try {
    const result = await prisma.productProfitPurchase.deleteMany({ where: { id } });
    if (result.count === 0) {
      return NextResponse.json(
        { error: "Purchase entry not found" },
        { status: 404, headers: corsHeaders },
      );
    }
    return NextResponse.json({ id }, { headers: corsHeaders });
  } catch (error) {
    console.error("Failed to delete product profit purchase", error);
    return NextResponse.json(
      { error: "Failed to delete purchase cost" },
      { status: 500, headers: corsHeaders },
    );
  }
}
