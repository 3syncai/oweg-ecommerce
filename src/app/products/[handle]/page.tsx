import { cache } from "react";
import { Metadata } from "next";
import { notFound } from "next/navigation";
import { fetchProductDetail } from "@/lib/medusa";
import { productDetailPath } from "@/lib/seo";
import ProductDetailPageContent from "@/app/productDetail/productDetail";

type PageProps = {
  params: Promise<{
    handle: string;
  }>;
  searchParams: Promise<{
    id?: string;
  }>;
};

const resolveProduct = cache(async (handle: string, id?: string) => {
  let product = await fetchProductDetail(id || handle);
  if (!product && id && id !== handle) {
    product = await fetchProductDetail(handle);
  }
  return product;
});

export async function generateMetadata({
  params,
  searchParams,
}: PageProps): Promise<Metadata> {
  const { handle } = await params;
  const { id } = await searchParams;

  const product = await resolveProduct(handle, id);

  if (!product) {
    return {
      title: "Product Not Found | OWEG",
    };
  }

  return {
    title: `${product.title} | OWEG`,
    description:
      product.subtitle || product.description || `Buy ${product.title} at OWEG`,
    alternates: {
      canonical: productDetailPath(product.handle || product.id),
    },
  };
}

export default async function ProductDetailPage({
  params,
  searchParams,
}: PageProps) {
  const { handle } = await params;
  const { id } = await searchParams;

  const product = await resolveProduct(handle, id);

  if (!product) {
    notFound();
  }

  return <ProductDetailPageContent productId={product.id} initialProduct={product} />;
}
