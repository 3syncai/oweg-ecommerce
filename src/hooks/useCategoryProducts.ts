// Custom hook: Fetch and manage products for a category using TanStack Query

import { useQuery } from "@tanstack/react-query";
import {
  getProductsByCategoryService,
  type CategoryProductQueryParams,
  type CategoryProductsPage,
} from "@/services/medusa";

export function useCategoryProducts(
  categoryId: string | undefined,
  query: CategoryProductQueryParams = {},
  initialData?: CategoryProductsPage
) {
  // A prefetched route can outlive its inventory snapshot. Verify an empty
  // listing before showing the empty state, while retaining populated SSR data.
  const seed = initialData?.products.length ? initialData : undefined;
  return useQuery<CategoryProductsPage, Error>({
    queryKey: ["category-products", categoryId, query],
    queryFn: ({ signal }) => {
      if (!categoryId) throw new Error("Category ID required");
      return getProductsByCategoryService(categoryId, query, signal);
    },
    enabled: !!categoryId,
    initialData: seed,
    placeholderData: seed,
    staleTime: query => query.state.data?.products.length ? 1000 * 60 * 5 : 0,
    refetchOnMount: true,
  });
}
