"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { API_BASE_URL } from "@/lib/config";
import { formatCurrency } from "@/lib/currency";
import SearchableSelect from "../components/SearchableSelect";

type Product = {
  product_id: number;
  product_name: string;
  category: string;
  type: string;
  size: string;
  unit: string;
};

type SalesOrder = {
  order_date: string;
  discount_amount: number;
  details?: {
    product_id: number;
    quantity_sold: number;
    sold_at_price: number;
    product?: Product;
  }[];
};

type PurchaseEntry = {
  id: number;
  purchase_date: string;
  quantity: number;
  unit_cost: number;
  product: Product;
};

type ProductProfit = {
  product: Product;
  quantityPurchased: number;
  purchaseValue: number;
  quantitySold: number;
  salesRevenue: number;
};

function getLocalMonth() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function getLocalDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getProductLabel(product: Product) {
  return [product.product_name, product.type, product.size].filter(Boolean).join(" ");
}

export default function ProductProfitPage() {
  const [month, setMonth] = useState(getLocalMonth);
  const [products, setProducts] = useState<Product[]>([]);
  const [salesOrders, setSalesOrders] = useState<SalesOrder[]>([]);
  const [purchases, setPurchases] = useState<PurchaseEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const [purchaseForm, setPurchaseForm] = useState({
    productId: "",
    purchaseDate: `${getLocalMonth()}-01`,
    quantity: "",
    unitCost: "",
  });

  useEffect(() => {
    let cancelled = false;

    async function loadReport() {
      setLoading(true);
      setError("");

      try {
        const [productsResponse, salesResponse, purchasesResponse] = await Promise.all([
          fetch(`${API_BASE_URL}/api/products`),
          fetch(`${API_BASE_URL}/api/sales-orders`),
          fetch(`${API_BASE_URL}/api/product-profit-purchases?month=${encodeURIComponent(month)}`),
        ]);
        const failedResponse = [productsResponse, salesResponse, purchasesResponse]
          .find((response) => !response.ok);
        if (failedResponse) {
          const data = await failedResponse.json();
          throw new Error(data.error || "Failed to load monthly product profit data.");
        }

        const [productsData, salesData, purchasesData] = await Promise.all([
          productsResponse.json(),
          salesResponse.json(),
          purchasesResponse.json(),
        ]);
        if (!cancelled) {
          setProducts(Array.isArray(productsData) ? productsData : []);
          setSalesOrders(Array.isArray(salesData) ? salesData : []);
          setPurchases(Array.isArray(purchasesData) ? purchasesData : []);
        }
      } catch (loadError) {
        console.error("Failed to load monthly product profit data", loadError);
        if (!cancelled) {
          setError(loadError instanceof Error ? loadError.message : "Failed to load monthly product profit data.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadReport();
    return () => {
      cancelled = true;
    };
  }, [month, refreshKey]);

  const productProfits = useMemo(() => {
    const totals = new Map<number, ProductProfit>();
    const ensureProduct = (productId: number, product?: Product) => {
      let total = totals.get(productId);
      if (!total) {
        const fallbackProduct = products.find((candidate) => candidate.product_id === productId);
        if (!product && !fallbackProduct) return null;
        total = {
          product: product ?? fallbackProduct!,
          quantityPurchased: 0,
          purchaseValue: 0,
          quantitySold: 0,
          salesRevenue: 0,
        };
        totals.set(productId, total);
      }
      return total;
    };

    for (const purchase of purchases) {
      const total = ensureProduct(purchase.product.product_id, purchase.product);
      if (!total) continue;
      total.quantityPurchased += purchase.quantity;
      total.purchaseValue += purchase.quantity * purchase.unit_cost;
    }

    for (const order of salesOrders) {
      if (!getLocalDate(order.order_date).startsWith(`${month}-`)) continue;
      const details = order.details ?? [];
      const subtotal = details.reduce(
        (sum, detail) => sum + detail.quantity_sold * detail.sold_at_price,
        0,
      );
      const discount = Math.max(0, Number(order.discount_amount) || 0);

      for (const detail of details) {
        const total = ensureProduct(detail.product_id, detail.product);
        if (!total) continue;
        const lineTotal = detail.quantity_sold * detail.sold_at_price;
        const allocatedDiscount = subtotal > 0
          ? Math.min(lineTotal, discount * lineTotal / subtotal)
          : 0;
        total.quantitySold += detail.quantity_sold;
        total.salesRevenue += lineTotal - allocatedDiscount;
      }
    }

    return [...totals.values()].sort(
      (first, second) => getProductLabel(first.product).localeCompare(getProductLabel(second.product)),
    );
  }, [month, products, purchases, salesOrders]);

  const productOptions = useMemo(
    () => products.map((product) => ({
      value: String(product.product_id),
      label: getProductLabel(product),
      searchText: product.category,
    })),
    [products],
  );

  const netSales = productProfits.reduce((sum, item) => sum + item.salesRevenue, 0);
  const estimatedCostOfGoodsSold = productProfits.reduce((sum, item) => {
    if (item.quantityPurchased === 0) return sum;
    const averageCost = item.purchaseValue / item.quantityPurchased;
    return sum + item.quantitySold * averageCost;
  }, 0);
  const missingCosts = productProfits.some(
    (item) => item.quantitySold > 0 && item.quantityPurchased === 0,
  );
  const estimatedProfit = missingCosts ? null : netSales - estimatedCostOfGoodsSold;

  async function handleAddPurchase(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!purchaseForm.productId) {
      setError("Select a product before adding the purchase cost.");
      return;
    }

    setSaving(true);
    setError("");
    setMessage("");

    try {
      const response = await fetch(`${API_BASE_URL}/api/product-profit-purchases`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          product_id: Number(purchaseForm.productId),
          purchase_date: purchaseForm.purchaseDate,
          quantity: Number(purchaseForm.quantity),
          unit_cost: Number(purchaseForm.unitCost),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Failed to save purchase cost.");

      setPurchaseForm((previous) => ({
        ...previous,
        quantity: "",
        unitCost: "",
      }));
      setMessage("Purchase cost added.");
      setRefreshKey((key) => key + 1);
    } catch (saveError) {
      console.error("Failed to save purchase cost", saveError);
      setError(saveError instanceof Error ? saveError.message : "Failed to save purchase cost.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDeletePurchase(id: number) {
    setError("");
    setMessage("");

    try {
      const response = await fetch(`${API_BASE_URL}/api/product-profit-purchases`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Failed to delete purchase cost.");

      setMessage("Purchase cost deleted.");
      setRefreshKey((key) => key + 1);
    } catch (deleteError) {
      console.error("Failed to delete purchase cost", deleteError);
      setError(deleteError instanceof Error ? deleteError.message : "Failed to delete purchase cost.");
    }
  }

  return (
    <main className="min-h-screen bg-[#f3f6f5] px-4 py-6 text-slate-900 sm:px-6 sm:py-10 lg:px-8">
      <div className="mx-auto max-w-7xl">
        <header className="mb-7 rounded-3xl bg-[#103f3a] px-6 py-7 text-white shadow-lg shadow-teal-950/10 sm:px-9 sm:py-9">
          <p className="text-xs font-semibold tracking-[0.2em] text-teal-200 uppercase">Monthly report</p>
          <div className="mt-3 flex flex-wrap items-end justify-between gap-5">
            <div>
              <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Product profit</h1>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-teal-50/75">
                Enter purchase costs for the month. Sales quantities and prices are read from sales orders;
                warehouse stock is not changed.
              </p>
            </div>
            <label className="text-sm font-medium text-teal-50">
              Report month
              <input
                type="month"
                value={month}
                onChange={(event) => {
                  setMonth(event.target.value);
                  setPurchaseForm((previous) => ({
                    ...previous,
                    purchaseDate: `${event.target.value}-01`,
                  }));
                  setMessage("");
                }}
                className="mt-1 block rounded-lg border border-white/30 bg-white px-3 py-2 text-slate-900"
              />
            </label>
          </div>
        </header>

        {error && (
          <p role="alert" className="mb-5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
            {error}
          </p>
        )}
        {message && (
          <p role="status" className="mb-5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            {message}
          </p>
        )}

        <section aria-label="Monthly profit summary" className="mb-6 grid gap-4 sm:grid-cols-3">
          {[
            { label: "Net sales (before tax)", value: formatCurrency(netSales) },
            {
              label: "Estimated cost of goods sold",
              value: missingCosts ? "Incomplete" : formatCurrency(estimatedCostOfGoodsSold),
            },
            {
              label: "Estimated product profit",
              value: estimatedProfit === null ? "Incomplete" : formatCurrency(estimatedProfit),
            },
          ].map((item) => (
            <article key={item.label} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <p className="text-sm font-medium text-slate-500">{item.label}</p>
              <p className="mt-2 text-2xl font-semibold tracking-tight text-slate-900">{item.value}</p>
            </article>
          ))}
        </section>

        {missingCosts && (
          <p className="mb-6 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            Add at least one purchase entry for each product sold this month to complete the profit calculation.
          </p>
        )}

        <section className="mb-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <h2 className="text-lg font-semibold">Add purchase cost</h2>
          <p className="mt-1 text-sm text-slate-500">
            These entries are only for profit calculations and do not update warehouse quantities.
          </p>
          <form onSubmit={handleAddPurchase} className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
            <div className="sm:col-span-2 lg:col-span-2">
              <SearchableSelect
                label="Product"
                options={productOptions}
                value={purchaseForm.productId}
                onChange={(productId) => setPurchaseForm((previous) => ({ ...previous, productId }))}
                placeholder="Search product name"
              />
            </div>
            <label className="text-sm font-medium text-slate-700">
              Purchase date
              <input
                required
                type="date"
                value={purchaseForm.purchaseDate}
                onChange={(event) => setPurchaseForm((previous) => ({ ...previous, purchaseDate: event.target.value }))}
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2.5"
              />
            </label>
            <label className="text-sm font-medium text-slate-700">
              Quantity
              <input
                required
                type="number"
                min="1"
                step="1"
                value={purchaseForm.quantity}
                onChange={(event) => setPurchaseForm((previous) => ({ ...previous, quantity: event.target.value }))}
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2.5"
              />
            </label>
            <label className="text-sm font-medium text-slate-700">
              Cost per unit
              <input
                required
                type="number"
                min="0"
                step="any"
                value={purchaseForm.unitCost}
                onChange={(event) => setPurchaseForm((previous) => ({ ...previous, unitCost: event.target.value }))}
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2.5"
              />
            </label>
            <button
              type="submit"
              disabled={saving || loading || products.length === 0}
              className="self-end rounded-lg bg-cyan-700 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-cyan-800 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {saving ? "Saving..." : "Add purchase"}
            </button>
          </form>
        </section>

        {loading ? (
          <div role="status" className="rounded-2xl border border-slate-200 bg-white px-6 py-10 text-sm text-slate-600 shadow-sm">
            Loading monthly report...
          </div>
        ) : (
          <>
            <section aria-label="Product profit details" className="mb-6 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b border-slate-200 px-5 py-4">
                <h2 className="font-semibold">Profit by product</h2>
                <p className="mt-1 text-sm text-slate-500">
                  Average cost is weighted by purchase quantity for the selected month.
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[900px] text-left text-sm">
                  <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Product</th>
                      <th className="px-4 py-3 text-right font-semibold">Qty purchased</th>
                      <th className="px-4 py-3 text-right font-semibold">Average cost</th>
                      <th className="px-4 py-3 text-right font-semibold">Qty sold</th>
                      <th className="px-4 py-3 text-right font-semibold">Net sales</th>
                      <th className="px-4 py-3 text-right font-semibold">Est. cost</th>
                      <th className="px-4 py-3 text-right font-semibold">Est. profit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {productProfits.map((item) => {
                      const averageCost = item.quantityPurchased > 0
                        ? item.purchaseValue / item.quantityPurchased
                        : null;
                      const costOfGoodsSold = averageCost === null
                        ? null
                        : item.quantitySold * averageCost;
                      const profit = costOfGoodsSold === null && item.quantitySold > 0
                        ? null
                        : item.salesRevenue - (costOfGoodsSold ?? 0);

                      return (
                        <tr key={item.product.product_id}>
                          <td className="px-4 py-3 font-medium text-slate-900">{getProductLabel(item.product)}</td>
                          <td className="px-4 py-3 text-right">{item.quantityPurchased}</td>
                          <td className="px-4 py-3 text-right">{averageCost === null ? "—" : formatCurrency(averageCost)}</td>
                          <td className="px-4 py-3 text-right">{item.quantitySold}</td>
                          <td className="px-4 py-3 text-right">{formatCurrency(item.salesRevenue)}</td>
                          <td className="px-4 py-3 text-right">{costOfGoodsSold === null ? "—" : formatCurrency(costOfGoodsSold)}</td>
                          <td className={[
                            "px-4 py-3 text-right font-semibold",
                            profit === null ? "text-amber-700" : profit >= 0 ? "text-emerald-700" : "text-rose-700",
                          ].join(" ")}>
                            {profit === null ? "Add cost" : formatCurrency(profit)}
                          </td>
                        </tr>
                      );
                    })}
                    {productProfits.length === 0 && (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                          No purchases or sales found for this month.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            <section aria-label="Purchase cost entries" className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b border-slate-200 px-5 py-4">
                <h2 className="font-semibold">Purchase entries for {month}</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-left text-sm">
                  <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Date</th>
                      <th className="px-4 py-3 font-semibold">Product</th>
                      <th className="px-4 py-3 text-right font-semibold">Quantity</th>
                      <th className="px-4 py-3 text-right font-semibold">Unit cost</th>
                      <th className="px-4 py-3 text-right font-semibold">Total cost</th>
                      <th className="px-4 py-3 text-right font-semibold">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {purchases.map((purchase) => (
                      <tr key={purchase.id}>
                        <td className="px-4 py-3">{purchase.purchase_date.slice(0, 10)}</td>
                        <td className="px-4 py-3 font-medium">{getProductLabel(purchase.product)}</td>
                        <td className="px-4 py-3 text-right">{purchase.quantity}</td>
                        <td className="px-4 py-3 text-right">{formatCurrency(purchase.unit_cost)}</td>
                        <td className="px-4 py-3 text-right">{formatCurrency(purchase.quantity * purchase.unit_cost)}</td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => void handleDeletePurchase(purchase.id)}
                            className="font-medium text-rose-700 hover:text-rose-900"
                          >
                            Delete
                          </button>
                        </td>
                      </tr>
                    ))}
                    {purchases.length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                          No purchase cost entries for this month yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </div>
    </main>
  );
}
