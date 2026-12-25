"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { API_BASE_URL } from "@/lib/config";
import { formatCurrency } from "@/lib/currency";
import { formatStockQuantity, getUnitsPerPack } from "@/lib/stock-units";
import { formatDate, formatDateTime } from "@/lib/date";
import { formatSalesOrderNumber } from "@/lib/order-number";
import BrandMark from "../components/BrandMark";
import SearchableSelect from "../components/SearchableSelect";

type Product = {
  product_id: number;
  product_name: string;
  type: string;
  size: string;
  unit: string;
  retail_price: number;
};

type Customer = {
  customer_id: number;
  customer_name: string;
  phone_number?: string | null;
  place_link?: string | null;
};

type Warehouse = {
  warehouse_id: number;
  warehouse_name: string;
};

type Vehicle = {
  vehicle_id: number;
  vehicle_name: string;
};

type Staff = {
  staff_id: number;
  staff_name: string;
};

type ProductStock = {
  product_id: number;
  quantity: number;
  warehouse_id?: number;
  vehicle_id?: number;
};

type OrderDetail = {
  product_id: number;
  quantity_sold: number;
  sold_at_price: number;
  product?: Pick<Product, "product_id" | "product_name" | "type" | "size" | "unit">;
};

type SalesOrder = {
  order_id: number;
  order_number: number;
  customer_name?: string;
  customer?: Pick<Customer, "customer_name" | "phone_number" | "place_link"> | null;
  discount_amount: number;
  tax_rate: number;
  total_amount: number;
  is_paid: boolean;
  order_date: string;
  salesperson?: { staff_id: number; staff_name: string };
  sourceWarehouse?: { warehouse_name: string };
  sourceVehicle?: { vehicle_name: string };
  details?: OrderDetail[];
};

type SaleLine = {
  productId: string;
  quantity: string;
  price: string;
  lineTotal: string;
  priceEntry: "unit" | "total";
};

type SaleForm = {
  customerId: string;
  paymentStatus: "paid" | "unpaid";
  sourceType: "warehouse" | "vehicle";
  sourceId: string;
  discountAmount: string;
  includeTax: boolean;
  lines: SaleLine[];
};

const buildEmptyLine = (): SaleLine => ({
  productId: "",
  quantity: "1",
  price: "0",
  lineTotal: "0",
  priceEntry: "unit",
});

const initialForm: SaleForm = {
  customerId: "",
  paymentStatus: "unpaid",
  sourceType: "warehouse",
  sourceId: "",
  discountAmount: "0",
  includeTax: false,
  lines: [buildEmptyLine()],
};

function getProductLabel(product: Pick<Product, "product_name" | "type" | "size" | "unit">) {
  const attributes = [product.type, [product.size, product.unit].filter(Boolean).join(" ")]
    .filter(Boolean)
    .join(", ");
  return attributes ? `${product.product_name} (${attributes})` : product.product_name;
}

function getInvoiceNumber(order: Pick<SalesOrder, "order_id" | "order_date">) {
  const year = new Date(order.order_date).getFullYear().toString().slice(-2);
  return `IV${year}-${String(order.order_id).padStart(5, "0")}`;
}

function getDueDate(orderDate: string) {
  const dueDate = new Date(orderDate);
  dueDate.setDate(dueDate.getDate() + 30);
  return formatDate(dueDate);
}

function getLocalDateValue(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getSaleLineTotal(line: SaleLine) {
  const quantity = Number(line.quantity) || 0;
  const amount = Number(line.priceEntry === "total" ? line.lineTotal : line.price) || 0;
  return line.priceEntry === "total" ? amount : quantity * amount;
}

function getSaleLineUnitPrice(line: SaleLine) {
  if (line.priceEntry === "unit") {
    return Number(line.price) || 0;
  }

  const quantity = Number(line.quantity);
  const lineTotal = Number(line.lineTotal);
  return quantity > 0 && Number.isFinite(lineTotal) ? lineTotal / quantity : 0;
}

export default function SalesPage() {
  const [sales, setSales] = useState<SalesOrder[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [warehouseStocks, setWarehouseStocks] = useState<ProductStock[]>([]);
  const [vehicleStocks, setVehicleStocks] = useState<ProductStock[]>([]);
  const [orderDateFrom, setOrderDateFrom] = useState<string | null>(null);
  const [orderDateTo, setOrderDateTo] = useState<string | null>(null);
  const [sourceFilter, setSourceFilter] = useState("all");
  const [salespersonFilter, setSalespersonFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(0);
  const [loading, setLoading] = useState(true);
  const [stockLoading, setStockLoading] = useState(true);
  const [stockError, setStockError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [invoiceOrder, setInvoiceOrder] = useState<SalesOrder | null>(null);
  const [form, setForm] = useState<SaleForm>(initialForm);

  const loadSalesData = useCallback(async () => {
    setLoading(true);
    setStockLoading(true);
    setStockError(null);

    try {
      const salesParams = new URLSearchParams({
        page: String(page),
        pageSize: "50",
      });
      if (sourceFilter !== "all") {
        const [sourceType, sourceId = ""] = sourceFilter.split(":");
        salesParams.set(
          sourceType === "warehouse" ? "sourceWarehouseId" : "sourceVehicleId",
          sourceId,
        );
      }
      if (salespersonFilter !== "all") {
        salesParams.set("salespersonId", salespersonFilter);
      }
      if (orderDateFrom) {
        salesParams.set("dateFrom", orderDateFrom);
        salesParams.set(
          "timezoneOffsetFrom",
          String(new Date(`${orderDateFrom}T12:00:00`).getTimezoneOffset()),
        );
      }
      if (orderDateTo) {
        salesParams.set("dateTo", orderDateTo);
        salesParams.set(
          "timezoneOffsetTo",
          String(new Date(`${orderDateTo}T12:00:00`).getTimezoneOffset()),
        );
      }

      const [
        salesResponse,
        productResponse,
        warehouseResponse,
        vehicleResponse,
        customerResponse,
        warehouseStockResponse,
        vehicleStockResponse,
        staffResponse,
      ] = await Promise.all([
        fetch(`${API_BASE_URL}/api/sales-orders?${salesParams}`),
        fetch(`${API_BASE_URL}/api/products`),
        fetch(`${API_BASE_URL}/api/warehouses`),
        fetch(`${API_BASE_URL}/api/vehicles`),
        fetch(`${API_BASE_URL}/api/customers`),
        fetch(`${API_BASE_URL}/api/warehouse-stocks`),
        fetch(`${API_BASE_URL}/api/vehicle-stocks`),
        fetch(`${API_BASE_URL}/api/staff`),
      ]);

      if (!customerResponse.ok) {
        throw new Error("Failed to load customer records.");
      }

      if (!warehouseStockResponse.ok || !vehicleStockResponse.ok) {
        throw new Error("Failed to load stock availability.");
      }
      if (!staffResponse.ok) {
        throw new Error("Failed to load salesperson records.");
      }

      const [
        salesData,
        productData,
        warehouseData,
        vehicleData,
        customerData,
        warehouseStockData,
        vehicleStockData,
        staffData,
      ] = await Promise.all([
        salesResponse.json(),
        productResponse.json(),
        warehouseResponse.json(),
        vehicleResponse.json(),
        customerResponse.json(),
        warehouseStockResponse.json(),
        vehicleStockResponse.json(),
        staffResponse.json(),
      ]);

      if (!Array.isArray(salesData.items) || !Number.isInteger(salesData.pagination?.totalPages)) {
        throw new Error("Unexpected response while loading sales orders.");
      }
      const nextSales = salesData.items as SalesOrder[];
      setTotalPages(salesData.pagination.totalPages);
      const nextProducts = Array.isArray(productData) ? productData : [];
      const nextWarehouses = Array.isArray(warehouseData) ? warehouseData : [];
      const nextVehicles = Array.isArray(vehicleData) ? vehicleData : [];
      const nextCustomers = Array.isArray(customerData) ? customerData : [];
      const nextWarehouseStocks = Array.isArray(warehouseStockData) ? warehouseStockData : [];
      const nextVehicleStocks = Array.isArray(vehicleStockData) ? vehicleStockData : [];
      const nextStaff = Array.isArray(staffData) ? staffData : [];

      setSales(nextSales);
      setProducts(nextProducts);
      setWarehouses(nextWarehouses);
      setVehicles(nextVehicles);
      setCustomers(nextCustomers);
      setWarehouseStocks(nextWarehouseStocks);
      setVehicleStocks(nextVehicleStocks);
      setStaff(nextStaff);

      if (nextProducts[0]) {
        setForm((current) => ({
          ...current,
          lines: current.lines.map((line, index) =>
            index === 0 ? { ...line, productId: String(nextProducts[0].product_id), price: String(nextProducts[0].retail_price) } : line,
          ),
        }));
      }

      if (nextWarehouses[0]) {
        setForm((current) =>
          current.sourceId
            ? current
            : { ...current, sourceId: String(nextWarehouses[0].warehouse_id) },
        );
      }
    } catch (error) {
      console.error("Failed to load sales data", error);
      setMessage("Failed to load sales data.");
      setStockError("Stock availability could not be loaded.");
    } finally {
      setLoading(false);
      setStockLoading(false);
    }
  }, [page, orderDateFrom, orderDateTo, sourceFilter, salespersonFilter]);

  useEffect(() => {
    if (orderDateFrom === null && orderDateTo === null) {
      const today = getLocalDateValue(new Date());
      const initializationTimer = window.setTimeout(() => {
        setOrderDateFrom(today);
        setOrderDateTo(today);
      }, 0);
      return () => window.clearTimeout(initializationTimer);
    }

    void Promise.resolve().then(loadSalesData);
  }, [loadSalesData, orderDateFrom, orderDateTo]);

  const sourceOptions = form.sourceType === "warehouse" ? warehouses : vehicles;
  const customerOptions = useMemo(
    () =>
      customers.map((customer) => ({
        value: String(customer.customer_id),
        label: customer.customer_name,
        searchText: customer.phone_number ?? "",
      })),
    [customers],
  );
  const productOptions = useMemo(
    () =>
      products.map((product) => ({
        value: String(product.product_id),
        label: getProductLabel(product),
      })),
    [products],
  );

  const totalValue = useMemo(
    () => form.lines.reduce((sum, line) => sum + getSaleLineTotal(line), 0),
    [form.lines],
  );
  const discountValue = Number(form.discountAmount);
  const taxableAmount = Math.max(0, totalValue - (Number.isFinite(discountValue) ? discountValue : 0));
  const taxAmount = form.includeTax ? Math.round((taxableAmount * 0.1 + Number.EPSILON) * 100) / 100 : 0;
  const orderTotal = taxableAmount + taxAmount;

  const invoiceDetails = invoiceOrder?.details ?? [];
  const invoiceSubtotal = invoiceDetails.reduce(
    (sum, detail) => sum + Number(detail.quantity_sold) * Number(detail.sold_at_price),
    0,
  );
  const invoiceTaxableAmount = Math.max(0, invoiceSubtotal - Number(invoiceOrder?.discount_amount || 0));
  const invoiceTaxAmount = Math.round(
    (invoiceTaxableAmount * Number(invoiceOrder?.tax_rate || 0) + Number.EPSILON) * 100,
  ) / 100;
  const invoiceQuantity = invoiceDetails.reduce((sum, detail) => sum + Number(detail.quantity_sold), 0);

  const addLine = () => {
    const nextProduct = products[0];
    setForm((current) => ({
      ...current,
      lines: [
        ...current.lines,
        {
          productId: nextProduct ? String(nextProduct.product_id) : "",
          quantity: "1",
          price: nextProduct ? String(nextProduct.retail_price) : "0",
          lineTotal: nextProduct ? String(nextProduct.retail_price) : "0",
          priceEntry: "unit",
        },
      ],
    }));
  };

  const updateLine = (index: number, field: "quantity" | "price" | "lineTotal", value: string) => {
    setForm((current) => ({
      ...current,
      lines: current.lines.map((line, lineIndex) =>
        lineIndex === index ? { ...line, [field]: value } : line,
      ),
    }));
  };

  const toggleLinePriceEntry = (index: number) => {
    setForm((current) => ({
      ...current,
      lines: current.lines.map((line, lineIndex) => {
        if (lineIndex !== index) {
          return line;
        }

        if (line.priceEntry === "unit") {
          const quantity = Number(line.quantity) || 0;
          return {
            ...line,
            priceEntry: "total",
            lineTotal: String(quantity * (Number(line.price) || 0)),
          };
        }

        return {
          ...line,
          priceEntry: "unit",
          price: String(getSaleLineUnitPrice(line)),
        };
      }),
    }));
  };

  const removeLine = (index: number) => {
    setForm((current) => ({
      ...current,
      lines: current.lines.length > 1 ? current.lines.filter((_, lineIndex) => lineIndex !== index) : current.lines,
    }));
  };

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const validLines = form.lines.filter((line) => {
      const productId = Number(line.productId);
      const quantity = Number(line.quantity);
      const amount = Number(line.priceEntry === "total" ? line.lineTotal : line.price);
      return Number.isInteger(productId) && productId > 0 && Number.isInteger(quantity) && quantity > 0 && Number.isFinite(amount) && amount >= 0;
    });

    if (!form.customerId) {
      setMessage("Please select a customer.");
      return;
    }

    if (!form.sourceId) {
      setMessage("Please select a source warehouse or vehicle.");
      return;
    }

    if (validLines.length === 0 || validLines.length !== form.lines.length) {
      setMessage("Please add at least one valid product item.");
      return;
    }

    if (!Number.isFinite(discountValue) || discountValue < 0 || discountValue > totalValue) {
      setMessage("Discount must be between 0 and the item subtotal.");
      return;
    }

    setSaving(true);
    setMessage(null);

    try {
      const payload = {
        customer_id: Number(form.customerId),
        is_paid: form.paymentStatus === "paid",
        source_warehouse_id: form.sourceType === "warehouse" ? Number(form.sourceId) : null,
        source_vehicle_id: form.sourceType === "vehicle" ? Number(form.sourceId) : null,
        discount_amount: discountValue,
        include_tax: form.includeTax,
        total_amount: orderTotal,
        items: validLines.map((line) => ({
          product_id: Number(line.productId),
          quantity_sold: Number(line.quantity),
          sold_at_price: getSaleLineUnitPrice(line),
        })),
      };

      const response = await fetch(`${API_BASE_URL}/api/sales-orders`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Failed to save sales order.");
      }

      setForm({
        customerId: "",
        paymentStatus: "unpaid",
        sourceType: "warehouse",
        sourceId: warehouses[0] ? String(warehouses[0].warehouse_id) : "",
        discountAmount: "0",
        includeTax: false,
        lines: [buildEmptyLine()],
      });
      if (page === 1) {
        await loadSalesData();
      } else {
        setPage(1);
      }
      setMessage("Sale recorded successfully.");
    } catch (error) {
      console.error("Sale creation failed", error);
      setMessage(error instanceof Error ? error.message : "Failed to record sale.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="min-h-screen bg-white px-4 py-8 text-slate-900 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-7xl">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="mt-2 text-3xl font-bold text-slate-900">Sales orders</h1>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mb-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="grid gap-4 md:grid-cols-4">
            <label className="text-sm text-slate-700 md:col-span-2">
              <SearchableSelect
                label="ລູກຄ້າ"
                options={customerOptions}
                value={form.customerId}
                onChange={(customerId) => setForm((current) => ({ ...current, customerId }))}
                placeholder="ຄົ້ນຫາລູກຄ້າຕາມຊື່ ຫຼື ເບີໂທ"
              />
              {customers.length === 0 && (
                <span className="mt-1 block text-xs text-slate-500">
                  No customers yet. <a href="/customers" className="text-cyan-700 underline">ເລືອກລູກຄ້າ</a>.
                </span>
              )}
            </label>

            <label className="text-sm text-slate-700">
              <span className="mb-2 block">ການຊຳລະ</span>
              <select
                value={form.paymentStatus}
                onChange={(event) => setForm((current) => ({
                  ...current,
                  paymentStatus: event.target.value as SaleForm["paymentStatus"],
                }))}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-slate-900 outline-none transition focus:border-cyan-400"
              >
                <option value="unpaid">ຕິດໜີ້</option>
              </select>
            </label>

            <label className="text-sm text-slate-700">
              <span className="mb-2 block">ປະເພດສາງທີ່ຂາຍອອກ</span>
              <select
                value={form.sourceType}
                onChange={(event) => {
                  const nextType = event.target.value as "warehouse" | "vehicle";
                  const nextSourceId =
                    nextType === "warehouse"
                      ? warehouses[0]?.warehouse_id ?? ""
                      : vehicles[0]?.vehicle_id ?? "";

                  setForm((current) => ({
                    ...current,
                    sourceType: nextType,
                    sourceId: String(nextSourceId),
                  }));
                }}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-slate-900 outline-none transition focus:border-cyan-400"
              >
                <option value="warehouse">ສາງ</option>
                <option value="vehicle">ລົດ</option>
              </select>
            </label>

            <label className="text-sm text-slate-700 md:col-span-2">
              <span className="mb-2 block">Source</span>
              <select
                value={form.sourceId}
                onChange={(event) => setForm((current) => ({ ...current, sourceId: event.target.value }))}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-slate-900 outline-none transition focus:border-cyan-400"
              >
                <option value="">Select source</option>
                {sourceOptions.map((location) => (
                  <option
                    key={form.sourceType === "warehouse" ? (location as Warehouse).warehouse_id : (location as Vehicle).vehicle_id}
                    value={String(form.sourceType === "warehouse" ? (location as Warehouse).warehouse_id : (location as Vehicle).vehicle_id)}
                  >
                    {form.sourceType === "warehouse" ? (location as Warehouse).warehouse_name : (location as Vehicle).vehicle_name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="mt-6 space-y-4">
            {form.lines.map((line, index) => {
              const selectedProduct = products.find(
                (product) => String(product.product_id) === line.productId,
              );
              const sourceStocks = form.sourceType === "warehouse" ? warehouseStocks : vehicleStocks;
              const stockQuantity = form.sourceId && line.productId
                ? sourceStocks.find((stock) =>
                    String(stock.product_id) === line.productId &&
                    String(form.sourceType === "warehouse" ? stock.warehouse_id : stock.vehicle_id) === form.sourceId,
                  )?.quantity ?? 0
                : null;
              const availableStock = stockQuantity;
              const orderQuantity = line.productId
                ? form.lines.reduce(
                    (sum, currentLine) =>
                      currentLine.productId === line.productId
                        ? sum + (Number(currentLine.quantity) || 0)
                        : sum,
                    0,
                  )
                : 0;
              const remainingAfterSale = availableStock === null ? null : availableStock - orderQuantity;

              return (
              <div key={index} className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 md:grid-cols-[1.5fr_0.8fr_1fr_auto]">
                <label className="text-sm text-slate-700">
                  <SearchableSelect
                    label="Product"
                    options={productOptions}
                    value={line.productId}
                    onChange={(productId) => {
                      const nextProduct = products.find(
                        (product) => String(product.product_id) === productId,
                      );

                      setForm((current) => ({
                        ...current,
                        lines: current.lines.map((currentLine, lineIndex) =>
                          lineIndex === index
                            ? {
                                ...currentLine,
                                productId,
                                price: nextProduct ? String(nextProduct.retail_price) : "0",
                                lineTotal: String(
                                  (Number(currentLine.quantity) || 0) *
                                    (nextProduct ? nextProduct.retail_price : 0),
                                ),
                              }
                            : currentLine,
                        ),
                      }));
                    }}
                    placeholder="Search product name"
                  />
                  {selectedProduct && (
                    <span
                      className={`mt-1 block text-xs ${
                        remainingAfterSale !== null && remainingAfterSale < 0
                          ? "text-rose-700"
                          : "text-slate-500"
                      }`}
                      role={remainingAfterSale !== null && remainingAfterSale < 0 ? "alert" : undefined}
                    >
                      {stockLoading
                        ? "Loading stock..."
                        : stockError
                          ? stockError
                          : availableStock === null || remainingAfterSale === null
                            ? "Select a source to see stock."
                            : `Available: ${formatStockQuantity(availableStock, selectedProduct.size, selectedProduct.unit)} · After this order: ${formatStockQuantity(remainingAfterSale, selectedProduct.size, selectedProduct.unit)}`}
                      {!stockLoading && !stockError && remainingAfterSale !== null && remainingAfterSale < 0
                        ? ` (short by ${Math.abs(remainingAfterSale)})`
                        : ""}
                    </span>
                  )}
                </label>

                <label className="text-sm text-slate-700">
                  <span className="mb-2 block">ຈຳນວນ</span>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={line.quantity}
                    onChange={(event) => updateLine(index, "quantity", event.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-slate-900 outline-none transition focus:border-cyan-400"
                  />
                </label>

                <div>
                  <label className="block text-sm text-slate-700">
                    <span className="mb-2 block">{line.priceEntry === "unit" ? "ລາຄາຕໍ່ໜ່ວຍ" : "ລາຄາລວມ"}</span>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={line.priceEntry === "unit" ? line.price : line.lineTotal}
                      onChange={(event) =>
                        updateLine(index, line.priceEntry === "unit" ? "price" : "lineTotal", event.target.value)
                      }
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-slate-900 outline-none transition focus:border-cyan-400"
                    />
                  </label>
                  {line.priceEntry === "total" && (
                    <p className="mt-1 text-xs text-slate-500">
                      ລາຄາຕໍ່ໜ່ວຍ: {getSaleLineUnitPrice(line).toFixed(6).replace(/\.?0+$/, "")}
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={() => toggleLinePriceEntry(index)}
                    className="mt-1 text-xs font-medium text-cyan-700 underline"
                  >
                    {line.priceEntry === "unit" ? "ໃສ່ລາຄາລວມແທນ" : "ໃສ່ລາຄາຕໍ່ໜ່ວຍແທນ"}
                  </button>
                </div>

                <div className="flex items-end">
                  <button
                    type="button"
                    onClick={() => removeLine(index)}
                    disabled={form.lines.length === 1}
                    className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-medium text-slate-600 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    ລົບ
                  </button>
                </div>
              </div>
              );
            })}
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={addLine}
              className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm font-medium text-slate-700 transition hover:bg-slate-100"
            >
              ເພີ່ມລາຍການສິນຄ້າ
            </button>

            <div className="grid gap-3 sm:grid-cols-[minmax(12rem,1fr)_auto] sm:items-end">
              <label className="text-sm text-slate-700">
                <span className="mb-2 block">ສ່ວນຫຼຸດ</span>
                <input
                  type="number"
                  min="0"
                  max={totalValue}
                  step="0.01"
                  value={form.discountAmount}
                  onChange={(event) => setForm((current) => ({
                    ...current,
                    discountAmount: event.target.value,
                  }))}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-slate-900 outline-none transition focus:border-cyan-400"
                />
              </label>
              <div className="flex flex-col gap-3 sm:items-end">
                <label className="flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={form.includeTax}
                    onChange={(event) => setForm((current) => ({
                      ...current,
                      includeTax: event.target.checked,
                    }))}
                    className="size-4 accent-cyan-600"
                  />
                  Add 10% tax
                </label>
                <div className="text-right">
                  <p className="text-sm text-slate-500">Subtotal: {formatCurrency(totalValue)}</p>
                  <p className="text-sm text-slate-500">Discount: {formatCurrency(Number.isFinite(discountValue) ? discountValue : 0)}</p>
                  {form.includeTax && <p className="text-sm text-slate-500">Tax (10%): {formatCurrency(taxAmount)}</p>}
                  <p className="text-sm text-slate-500">Order total</p>
                  <p className="text-2xl font-bold text-cyan-700">{formatCurrency(orderTotal)}</p>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-cyan-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-cyan-500 disabled:cursor-not-allowed disabled:opacity-70"
            >
              {saving ? "Recording sale..." : "ສ້າງການຂາຍ"}
            </button>
          </div>

          {message && <p className="mt-4 text-sm text-cyan-700">{message}</p>}
        </form>

        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <label className="text-sm font-medium text-slate-700">
            <span className="mb-2 block">Source</span>
            <select
              value={sourceFilter}
              onChange={(event) => {
                setSourceFilter(event.target.value);
                setPage(1);
              }}
              className="min-w-52 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-slate-900 outline-none transition focus:border-cyan-400"
            >
              <option value="all">All sources</option>
              <optgroup label="Warehouses">
                {warehouses.map((warehouse) => (
                  <option key={warehouse.warehouse_id} value={`warehouse:${warehouse.warehouse_id}`}>
                    {warehouse.warehouse_name}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Vehicles">
                {vehicles.map((vehicle) => (
                  <option key={vehicle.vehicle_id} value={`vehicle:${vehicle.vehicle_id}`}>
                    {vehicle.vehicle_name}
                  </option>
                ))}
              </optgroup>
            </select>
          </label>
          <label className="text-sm font-medium text-slate-700">
            <span className="mb-2 block">Salesperson</span>
            <select
              value={salespersonFilter}
              onChange={(event) => {
                setSalespersonFilter(event.target.value);
                setPage(1);
              }}
              className="min-w-52 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-slate-900 outline-none transition focus:border-cyan-400"
            >
              <option value="all">All salespeople</option>
              {staff.map((person) => (
                <option key={person.staff_id} value={String(person.staff_id)}>
                  {person.staff_name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm font-medium text-slate-700">
            <span className="mb-2 block">From</span>
            <input
              type="date"
              value={orderDateFrom ?? ""}
              onChange={(event) => {
                setOrderDateFrom(event.target.value);
                setPage(1);
              }}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-slate-900 outline-none transition focus:border-cyan-400"
            />
          </label>
          <label className="text-sm font-medium text-slate-700">
            <span className="mb-2 block">To</span>
            <input
              type="date"
              value={orderDateTo ?? ""}
              onChange={(event) => {
                setOrderDateTo(event.target.value);
                setPage(1);
              }}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-slate-900 outline-none transition focus:border-cyan-400"
            />
          </label>
        </div>

        {loading ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-6 text-slate-600">
            Loading sales orders...
          </div>
        ) : (
          <>
            <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
            <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="bg-slate-100 text-slate-600">
                <tr>
                  <th className="px-4 py-3 font-medium">Order</th>
                  <th className="px-4 py-3 font-medium">Customer</th>
                  <th className="px-4 py-3 font-medium">Salesperson</th>
                  <th className="px-4 py-3 font-medium">Source</th>
                  <th className="px-4 py-3 font-medium">Items</th>
                  <th className="px-4 py-3 font-medium">Amount</th>
                  <th className="px-4 py-3 font-medium">Date</th>
                  <th className="px-4 py-3 font-medium">Payment</th>
                  <th className="px-4 py-3 font-medium">Invoice</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {sales.length > 0 ? (
                  sales.map((item) => {
                    const sourceName = item.sourceWarehouse?.warehouse_name ?? item.sourceVehicle?.vehicle_name ?? "Unknown";
                    const itemSummary = item.details
                      ?.map((detail) => `${detail.product ? getProductLabel(detail.product) : `Product ${detail.product_id}`} (${detail.quantity_sold})`)
                      .join(", ") ?? "No items";

                    return (
                      <tr key={item.order_id} className="hover:bg-slate-50">
                        <td className="px-4 py-3 font-medium text-slate-900">{formatSalesOrderNumber(item.order_number)}</td>
                        <td className="px-4 py-3 text-slate-600">{item.customer_name ?? "Walk-in Customer"}</td>
                        <td className="px-4 py-3 text-slate-600">{item.salesperson?.staff_name ?? "Unknown"}</td>
                        <td className="px-4 py-3 text-slate-600">{sourceName}</td>
                        <td className="px-4 py-3 text-slate-600">{itemSummary}</td>
                        <td className="px-4 py-3 text-cyan-700">{formatCurrency(Number(item.total_amount || 0))}</td>
                        <td className="px-4 py-3 text-slate-600">{formatDate(item.order_date)}</td>
                        <td className="px-4 py-3">
                          <span className={item.is_paid
                            ? "rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-700"
                            : "rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-700"}
                          >
                            {item.is_paid ? "Paid" : "Unpaid"}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={() => setInvoiceOrder(item)}
                            className="font-medium text-cyan-700 underline decoration-cyan-300 underline-offset-4 hover:text-cyan-900"
                          >
                            Invoice
                          </button>
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan={9} className="px-4 py-6 text-center text-slate-500">
                      No sales orders found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            </div>
            {totalPages > 1 && (
              <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3">
              <span className="text-sm text-slate-500">Page {page} of {totalPages}</span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setPage((current) => Math.max(1, current - 1))}
                  disabled={page <= 1}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:opacity-50"
                >
                  Previous
                </button>
                <button
                  type="button"
                  onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
                  disabled={page >= totalPages}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:opacity-50"
                >
                  Next
                </button>
              </div>
              </div>
            )}
          </>
        )}
      </div>

      {invoiceOrder && (
        <div className="invoice-overlay" role="presentation" onClick={() => setInvoiceOrder(null)}>
          <div
            className="invoice-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="invoice-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="invoice-toolbar">
              <button
                type="button"
                onClick={() => window.print()}
                className="rounded-lg bg-cyan-700 px-4 py-2 text-sm font-semibold text-white hover:bg-cyan-800"
              >
                Print invoice
              </button>
              <button
                type="button"
                onClick={() => setInvoiceOrder(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
              >
                Close
              </button>
            </div>
            <article className="invoice-paper">
              <header className="invoice-header">
                <div className="invoice-company">
                  <BrandMark />
                  <strong>DVK LAO SOLE COMPANY LIMITED</strong>
                  <p>Sales Automotive Division (Engine Oil &amp; Spare Parts)</p>
                  <p>Thadeua Rd, Nahai Village, Hatxayfong District, Vientiane Capital Lao P.D.R</p>
                  <p>Tel: (+856 20) 51987895, 91556619</p>
                  <p>Email: duangsavanhDVK@gmail.com</p>
                </div>
                <h1 id="invoice-title">Invoice</h1>
              </header>

              <div className="invoice-order-details">
                <div>
                  <h2>Bill to</h2>
                  <strong>{invoiceOrder.customer?.customer_name ?? invoiceOrder.customer_name ?? "Walk-in Customer"}</strong>
                  <p>Tel: {invoiceOrder.customer?.phone_number || "—"}</p>
                  {invoiceOrder.customer?.place_link && <p>Location: {invoiceOrder.customer.place_link}</p>}
                </div>
                <dl className="invoice-meta">
                  <div>
                    <dt>Invoice No.</dt>
                    <dd>{getInvoiceNumber(invoiceOrder)}</dd>
                  </div>
                  <div>
                    <dt>Refer No.</dt>
                    <dd>{formatSalesOrderNumber(invoiceOrder.order_number)}</dd>
                  </div>
                  <div>
                    <dt>Date</dt>
                    <dd>{formatDateTime(invoiceOrder.order_date)}</dd>
                  </div>
                  <div>
                    <dt>Credit term</dt>
                    <dd>30 days</dd>
                  </div>
                  <div>
                    <dt>Due date</dt>
                    <dd>{getDueDate(invoiceOrder.order_date)}</dd>
                  </div>
                  <div>
                    <dt>Sales</dt>
                    <dd>{invoiceOrder.salesperson?.staff_name ?? "Unknown"}</dd>
                  </div>
                  <div>
                    <dt>Payment status</dt>
                    <dd>{invoiceOrder.is_paid ? "Paid" : "Unpaid"}</dd>
                  </div>
                </dl>
              </div>

              <div className="invoice-items-wrap">
                <table className="invoice-items">
                  <thead>
                    <tr>
                      <th>No.</th>
                      <th>Product description</th>
                      <th>Type</th>
                      <th>Size</th>
                      <th>QTY</th>
                      <th>Unit</th>
                      <th>Unit price</th>
                      <th>Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {invoiceDetails.map((detail, index) => {
                      const unitsPerPack = getUnitsPerPack(detail.product?.size ?? "");
                      const packCount = unitsPerPack
                        ? Math.floor(detail.quantity_sold / unitsPerPack)
                        : 0;
                      const leftoverUnits = unitsPerPack
                        ? detail.quantity_sold % unitsPerPack
                        : 0;

                      return (
                        <tr key={`${invoiceOrder.order_id}-${detail.product_id}`}>
                          <td>{index + 1}</td>
                          <td>{detail.product?.product_name ?? `Product ${detail.product_id}`}</td>
                          <td>{detail.product?.type || "—"}</td>
                          <td>{detail.product?.size || "—"}</td>
                          <td>
                            {unitsPerPack ? (
                              <>
                                <span className="invoice-quantity-pack">
                                  {packCount} ແກັດ{leftoverUnits > 0 ? ` + ${leftoverUnits}` : ""}
                                </span>
                                <span className="invoice-quantity-total">
                                  {detail.quantity_sold} {detail.product?.unit || "units"} total
                                </span>
                              </>
                            ) : detail.quantity_sold}
                          </td>
                          <td>{detail.product?.unit || "—"}</td>
                          <td>{formatCurrency(Number(detail.sold_at_price))}</td>
                          <td>{formatCurrency(Number(detail.quantity_sold) * Number(detail.sold_at_price))}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr>
                      <th colSpan={4}>Subtotal</th>
                      <th>{invoiceQuantity}</th>
                      <th></th>
                      <th></th>
                      <th>{formatCurrency(invoiceSubtotal)}</th>
                    </tr>
                  </tfoot>
                </table>
              </div>

              <div className="invoice-summary">
                <dl>
                  <div>
                    <dt>Subtotal</dt>
                    <dd>{formatCurrency(invoiceSubtotal)}</dd>
                  </div>
                  <div>
                    <dt>Discount</dt>
                    <dd>-{formatCurrency(Number(invoiceOrder.discount_amount || 0))}</dd>
                  </div>
                  {Number(invoiceOrder.tax_rate || 0) > 0 && (
                    <div>
                      <dt>Tax (10%)</dt>
                      <dd>{formatCurrency(invoiceTaxAmount)}</dd>
                    </div>
                  )}
                  <div className="invoice-grand-total">
                    <dt>Grand total</dt>
                    <dd>{formatCurrency(Number(invoiceOrder.total_amount || 0))}</dd>
                  </div>
                </dl>
              </div>

              <section className="invoice-remarks" aria-label="Invoice remarks">
                <h2>ໝາຍເຫດ</h2>
                <ol>
                  <li>ຈັດສົ່ງເຄື່ອງໃຫ້ພາຍໃນ 7-10 ວັນ</li>
                  <li>
                    ລູກຄ້າສາມາດຊຳລະເປັນເງິນສົດ, ແຊັກ ແລະ ເງິນໂອນກໍໄດ
                    <ul>
                      <li>
                        ຊື່: ທະນາຄານພັດທະນາລາວ · ຊື່ບັນຊີ: DOUANGSAVANH KHAMPASERD MR ·
                        ເລກບັນຊີ: 0300900410039654 KIP · ເລກບັນຊີ: 0300902410000954 THB
                      </li>
                      <li>
                        ຊື່: ທະນາຄານການຄ້າຕ່າງປະເທດລາວ · ຊື່ບັນຊີ: MR. DOUNGSAVANH KHAMPASEUTH ·
                        ເລກບັນຊີ: 010120000351222001 KIP · ເລກບັນຊີ: 093120200351222001 THB
                      </li>
                    </ul>
                  </li>
                  <li>ຖ້າໄດ້ຮັບເອກະສານ ບໍ່ຈະແຈ້ງ, ບໍ່ຊັດເຈນກະລຸນາແຈ້ງທີ່ເບີໂທ: 020 55119779; 020 22234428</li>
                </ol>
              </section>

              <div className="invoice-signatures">
                <div>
                  <span>Customer signature</span>
                  <div className="invoice-signature-line" />
                </div>
                <div>
                  <span>Seller signature</span>
                  <div className="invoice-signature-line" />
                </div>
              </div>

              <p className="invoice-thanks">Thank you for your business.</p>
            </article>
          </div>
        </div>
      )}
    </main>
  );
}
