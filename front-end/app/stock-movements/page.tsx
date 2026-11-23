"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { API_BASE_URL } from "@/lib/config";
import { formatDate, formatDateTime } from "@/lib/date";
import { formatStockQuantity } from "@/lib/stock-units";
import SearchableSelect from "../components/SearchableSelect";

type Product = {
  product_id: number;
  product_name: string;
  type: string;
  size: string;
  unit: string;
};

type Vehicle = {
  vehicle_id: number;
  vehicle_name: string;
};

type Warehouse = {
  warehouse_id: number;
  warehouse_name: string;
};

type LocationType = "vehicle" | "warehouse";

type StockMovement = {
  id: string;
  occurredAt: string;
  type: "INBOUND" | "OUTBOUND" | "TRANSFER_IN" | "TRANSFER_OUT" | "SALE";
  quantityChange: number;
  reference: string;
  description: string;
  staffName: string;
};

type MovementReport = {
  locationType: LocationType;
  locationId: string;
  productId: string;
  currentQuantity: number;
  movements: StockMovement[];
};

type DailyMovement = {
  date: string;
  events: StockMovement[];
  received: number;
  transferredIn: number;
  sold: number;
  removed: number;
  transferredOut: number;
  net: number;
};

function getProductLabel(product: Product) {
  const attributes = [product.type, [product.size, product.unit].filter(Boolean).join(" ")]
    .filter(Boolean)
    .join(", ");
  return attributes ? `${product.product_name} (${attributes})` : product.product_name;
}

function getLocalDateKey(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getMovementLabel(type: StockMovement["type"]) {
  switch (type) {
    case "INBOUND":
      return "Received";
    case "OUTBOUND":
      return "Removed";
    case "TRANSFER_IN":
      return "Transfer in";
    case "TRANSFER_OUT":
      return "Transfer out";
    case "SALE":
      return "Sale";
  }
}

export default function StockMovementsPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [locationType, setLocationType] = useState<LocationType>("vehicle");
  const [locationId, setLocationId] = useState("");
  const [productId, setProductId] = useState("");
  const [physicalCount, setPhysicalCount] = useState("");
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState("");
  const [report, setReport] = useState<MovementReport | null>(null);
  const [reportLoading, setReportLoading] = useState(false);
  const [reportError, setReportError] = useState("");
  const [expandedDate, setExpandedDate] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let cancelled = false;

    async function loadOptions() {
      try {
        const [productResponse, vehicleResponse, warehouseResponse] = await Promise.all([
          fetch(`${API_BASE_URL}/api/products`),
          fetch(`${API_BASE_URL}/api/vehicles`),
          fetch(`${API_BASE_URL}/api/warehouses`),
        ]);
        if (!productResponse.ok || !vehicleResponse.ok || !warehouseResponse.ok) {
          throw new Error("Products and locations could not be loaded.");
        }

        const [productData, vehicleData, warehouseData] = await Promise.all([
          productResponse.json(),
          vehicleResponse.json(),
          warehouseResponse.json(),
        ]);
        if (!Array.isArray(productData) || !Array.isArray(vehicleData) || !Array.isArray(warehouseData)) {
          throw new Error("Unexpected response while loading products and locations.");
        }

        if (!cancelled) {
          const nextProducts = productData as Product[];
          const nextVehicles = vehicleData as Vehicle[];
          const nextWarehouses = warehouseData as Warehouse[];
          const initialLocationType: LocationType = nextVehicles.length > 0 ? "vehicle" : "warehouse";
          const initialLocationId = initialLocationType === "vehicle"
            ? nextVehicles[0]?.vehicle_id
            : nextWarehouses[0]?.warehouse_id;
          setProducts(nextProducts);
          setVehicles(nextVehicles);
          setWarehouses(nextWarehouses);
          if (initialLocationId && nextProducts[0]) setReportLoading(true);
          setLocationType(initialLocationType);
          if (initialLocationId) setLocationId(String(initialLocationId));
          if (nextProducts[0]) setProductId(String(nextProducts[0].product_id));
        }
      } catch (error) {
        console.error("Failed to load stock movement options", error);
        if (!cancelled) {
          setCatalogError(error instanceof Error ? error.message : "Products and locations could not be loaded.");
        }
      } finally {
        if (!cancelled) setCatalogLoading(false);
      }
    }

    void loadOptions();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!locationId || !productId) return;

    const controller = new AbortController();
    const params = new URLSearchParams({ locationType, locationId, productId });

    async function loadReport() {
      try {
        const response = await fetch(`${API_BASE_URL}/api/stock-movements?${params}`, {
          signal: controller.signal,
        });
        const data = await response.json();
        if (!response.ok) {
          throw new Error(data.error || "Stock movements could not be loaded.");
        }
        if (!Number.isFinite(data.currentQuantity) || !Array.isArray(data.movements)) {
          throw new Error("Unexpected response while loading stock movements.");
        }

        setReport({ ...data, locationType, locationId, productId } as MovementReport);
      } catch (error) {
        if (controller.signal.aborted) return;
        console.error("Failed to load stock movements", error);
        setReportError(error instanceof Error ? error.message : "Stock movements could not be loaded.");
      } finally {
        if (!controller.signal.aborted) setReportLoading(false);
      }
    }

    void loadReport();
    return () => controller.abort();
  }, [locationType, locationId, productId, refreshKey]);

  const productOptions = useMemo(
    () => products.map((product) => ({
      value: String(product.product_id),
      label: getProductLabel(product),
      searchText: String(product.product_id),
    })),
    [products],
  );
  const selectedProduct = products.find((product) => String(product.product_id) === productId);
  const selectedLocationName = locationType === "vehicle"
    ? vehicles.find((vehicle) => String(vehicle.vehicle_id) === locationId)?.vehicle_name
    : warehouses.find((warehouse) => String(warehouse.warehouse_id) === locationId)?.warehouse_name;
  const currentReport = report?.locationType === locationType &&
    report.locationId === locationId &&
    report.productId === productId
    ? report
    : null;

  const dailyMovements = useMemo(() => {
    const days = new Map<string, DailyMovement>();
    for (const movement of currentReport?.movements ?? []) {
      const date = getLocalDateKey(movement.occurredAt);
      if (!date) continue;

      let day = days.get(date);
      if (!day) {
        day = {
          date,
          events: [],
          received: 0,
          transferredIn: 0,
          sold: 0,
          removed: 0,
          transferredOut: 0,
          net: 0,
        };
        days.set(date, day);
      }
      day.events.push(movement);
      day.net += movement.quantityChange;
      switch (movement.type) {
        case "INBOUND":
          day.received += movement.quantityChange;
          break;
        case "TRANSFER_IN":
          day.transferredIn += movement.quantityChange;
          break;
        case "SALE":
          day.sold += Math.abs(movement.quantityChange);
          break;
        case "OUTBOUND":
          day.removed += Math.abs(movement.quantityChange);
          break;
        case "TRANSFER_OUT":
          day.transferredOut += Math.abs(movement.quantityChange);
          break;
      }
    }

    return [...days.values()]
      .sort((first, second) => second.date.localeCompare(first.date))
      .map((day) => ({
        ...day,
        events: [...day.events].sort(
          (first, second) => new Date(second.occurredAt).getTime() - new Date(first.occurredAt).getTime(),
        ),
      }));
  }, [currentReport]);

  const netRecordedChange = (currentReport?.movements ?? []).reduce(
    (total, movement) => total + movement.quantityChange,
    0,
  );
  const physicalCountValue = physicalCount === "" ? null : Number(physicalCount);
  const invalidPhysicalCount = physicalCountValue !== null &&
    (!Number.isInteger(physicalCountValue) || physicalCountValue < 0);
  const stockVariance = physicalCountValue !== null &&
    Number.isInteger(physicalCountValue) &&
    physicalCountValue >= 0 &&
    currentReport
    ? physicalCountValue - currentReport.currentQuantity
    : null;

  return (
    <main className="min-h-screen bg-[#f3f6f5] px-4 py-6 text-slate-900 sm:px-6 sm:py-10 lg:px-8">
      <div className="mx-auto max-w-7xl">
        <header className="mb-6 rounded-3xl bg-[#103f3a] px-6 py-7 text-white shadow-lg shadow-teal-950/10 sm:px-9 sm:py-9">
          <p className="text-xs font-semibold tracking-[0.2em] text-teal-200 uppercase">Inventory audit</p>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">Product movement</h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-teal-50/75">
            Review recorded receipts, transfers, and sales for a product in a vehicle or warehouse, grouped by day.
          </p>
        </header>

        {catalogLoading ? (
          <div className="rounded-2xl border border-slate-200 bg-white px-6 py-10 text-sm text-slate-600 shadow-sm" role="status">
            Loading products and locations...
          </div>
        ) : catalogError ? (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 px-6 py-6 text-sm text-rose-800" role="alert">
            {catalogError}
          </div>
        ) : (
          <>
            <section aria-label="Movement filters" className="mb-6 grid gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-3 sm:p-5">
              <label className="text-sm font-medium text-slate-700">
                <span className="mb-2 block">Location type</span>
                <select
                  value={locationType}
                  onChange={(event) => {
                    const nextType = event.target.value as LocationType;
                    const nextLocationId = nextType === "vehicle"
                      ? vehicles[0]?.vehicle_id
                      : warehouses[0]?.warehouse_id;
                    setLocationType(nextType);
                    setLocationId(nextLocationId ? String(nextLocationId) : "");
                    setPhysicalCount("");
                    setExpandedDate(null);
                    setReportError("");
                    setReportLoading(Boolean(nextLocationId && productId));
                  }}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-slate-900 outline-none transition focus:border-cyan-400"
                >
                  <option value="vehicle">Vehicle</option>
                  <option value="warehouse">Warehouse</option>
                </select>
              </label>
              <label className="text-sm font-medium text-slate-700">
                <span className="mb-2 block">{locationType === "vehicle" ? "Vehicle" : "Warehouse"}</span>
                <select
                  value={locationId}
                  onChange={(event) => {
                    setLocationId(event.target.value);
                    setPhysicalCount("");
                    setExpandedDate(null);
                    setReportError("");
                    setReportLoading(Boolean(event.target.value && productId));
                  }}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-slate-900 outline-none transition focus:border-cyan-400"
                >
                  <option value="">Select {locationType === "vehicle" ? "a vehicle" : "a warehouse"}</option>
                  {locationType === "vehicle"
                    ? vehicles.map((vehicle) => (
                        <option key={vehicle.vehicle_id} value={String(vehicle.vehicle_id)}>
                          {vehicle.vehicle_name}
                        </option>
                      ))
                    : warehouses.map((warehouse) => (
                        <option key={warehouse.warehouse_id} value={String(warehouse.warehouse_id)}>
                          {warehouse.warehouse_name}
                        </option>
                      ))}
                </select>
              </label>
              <SearchableSelect
                label="Product"
                options={productOptions}
                value={productId}
                onChange={(nextProductId) => {
                  setProductId(nextProductId);
                  setPhysicalCount("");
                  setExpandedDate(null);
                  setReportError("");
                  setReportLoading(Boolean(nextProductId && locationId));
                }}
                placeholder="Search product name or ID"
              />
            </section>

            {(!vehicles.length && !warehouses.length) || products.length === 0 ? (
              <div className="rounded-2xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-900" role="status">
                {!vehicles.length && !warehouses.length ? "Add a vehicle or warehouse" : "Add a product"} before viewing movement history.
              </div>
            ) : !locationId || !productId ? (
              <div className="rounded-2xl border border-slate-200 bg-white px-6 py-10 text-center text-sm text-slate-500">
                Select a vehicle and product to view movement history.
              </div>
            ) : reportLoading ? (
              <div className="rounded-2xl border border-slate-200 bg-white px-6 py-10 text-sm text-slate-600 shadow-sm" role="status">
                Loading movement history...
              </div>
            ) : reportError ? (
              <div className="rounded-2xl border border-rose-200 bg-rose-50 px-6 py-6 text-sm text-rose-800" role="alert">
                {reportError}
              </div>
            ) : currentReport && selectedProduct && selectedLocationName ? (
              <>
                <section aria-label="Current stock summary" className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                  <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                    <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">System stock now</p>
                    <p className="mt-3 text-2xl font-semibold tracking-tight text-teal-900">
                      {formatStockQuantity(currentReport.currentQuantity, selectedProduct.size, selectedProduct.unit)}
                    </p>
                    <p className="mt-1 truncate text-xs text-slate-500">{selectedLocationName}</p>
                  </article>
                  <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                    <label className="block text-xs font-semibold tracking-wide text-slate-500 uppercase" htmlFor="physical-stock-count">
                      Physical count
                    </label>
                    <input
                      id="physical-stock-count"
                      type="number"
                      min="0"
                      step="1"
                      inputMode="numeric"
                      value={physicalCount}
                      onChange={(event) => setPhysicalCount(event.target.value)}
                      placeholder="Enter counted quantity"
                      className="mt-3 w-full rounded-lg border border-slate-300 px-3 py-2 text-base font-semibold text-slate-900 outline-none focus:border-cyan-500"
                    />
                    <p className={`mt-1 text-xs ${stockVariance === null ? "text-slate-500" : stockVariance === 0 ? "text-emerald-700" : "text-amber-700"}`}>
                      {stockVariance === null
                        ? invalidPhysicalCount
                          ? "Enter a non-negative whole-number count."
                          : "Enter the count to compare with system stock."
                        : stockVariance === 0
                          ? "Physical count matches system stock."
                          : `Difference (physical − system): ${stockVariance > 0 ? "+" : ""}${formatStockQuantity(stockVariance, selectedProduct.size, selectedProduct.unit)}`}
                    </p>
                    <p className="mt-1 text-[11px] text-slate-400">Temporary comparison only; this does not change stock.</p>
                  </article>
                  <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                    <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">Recorded net movement</p>
                    <p className="mt-3 text-2xl font-semibold tracking-tight text-slate-900">
                      {netRecordedChange > 0 ? "+" : ""}
                      {formatStockQuantity(netRecordedChange, selectedProduct.size, selectedProduct.unit)}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">Across {currentReport.movements.length} recorded events</p>
                  </article>
                  <article className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">Selected product</p>
                      <p className="mt-3 truncate text-base font-semibold text-slate-900">{getProductLabel(selectedProduct)}</p>
                      <a href="/stock-remaining" className="mt-1 inline-block text-xs font-medium text-cyan-700 underline">
                        Check stock across all locations
                      </a>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setReportError("");
                        setReportLoading(true);
                        setRefreshKey((current) => current + 1);
                      }}
                      className="shrink-0 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
                    >
                      Refresh
                    </button>
                  </article>
                </section>

                <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                  This report includes saved inventory transactions and sales. Direct stock edits, deleted sales orders, and changes to existing orders are not stored as separate movement events.
                </div>

                <section aria-labelledby="daily-movements-heading" className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                  <div className="border-b border-slate-200 px-5 py-4 sm:px-6">
                    <h2 id="daily-movements-heading" className="text-lg font-semibold text-slate-950">Daily movement</h2>
                    <p className="mt-1 text-xs text-slate-500">All recorded history, newest day first. Select a day to inspect individual events.</p>
                  </div>

                  {dailyMovements.length === 0 ? (
                    <p className="px-5 py-10 text-center text-sm text-slate-500">
                      No recorded movements for this product and location. The current stock may come from an opening balance or an unrecorded stock edit.
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
                        <thead className="bg-slate-50 text-xs font-semibold text-slate-500">
                          <tr>
                            <th scope="col" className="px-4 py-3">Day</th>
                            <th scope="col" className="px-4 py-3 text-right">Received</th>
                            <th scope="col" className="px-4 py-3 text-right">Transfer in</th>
                            <th scope="col" className="px-4 py-3 text-right">Sold</th>
                            <th scope="col" className="px-4 py-3 text-right">Removed</th>
                            <th scope="col" className="px-4 py-3 text-right">Transfer out</th>
                            <th scope="col" className="px-4 py-3 text-right">Net change</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          {dailyMovements.map((day) => (
                            <Fragment key={day.date}>
                              <tr className="hover:bg-slate-50">
                                <td className="whitespace-nowrap px-4 py-3 font-medium text-slate-800">
                                  <button
                                    type="button"
                                    aria-expanded={expandedDate === day.date}
                                    onClick={() => setExpandedDate((current) => current === day.date ? null : day.date)}
                                    className="text-left text-cyan-800 underline decoration-cyan-200 underline-offset-4"
                                  >
                                    {formatDate(new Date(`${day.date}T12:00:00`))}
                                    <span className="ml-2 text-xs text-slate-400">({day.events.length})</span>
                                  </button>
                                </td>
                                <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-emerald-700">{day.received ? `+${day.received}` : "—"}</td>
                                <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-emerald-700">{day.transferredIn ? `+${day.transferredIn}` : "—"}</td>
                                <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-rose-700">{day.sold ? `-${day.sold}` : "—"}</td>
                                <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-rose-700">{day.removed ? `-${day.removed}` : "—"}</td>
                                <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-rose-700">{day.transferredOut ? `-${day.transferredOut}` : "—"}</td>
                                <td className={`whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums ${day.net > 0 ? "text-emerald-700" : day.net < 0 ? "text-rose-700" : "text-slate-600"}`}>
                                  {day.net > 0 ? "+" : ""}{day.net}
                                </td>
                              </tr>
                              {expandedDate === day.date && (
                                <tr className="bg-slate-50">
                                  <td colSpan={7} className="px-4 py-3 sm:px-6">
                                    <ul className="divide-y divide-slate-200">
                                      {day.events.map((movement) => (
                                        <li key={movement.id} className="grid gap-1 py-3 text-xs sm:grid-cols-[8rem_7rem_minmax(12rem,1fr)_auto] sm:items-center sm:gap-4">
                                          <time className="text-slate-500">{formatDateTime(movement.occurredAt)}</time>
                                          <span className="font-semibold text-slate-800">{getMovementLabel(movement.type)}</span>
                                          <span className="text-slate-600">{movement.description} · {movement.staffName}</span>
                                          <span className={`font-semibold tabular-nums sm:text-right ${movement.quantityChange > 0 ? "text-emerald-700" : "text-rose-700"}`}>
                                            {movement.quantityChange > 0 ? "+" : ""}
                                            {formatStockQuantity(movement.quantityChange, selectedProduct.size, selectedProduct.unit)}
                                            <span className="ml-2 font-normal text-slate-500">{movement.reference}</span>
                                          </span>
                                        </li>
                                      ))}
                                    </ul>
                                  </td>
                                </tr>
                              )}
                            </Fragment>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              </>
            ) : null}
          </>
        )}
      </div>
    </main>
  );
}
