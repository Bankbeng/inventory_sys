"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { API_BASE_URL } from "@/lib/config";
import { formatCurrency } from "@/lib/currency";
import { getCurrentMonthDateRange } from "@/lib/date";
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

function getLaoApiError(message: unknown, fallback: string) {
  const translations: Record<string, string> = {
    "Product not found": "ບໍ່ພົບສິນຄ້ານີ້.",
    "Purchase entry not found": "ບໍ່ພົບລາຍການຊື້ນີ້.",
    "Failed to save purchase cost": "ບັນທຶກຕົ້ນທຶນການຊື້ບໍ່ສຳເລັດ.",
    "Failed to delete purchase cost": "ລຶບຕົ້ນທຶນການຊື້ບໍ່ສຳເລັດ.",
  };
  return typeof message === "string" ? translations[message] ?? fallback : fallback;
}

export default function ProductProfitPage() {
  const [defaultDateRange] = useState(getCurrentMonthDateRange);
  const [startDate, setStartDate] = useState(defaultDateRange.startDate);
  const [endDate, setEndDate] = useState(defaultDateRange.endDate);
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
    purchaseDate: defaultDateRange.startDate,
    quantity: "",
    unitCost: "",
  });

  useEffect(() => {
    let cancelled = false;

    async function loadReport() {
      if (!startDate || !endDate || startDate > endDate) {
        setLoading(false);
        return;
      }
      setLoading(true);
      setError("");

      try {
        const [productsResponse, salesResponse, purchasesResponse] = await Promise.all([
          fetch(`${API_BASE_URL}/api/products`),
          fetch(`${API_BASE_URL}/api/sales-orders`),
          fetch(`${API_BASE_URL}/api/product-profit-purchases?dateTo=${encodeURIComponent(endDate)}`),
        ]);
        const failedResponse = [productsResponse, salesResponse, purchasesResponse]
          .find((response) => !response.ok);
        if (failedResponse) {
          const data = await failedResponse.json();
          throw new Error(getLaoApiError(data.error, "ບໍ່ສາມາດໂຫຼດຂໍ້ມູນກຳໄລສິນຄ້າໄດ້."));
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
        console.error("Failed to load product profit data", loadError);
        if (!cancelled) {
          setError(getLaoApiError(loadError instanceof Error ? loadError.message : null, "ບໍ່ສາມາດໂຫຼດຂໍ້ມູນກຳໄລສິນຄ້າໄດ້."));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadReport();
    return () => {
      cancelled = true;
    };
  }, [startDate, endDate, refreshKey]);

  const validDateRange = Boolean(startDate && endDate && startDate <= endDate);
  const carriedCostByProduct = useMemo(() => {
    const totals = new Map<number, { quantity: number; value: number }>();
    for (const purchase of purchases) {
      const purchaseDate = getLocalDate(purchase.purchase_date);
      if (purchaseDate > endDate) continue;
      const existing = totals.get(purchase.product.product_id) ?? { quantity: 0, value: 0 };
      existing.quantity += purchase.quantity;
      existing.value += purchase.quantity * purchase.unit_cost;
      totals.set(purchase.product.product_id, existing);
    }
    const costs = new Map<number, number>();
    for (const [productId, total] of totals) {
      if (total.quantity > 0) {
        costs.set(productId, total.value / total.quantity);
      }
    }
    return costs;
  }, [endDate, purchases]);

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
      const purchaseDate = getLocalDate(purchase.purchase_date);
      if (purchaseDate < startDate || purchaseDate > endDate) continue;
      const total = ensureProduct(purchase.product.product_id, purchase.product);
      if (!total) continue;
      total.quantityPurchased += purchase.quantity;
      total.purchaseValue += purchase.quantity * purchase.unit_cost;
    }

    for (const order of salesOrders) {
      const orderDate = getLocalDate(order.order_date);
      if (orderDate < startDate || orderDate > endDate) continue;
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
  }, [startDate, endDate, products, purchases, salesOrders]);

  const productOptions = useMemo(
    () => products.map((product) => ({
      value: String(product.product_id),
      label: getProductLabel(product),
      searchText: product.category,
    })),
    [products],
  );
  const purchasePeriodPurchases = purchases.filter((purchase) => {
    const purchaseDate = getLocalDate(purchase.purchase_date);
    return validDateRange && purchaseDate >= startDate && purchaseDate <= endDate;
  });

  const netSales = productProfits.reduce((sum, item) => sum + item.salesRevenue, 0);
  const estimatedCostOfGoodsSold = productProfits.reduce((sum, item) => {
    const carriedCost = carriedCostByProduct.get(item.product.product_id);
    if (carriedCost === undefined) return sum;
    return sum + item.quantitySold * carriedCost;
  }, 0);
  const missingCosts = productProfits.some(
    (item) => item.quantitySold > 0 && !carriedCostByProduct.has(item.product.product_id),
  );
  const estimatedProfit = missingCosts ? null : netSales - estimatedCostOfGoodsSold;
  const profitMargin = estimatedProfit !== null && netSales > 0
    ? (estimatedProfit / netSales) * 100
    : null;
  const itemsNeedingCost = productProfits.filter(
    (item) => item.quantitySold > 0 && !carriedCostByProduct.has(item.product.product_id),
  );
  const soldProductCount = productProfits.filter((item) => item.quantitySold > 0).length;
  const costCoverage = soldProductCount > 0
    ? ((soldProductCount - itemsNeedingCost.length) / soldProductCount) * 100
    : 100;
  const totalPurchaseCost = purchasePeriodPurchases.reduce(
    (sum, purchase) => sum + purchase.quantity * purchase.unit_cost,
    0,
  );
  const profitableProducts = productProfits
    .map((item) => {
      const averageCost = carriedCostByProduct.get(item.product.product_id) ?? null;
      const cost = averageCost === null ? null : item.quantitySold * averageCost;
      return {
        ...item,
        profit: cost === null && item.quantitySold > 0
          ? null
          : item.salesRevenue - (cost ?? 0),
      };
    })
    .filter((item) => item.quantitySold > 0 && item.profit !== null)
    .sort((first, second) => (second.profit ?? 0) - (first.profit ?? 0));
  const topProduct = profitableProducts[0];

  async function handleAddPurchase(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!purchaseForm.productId) {
      setError("ກະລຸນາເລືອກສິນຄ້າກ່ອນເພີ່ມຕົ້ນທຶນການຊື້.");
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
      if (!response.ok) {
        throw new Error(getLaoApiError(data.error, "ບັນທຶກຕົ້ນທຶນການຊື້ບໍ່ສຳເລັດ."));
      }

      setPurchaseForm((previous) => ({
        ...previous,
        quantity: "",
        unitCost: "",
      }));
      setMessage("ເພີ່ມຕົ້ນທຶນການຊື້ແລ້ວ.");
      setRefreshKey((key) => key + 1);
    } catch (saveError) {
      console.error("Failed to save purchase cost", saveError);
      setError(getLaoApiError(saveError instanceof Error ? saveError.message : null, "ບັນທຶກຕົ້ນທຶນການຊື້ບໍ່ສຳເລັດ."));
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
      if (!response.ok) {
        throw new Error(getLaoApiError(data.error, "ລຶບຕົ້ນທຶນການຊື້ບໍ່ສຳເລັດ."));
      }

      setMessage("ລຶບຕົ້ນທຶນການຊື້ແລ້ວ.");
      setRefreshKey((key) => key + 1);
    } catch (deleteError) {
      console.error("Failed to delete purchase cost", deleteError);
      setError(getLaoApiError(deleteError instanceof Error ? deleteError.message : null, "ລຶບຕົ້ນທຶນການຊື້ບໍ່ສຳເລັດ."));
    }
  }

  return (
    <main className="min-h-screen bg-[#f3f6f5] px-4 py-6 text-slate-900 sm:px-6 sm:py-10 lg:px-8">
      <div className="mx-auto max-w-7xl">
        <header className="mb-7 rounded-3xl bg-[#103f3a] px-6 py-7 text-white shadow-lg shadow-teal-950/10 sm:px-9 sm:py-9">
          <p className="text-xs font-semibold tracking-[0.2em] text-teal-200 uppercase">ລາຍງານຕາມຊ່ວງວັນທີ</p>
          <div className="mt-3 flex flex-wrap items-end justify-between gap-5">
            <div>
              <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">ກຳໄລສິນຄ້າ</h1>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-teal-50/75">
                ຄິດໄລ່ຕົ້ນທຶນດ້ວຍລາຄາສະເລ່ຍຖ່ວງນ້ຳໜັກ. ບັນທຶກລາຍການຊື້ເມື່ອມີການຊື້; ລະບົບຈະນຳຕົ້ນທຶນເກົ່າມາໃຊ້ຕໍ່ໂດຍອັດຕະໂນມັດ.
              </p>
            </div>
            <div className="rounded-2xl border border-white/15 bg-white/10 px-4 py-3 backdrop-blur-sm">
              <p className="text-[11px] font-medium tracking-wide text-teal-100/70 uppercase">ຊ່ວງວັນທີລາຍງານ</p>
              <div className="mt-2 flex flex-wrap items-end gap-2">
                <label className="text-xs text-teal-100/80">
                  ແຕ່ວັນທີ
                <input
                  type="date"
                  value={startDate}
                  onChange={(event) => {
                    setStartDate(event.target.value);
                    setPurchaseForm((previous) => ({ ...previous, purchaseDate: event.target.value || previous.purchaseDate }));
                    setMessage("");
                  }}
                  className="mt-1 block h-9 rounded-lg border border-white/30 bg-white px-3 text-sm text-slate-900"
                />
                </label>
                <label className="text-xs text-teal-100/80">
                  ເຖິງວັນທີ
                  <input
                    type="date"
                    value={endDate}
                    onChange={(event) => {
                      setEndDate(event.target.value);
                      setMessage("");
                    }}
                    className="mt-1 block h-9 rounded-lg border border-white/30 bg-white px-3 text-sm text-slate-900"
                  />
                </label>
              </div>
            </div>
          </div>
        </header>

        {!validDateRange && (
          <p role="alert" className="mb-5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            {!startDate || !endDate
              ? "ກະລຸນາເລືອກວັນທີເລີ່ມຕົ້ນ ແລະ ວັນທີສິ້ນສຸດ."
              : "ວັນທີເລີ່ມຕົ້ນຕ້ອງບໍ່ຢູ່ຫຼັງວັນທີສິ້ນສຸດ."}
          </p>
        )}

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

        <section aria-label="ສະຫຼຸບກຳໄລຕາມຊ່ວງວັນທີ" className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[
            { label: "ຍອດຂາຍສຸດທິ", value: formatCurrency(netSales), note: `ຂາຍໄດ້ ${soldProductCount} ລາຍການສິນຄ້າ` },
            {
              label: "ຕົ້ນທຶນສິນຄ້າທີ່ຂາຍ",
              value: missingCosts ? "ຂໍ້ມູນບໍ່ຄົບ" : formatCurrency(estimatedCostOfGoodsSold),
              note: `ລາຍການຊື້ໃນຊ່ວງນີ້ ${formatCurrency(totalPurchaseCost)}`,
            },
            {
              label: "ກຳໄລໂດຍປະມານ",
              value: estimatedProfit === null ? "ຂໍ້ມູນບໍ່ຄົບ" : formatCurrency(estimatedProfit),
              note: profitMargin === null ? "ລໍຖ້າຂໍ້ມູນຕົ້ນທຶນໃຫ້ຄົບ" : `ອັດຕາກຳໄລ ${profitMargin.toFixed(1)}%`,
            },
            {
              label: "ການຄອບຄຸມຕົ້ນທຶນ",
              value: `${costCoverage.toFixed(0)}%`,
              note: `ມີຕົ້ນທຶນ ${soldProductCount - itemsNeedingCost.length} ໃນ ${soldProductCount} ລາຍການທີ່ຂາຍ`,
            },
          ].map((item) => (
            <article key={item.label} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">{item.label}</p>
              <p className="mt-3 text-2xl font-semibold tracking-tight text-slate-900">{item.value}</p>
              <p className="mt-1 text-xs text-slate-500">{item.note}</p>
            </article>
          ))}
        </section>

        {itemsNeedingCost.length > 0 ? (
          <section className="mb-6 rounded-2xl border border-amber-200 bg-amber-50/70 p-5 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold tracking-wide text-amber-800 uppercase">ຕ້ອງການຂໍ້ມູນຕົ້ນທຶນ</p>
                <h2 className="mt-1 font-semibold text-amber-950">
                  ສິນຄ້າທີ່ຂາຍແລ້ວ {itemsNeedingCost.length} ລາຍການ ຍັງບໍ່ມີຕົ້ນທຶນການຊື້
                </h2>
              </div>
              <p className="text-xs text-amber-800">ເລືອກສິນຄ້າເພື່ອເພີ່ມລາຍການຊື້ດ້ານລຸ່ມ.</p>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              {itemsNeedingCost.map((item) => (
                <button
                  key={item.product.product_id}
                  type="button"
                  onClick={() => {
                    setPurchaseForm((previous) => ({
                      ...previous,
                      productId: String(item.product.product_id),
                    }));
                    document.getElementById("add-purchase-cost")?.scrollIntoView({ behavior: "smooth", block: "center" });
                  }}
                  className="rounded-full border border-amber-300 bg-white px-3 py-1.5 text-sm font-medium text-amber-950 transition hover:border-amber-500 hover:bg-amber-100"
                >
                  {getProductLabel(item.product)}
                  <span className="ml-2 text-amber-700">+ ຕົ້ນທຶນ</span>
                </button>
              ))}
            </div>
          </section>
        ) : soldProductCount > 0 ? (
          <section className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 px-5 py-4 shadow-sm">
            <div>
              <p className="text-xs font-semibold tracking-wide text-emerald-700 uppercase">ຄົບຖ້ວນ</p>
              <p className="mt-1 text-sm font-semibold text-emerald-950">ມີຂໍ້ມູນຕົ້ນທຶນສຳລັບສິນຄ້າທີ່ຂາຍທຸກລາຍການແລ້ວ.</p>
            </div>
            {topProduct && (
              <p className="text-sm text-emerald-900">
                ກຳໄລສູງສຸດ: <span className="font-semibold">{getProductLabel(topProduct.product)}</span>
                <span className="ml-2 font-semibold">{formatCurrency(topProduct.profit ?? 0)}</span>
              </p>
            )}
          </section>
        ) : null}

        <section id="add-purchase-cost" className="mb-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <h2 className="text-lg font-semibold">ເພີ່ມຕົ້ນທຶນການຊື້</h2>
          <p className="mt-1 text-sm text-slate-500">
            ລາຍການນີ້ໃຊ້ສຳລັບຄິດໄລ່ກຳໄລເທົ່ານັ້ນ ແລະ ບໍ່ປ່ຽນຈຳນວນສິນຄ້າໃນສາງ.
          </p>
          <form onSubmit={handleAddPurchase} className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
            <div className="sm:col-span-2 lg:col-span-2">
              <SearchableSelect
                label="ສິນຄ້າ"
                options={productOptions}
                value={purchaseForm.productId}
                onChange={(productId) => setPurchaseForm((previous) => ({ ...previous, productId }))}
                placeholder="ຄົ້ນຫາຊື່ສິນຄ້າ"
                noResultsLabel="ບໍ່ພົບສິນຄ້າທີ່ກົງກັນ."
              />
            </div>
            <label className="text-sm font-medium text-slate-700">
              ວັນທີຊື້
              <input
                required
                type="date"
                value={purchaseForm.purchaseDate}
                onChange={(event) => setPurchaseForm((previous) => ({ ...previous, purchaseDate: event.target.value }))}
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2.5"
              />
            </label>
            <label className="text-sm font-medium text-slate-700">
              ຈຳນວນ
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
              ຕົ້ນທຶນຕໍ່ຫົວໜ່ວຍ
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
              {saving ? "ກຳລັງບັນທຶກ..." : "ເພີ່ມລາຍການຊື້"}
            </button>
          </form>
        </section>

        {loading ? (
          <div role="status" className="rounded-2xl border border-slate-200 bg-white px-6 py-10 text-sm text-slate-600 shadow-sm">
            ກຳລັງໂຫຼດລາຍງານ...
          </div>
        ) : (
          <>
            <section aria-label="ລາຍລະອຽດກຳໄລຕາມສິນຄ້າ" className="mb-6 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b border-slate-200 px-5 py-4">
                <h2 className="font-semibold">ກຳໄລແຍກຕາມສິນຄ້າ</h2>
                <p className="mt-1 text-sm text-slate-500">
                  ຕົ້ນທຶນສະເລ່ຍຖ່ວງນ້ຳໜັກຕາມຈຳນວນຊື້ ຈົນເຖິງວັນສິ້ນສຸດ.
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[980px] text-left text-sm">
                  <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-4 py-3 font-semibold">ສິນຄ້າ</th>
                      <th className="px-4 py-3 text-right font-semibold">ຈຳນວນຊື້</th>
                      <th className="px-4 py-3 text-right font-semibold">ຕົ້ນທຶນສະເລ່ຍ</th>
                      <th className="px-4 py-3 text-right font-semibold">ຈຳນວນຂາຍ</th>
                      <th className="px-4 py-3 text-right font-semibold">ຍອດຂາຍສຸດທິ</th>
                      <th className="px-4 py-3 text-right font-semibold">ຕົ້ນທຶນໂດຍປະມານ</th>
                      <th className="px-4 py-3 text-right font-semibold">ກຳໄລໂດຍປະມານ</th>
                      <th className="px-4 py-3 text-right font-semibold">ອັດຕາກຳໄລ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {productProfits.map((item) => {
                      const averageCost = carriedCostByProduct.get(item.product.product_id) ?? null;
                      const costOfGoodsSold = averageCost === null
                        ? null
                        : item.quantitySold * averageCost;
                      const profit = costOfGoodsSold === null && item.quantitySold > 0
                        ? null
                        : item.salesRevenue - (costOfGoodsSold ?? 0);
                      const margin = profit !== null && item.salesRevenue > 0
                        ? (profit / item.salesRevenue) * 100
                        : null;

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
                            {profit === null ? "ເພີ່ມຕົ້ນທຶນ" : formatCurrency(profit)}
                          </td>
                          <td className={[
                            "px-4 py-3 text-right font-medium",
                            margin === null ? "text-slate-400" : margin >= 0 ? "text-emerald-700" : "text-rose-700",
                          ].join(" ")}>
                            {margin === null ? "—" : `${margin.toFixed(1)}%`}
                          </td>
                        </tr>
                      );
                    })}
                    {productProfits.length === 0 && (
                      <tr>
                        <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                          ບໍ່ພົບລາຍການຊື້ ຫຼື ຂາຍໃນຊ່ວງວັນທີນີ້.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            <section aria-label="ລາຍການຕົ້ນທຶນການຊື້" className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b border-slate-200 px-5 py-4">
                <h2 className="font-semibold">ລາຍການຊື້ໃນຊ່ວງວັນທີທີ່ເລືອກ</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-left text-sm">
                  <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-4 py-3 font-semibold">ວັນທີ</th>
                      <th className="px-4 py-3 font-semibold">ສິນຄ້າ</th>
                      <th className="px-4 py-3 text-right font-semibold">ຈຳນວນ</th>
                      <th className="px-4 py-3 text-right font-semibold">ຕົ້ນທຶນຕໍ່ຫົວໜ່ວຍ</th>
                      <th className="px-4 py-3 text-right font-semibold">ຕົ້ນທຶນລວມ</th>
                      <th className="px-4 py-3 text-right font-semibold">ຈັດການ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {purchasePeriodPurchases.map((purchase) => (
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
                            ລຶບ
                          </button>
                        </td>
                      </tr>
                    ))}
                    {purchasePeriodPurchases.length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                          ບໍ່ມີລາຍການຊື້ໃນຊ່ວງວັນທີນີ້. ລະບົບຈະນຳຕົ້ນທຶນກ່ອນວັນເລີ່ມຕົ້ນມາໃຊ້ຕໍ່.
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
