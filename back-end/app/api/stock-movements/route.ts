import { NextResponse } from "next/server";

import { prisma } from "@/lib/prisma";
import { corsHeaders } from "@/lib/cors";

export async function OPTIONS() {
  return NextResponse.json({}, { headers: corsHeaders });
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const locationType = url.searchParams.get("locationType");
  const locationId = Number(url.searchParams.get("locationId"));
  const productId = Number(url.searchParams.get("productId"));

  if (
    (locationType !== "vehicle" && locationType !== "warehouse") ||
    !Number.isInteger(locationId) || locationId <= 0 ||
    !Number.isInteger(productId) || productId <= 0
  ) {
    return NextResponse.json(
      { error: "locationType must be vehicle or warehouse, and locationId and productId must be positive integers" },
      { status: 400, headers: corsHeaders },
    );
  }

  try {
    const [vehicle, warehouse, product] = await Promise.all([
      locationType === "vehicle"
        ? prisma.vehicle.findUnique({ where: { vehicle_id: locationId } })
        : Promise.resolve(null),
      locationType === "warehouse"
        ? prisma.warehouse.findUnique({ where: { warehouse_id: locationId } })
        : Promise.resolve(null),
      prisma.product.findUnique({ where: { product_id: productId } }),
    ]);
    const locationName = vehicle?.vehicle_name ?? warehouse?.warehouse_name;

    if (!locationName || !product) {
      return NextResponse.json(
        { error: !locationName ? `${locationType === "vehicle" ? "Vehicle" : "Warehouse"} not found` : "Product not found" },
        { status: 404, headers: corsHeaders },
      );
    }

    const [stock, transactions, salesOrders] = await Promise.all([
      locationType === "vehicle"
        ? prisma.vehicleStock.findUnique({
            where: {
              vehicle_id_product_id: {
                vehicle_id: locationId,
                product_id: productId,
              },
            },
            select: { quantity: true },
          })
        : prisma.warehouseStock.findUnique({
            where: {
              warehouse_id_product_id: {
                warehouse_id: locationId,
                product_id: productId,
              },
            },
            select: { quantity: true },
          }),
      prisma.inventoryTransaction.findMany({
        where: {
          details: { some: { product_id: productId } },
          OR: locationType === "vehicle"
            ? [
                { transaction_type: "INBOUND", to_vehicle_id: locationId },
                { transaction_type: "OUTBOUND", from_vehicle_id: locationId },
                {
                  transaction_type: "TRANSFER",
                  OR: [{ from_vehicle_id: locationId }, { to_vehicle_id: locationId }],
                },
              ]
            : [
                { transaction_type: "INBOUND", to_warehouse_id: locationId },
                { transaction_type: "OUTBOUND", from_warehouse_id: locationId },
                {
                  transaction_type: "TRANSFER",
                  OR: [{ from_warehouse_id: locationId }, { to_warehouse_id: locationId }],
                },
              ],
        },
        orderBy: [{ date_time: "asc" }, { transaction_id: "asc" }],
        include: {
          staff: { select: { staff_name: true } },
          fromWarehouse: { select: { warehouse_name: true } },
          toWarehouse: { select: { warehouse_name: true } },
          fromVehicle: { select: { vehicle_name: true } },
          toVehicle: { select: { vehicle_name: true } },
          details: {
            where: { product_id: productId },
            select: { quantity: true },
          },
        },
      }),
      prisma.salesOrder.findMany({
        where: {
          ...(locationType === "vehicle"
            ? { source_vehicle_id: locationId }
            : { source_warehouse_id: locationId }),
          details: { some: { product_id: productId } },
        },
        orderBy: [{ order_date: "asc" }, { order_id: "asc" }],
        include: {
          salesperson: { select: { staff_name: true } },
          details: {
            where: { product_id: productId },
            select: { quantity_sold: true },
          },
        },
      }),
    ]);

    const movements = transactions.flatMap((transaction) => {
      const quantity = transaction.details.reduce((total, detail) => total + detail.quantity, 0);
      if (quantity <= 0) return [];

      if (transaction.transaction_type === "INBOUND") {
        return [{
          id: `inventory-${transaction.transaction_id}-in`,
          occurredAt: transaction.date_time,
          type: "INBOUND",
          quantityChange: quantity,
          reference: `Transaction #${transaction.transaction_id}`,
          description: `Received into ${locationName}`,
          staffName: transaction.staff.staff_name,
        }];
      }

      if (transaction.transaction_type === "OUTBOUND") {
        return [{
          id: `inventory-${transaction.transaction_id}-out`,
          occurredAt: transaction.date_time,
          type: "OUTBOUND",
          quantityChange: -quantity,
          reference: `Transaction #${transaction.transaction_id}`,
          description: `Removed from ${locationName}`,
          staffName: transaction.staff.staff_name,
        }];
      }

      if (transaction.transaction_type === "TRANSFER") {
        const transferredIn = locationType === "vehicle"
          ? transaction.to_vehicle_id === locationId
          : transaction.to_warehouse_id === locationId;
        const transferredOut = locationType === "vehicle"
          ? transaction.from_vehicle_id === locationId
          : transaction.from_warehouse_id === locationId;
        if (transferredIn) {
          const sourceName = transaction.fromVehicle?.vehicle_name ??
            transaction.fromWarehouse?.warehouse_name ?? "another location";
          return [{
            id: `inventory-${transaction.transaction_id}-transfer-in`,
            occurredAt: transaction.date_time,
            type: "TRANSFER_IN",
            quantityChange: quantity,
            reference: `Transaction #${transaction.transaction_id}`,
            description: `Transferred from ${sourceName}`,
            staffName: transaction.staff.staff_name,
          }];
        }

        if (transferredOut) {
          const destinationName = transaction.toVehicle?.vehicle_name ??
            transaction.toWarehouse?.warehouse_name ?? "another location";
          return [{
            id: `inventory-${transaction.transaction_id}-transfer-out`,
            occurredAt: transaction.date_time,
            type: "TRANSFER_OUT",
            quantityChange: -quantity,
            reference: `Transaction #${transaction.transaction_id}`,
            description: `Transferred to ${destinationName}`,
            staffName: transaction.staff.staff_name,
          }];
        }
      }

      return [];
    });

    for (const order of salesOrders) {
      const quantity = order.details.reduce((total, detail) => total + detail.quantity_sold, 0);
      if (quantity <= 0) continue;

      movements.push({
        id: `sale-${order.order_id}`,
        occurredAt: order.order_date,
        type: "SALE",
        quantityChange: -quantity,
        reference: `SO-${order.order_number}`,
        description: `Sold to ${order.customer_name}`,
        staffName: order.salesperson.staff_name,
      });
    }

    movements.sort((first, second) =>
      new Date(first.occurredAt).getTime() - new Date(second.occurredAt).getTime() ||
      first.id.localeCompare(second.id),
    );

    return NextResponse.json({
      location: { type: locationType, id: locationId, name: locationName },
      product: {
        product_id: product.product_id,
        product_name: product.product_name,
        type: product.type,
        size: product.size,
        unit: product.unit,
      },
      currentQuantity: stock?.quantity ?? 0,
      movements,
    }, { headers: corsHeaders });
  } catch (error) {
    console.error("Failed to fetch stock movements", error);
    return NextResponse.json(
      { error: "Failed to fetch stock movements" },
      { status: 500, headers: corsHeaders },
    );
  }
}
