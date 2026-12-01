import { prisma } from "@/lib/prisma";

export const APP_PAGES = [
  { path: "/dashboard", label: "Dashboard" },
  { path: "/stock", label: "Stock" },
  { path: "/stock-remaining", label: "Remaining stock" },
  { path: "/stock-movements", label: "Stock movements" },
  { path: "/products", label: "Products" },
  { path: "/customers", label: "Customers" },
  { path: "/warehouses", label: "Warehouses" },
  { path: "/vehicles", label: "Vehicles" },
  { path: "/sales", label: "Sales" },
  { path: "/sales-management", label: "Sales order management" },
  { path: "/accounts-receivable", label: "Receivables" },
  { path: "/sales-kpi", label: "Sales KPI" },
  { path: "/product-profit", label: "Product profit" },
  { path: "/transactions", label: "Transactions" },
  { path: "/staff", label: "Staff management" },
] as const;

const ADMIN_ONLY_PAGES = new Set(["/staff"]);
const DEFAULT_DENIED_PAGES = new Set(["/staff", "/sales-management"]);

export function normalizeRole(role: string) {
  return role.trim().toLocaleLowerCase();
}

export function isAdminRole(role: string) {
  return normalizeRole(role) === "admin";
}

export async function getAllowedPages(role: string) {
  if (isAdminRole(role)) {
    return APP_PAGES.map(({ path }) => path);
  }

  const roleName = normalizeRole(role);
  const permissions = await prisma.rolePagePermission.findMany({
    where: { role_name: roleName },
  });

  if (permissions.length === 0) {
    return APP_PAGES.filter(({ path }) => !DEFAULT_DENIED_PAGES.has(path)).map(({ path }) => path);
  }

  return permissions
    .filter(({ can_access, page_path }) => can_access && !ADMIN_ONLY_PAGES.has(page_path))
    .map(({ page_path }) => page_path);
}

export async function canAccessPage(role: string, pagePath: string) {
  if (!APP_PAGES.some(({ path }) => path === pagePath)) {
    return false;
  }
  if (ADMIN_ONLY_PAGES.has(pagePath)) {
    return isAdminRole(role);
  }
  const allowedPages = await getAllowedPages(role);
  return allowedPages.includes(pagePath);
}

export async function getCurrentStaff(staffId: number) {
  return prisma.staff.findUnique({
    where: { staff_id: staffId },
    select: { staff_id: true, staff_name: true, username: true, role: true },
  });
}

export function pagesForApi(path: string, method: string): string[] | null {
  if (path.startsWith("/api/staff/") || path === "/api/staff") {
    return method === "GET" ? ["/staff", "/sales", "/stock"] : [];
  }
  if (path.startsWith("/api/role-permissions")) {
    return [];
  }
  if (path.startsWith("/api/customers")) {
    return method === "GET" ? ["/customers", "/sales"] : ["/customers"];
  }
  if (path.startsWith("/api/sales-orders/") && path.includes("/payments")) {
    return ["/accounts-receivable"];
  }
  if (path.startsWith("/api/deleted-sales-orders")) {
    return ["/sales-management"];
  }
  if (path.startsWith("/api/acknowledgements")) {
    return ["/transactions"];
  }
  if (path.startsWith("/api/sales-orders")) {
    if (method === "POST") {
      return ["/sales"];
    }
    if (method === "PATCH" || method === "DELETE") {
      return ["/sales-management"];
    }
    return ["/sales", "/accounts-receivable", "/sales-kpi", "/product-profit", "/dashboard", "/transactions"];
  }
  if (path.startsWith("/api/product-profit-purchases")) {
    return ["/product-profit"];
  }
  if (path.startsWith("/api/products")) {
    return ["/products", "/sales", "/stock", "/transactions", "/stock-movements", "/product-profit"];
  }
  if (path.startsWith("/api/warehouses")) {
    return ["/warehouses", "/sales", "/stock", "/stock-movements"];
  }
  if (path.startsWith("/api/vehicles")) {
    return ["/vehicles", "/sales", "/stock", "/stock-movements"];
  }
  if (path.startsWith("/api/warehouse-stocks") || path.startsWith("/api/vehicle-stocks")) {
    return ["/stock", "/stock-remaining", "/dashboard"];
  }
  if (path.startsWith("/api/stock-movements")) {
    return ["/stock-movements"];
  }
  if (path.startsWith("/api/inventory-transactions")) {
    return ["/transactions", "/stock"];
  }
  if (path === "/api/history") {
    return ["/transactions"];
  }
  return null;
}
