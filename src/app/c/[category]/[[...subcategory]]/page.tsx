import { Metadata } from "next";
import { notFound } from "next/navigation";
import { CategoryPageClient } from "./CategoryPageClient";
import { findCategoryByTitleOrHandle } from "@/lib/medusa";
import { buildCategoryProductsPage } from "@/lib/category-listing";
import { categorySitemapPath } from "@/lib/sitemap-paths";
import { parseCategoryBrands, parseCategoryPrice } from "@/lib/category-filters";
import { parseProductSort } from "@/lib/product-sort";

type PageProps = {
  params: Promise<{
    category: string;
    subcategory?: string[];
  }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const PRODUCTS_PER_PAGE = 20;

const safeDecode = (value?: string) => {
  if (!value) return value;
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

function firstParam(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { category, subcategory } = await params;
  const decodedCategory = safeDecode(category) || "";
  const handles = [
    decodedCategory,
    ...(subcategory || []).map((part) => safeDecode(part) || part),
  ];
  const canonicalPath = categorySitemapPath(handles);
  const title = handles.reverse().map(handle => handle.replace(/-/g, " ")).join(" - ");

  return {
    title,
    description: `Shop ${title} at OWEG. Best prices and quality products.`,
    alternates: { canonical: canonicalPath },
  };
}

export default async function CategoryPage({ params, searchParams }: PageProps) {
  const { category: categoryParam, subcategory: subcategoryParam } =
    await params;
  const query = await searchParams;
  const decodedCategoryParam = safeDecode(categoryParam) || categoryParam;

  let category = await findCategoryByTitleOrHandle(decodedCategoryParam);

  if (!category) {
    notFound();
  }

  // Saved links can contain the full category chain, including child IDs.
  for (const segment of subcategoryParam ?? []) {
    const handle = safeDecode(segment) || segment;
    category = category.category_children?.find(
      child => child.handle === handle || child.id === handle,
    ) ?? await findCategoryByTitleOrHandle(handle);
    if (!category) notFound();
  }

  const pageRaw = Number(firstParam(query.page) || "1");
  const requestedPage = Number.isSafeInteger(pageRaw) && pageRaw > 0 ? pageRaw : 1;
  const dealsOnly = firstParam(query.deals) === "1";
  const pageOffset = (requestedPage - 1) * PRODUCTS_PER_PAGE;

  const initialProducts = await buildCategoryProductsPage({
    categoryId: category.id,
    includeSubcategories: true,
    limit: PRODUCTS_PER_PAGE,
    offset: pageOffset,
    priceMin: parseCategoryPrice(firstParam(query.price_min)),
    priceMax: parseCategoryPrice(firstParam(query.price_max)),
    sort: parseProductSort(firstParam(query.sort)),
    brands: parseCategoryBrands([query.brand ?? []].flat()),
    dealsOnly,
  }).catch(() => undefined);

  return (
    <CategoryPageClient
      category={category}
      categoryHandle={category.handle || safeDecode(subcategoryParam?.at(-1)) || decodedCategoryParam}
      initialProducts={initialProducts}
    />
  );
}
