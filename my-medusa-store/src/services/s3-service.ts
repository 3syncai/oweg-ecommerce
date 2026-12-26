import {
    S3Client,
    PutObjectCommand,
    DeleteObjectCommand,
    GetObjectCommand,
} from "@aws-sdk/client-s3"
import { randomUUID } from "node:crypto"
import { getSignedUrl } from "@aws-sdk/s3-request-presigner"
import { s3PublicObjectUrl } from "../lib/s3-access"

export class S3Service {
    private s3Client: S3Client
    private bucketName: string

    constructor() {
        const region = process.env.S3_REGION || "us-east-1"

        this.s3Client = new S3Client({
            region,
            credentials: {
                accessKeyId: process.env.S3_ACCESS_KEY_ID || "",
                secretAccessKey: process.env.S3_SECRET_ACCESS_KEY || "",
            },
        })

        this.bucketName = process.env.S3_BUCKET || ""

        if (!this.bucketName) {
            console.warn("⚠️ S3_BUCKET environment variable not set")
        }
    }

    /**
     * Upload brand authorization file to S3
     */
    async uploadBrandAuthorization(
        vendorId: string,
        brandName: string,
        file: Buffer,
        fileName: string,
        mimeType: string
    ): Promise<{ url: string; key: string }> {
        // Sanitize brand name for file path
        const sanitizedBrand = this.sanitizeForPath(brandName)
        const timestamp = Date.now()
        const sanitizedFileName = this.sanitizeForPath(fileName)

        // Construct S3 key
        const key = `vendor-authorizations/${vendorId}/${sanitizedBrand}/${timestamp}-${sanitizedFileName}`

        // Upload to S3
        const command = new PutObjectCommand({
            Bucket: this.bucketName,
            Key: key,
            Body: file,
            ContentType: mimeType,
            // Make file private - use signed URLs for access
            ACL: "private",
            Metadata: {
                vendorId,
                brandName,
                uploadedAt: new Date().toISOString(),
            },
        })

        await this.s3Client.send(command)

        // Generate URL (you can use CloudFront if configured)
        const url = `https://${this.bucketName}.s3.${process.env.S3_REGION || "us-east-1"}.amazonaws.com/${key}`

        return { url, key }
    }

    /**
     * Upload storefront brand logo to S3 (public path for homepage carousel)
     */
    async uploadBrandLogo(
        brandName: string,
        file: Buffer,
        fileName: string,
        mimeType: string
    ): Promise<{ url: string; key: string }> {
        const sanitizedBrand = this.sanitizeForPath(brandName)
        const ext = this.extensionFromMime(mimeType, fileName)
        const key = `Collections/Brands/${sanitizedBrand}/logo.${ext}`

        const command = new PutObjectCommand({
            Bucket: this.bucketName,
            Key: key,
            Body: file,
            ContentType: mimeType,
            CacheControl: "public, max-age=3600",
            Metadata: {
                brandName,
                uploadedAt: new Date().toISOString(),
            },
        })

        await this.s3Client.send(command)

        const url = `${this.buildPublicUrl(key)}?v=${Date.now()}`
        return { url, key }
    }

    /**
     * Delete storefront brand logo from S3
     */
    async deleteBrandLogo(key: string): Promise<void> {
        if (!key) return
        const command = new DeleteObjectCommand({
            Bucket: this.bucketName,
            Key: key,
        })
        await this.s3Client.send(command)
    }

    /**
     * Upload mega menu category banner to S3 (public path for header dropdown)
     */
    async uploadCategoryMegaMenuBanner(
        categoryName: string,
        imageBaseName: string,
        file: Buffer,
        fileName: string,
        mimeType: string
    ): Promise<{ url: string; key: string }> {
        const sanitizedCategory = this.sanitizeForPath(categoryName)
        const ext = this.extensionFromMime(mimeType, fileName)
        const baseName = this.sanitizeForPath(imageBaseName || fileName.replace(/\.[^.]+$/, "") || "banner")
        const key = `headercategorybanner/${sanitizedCategory}/${baseName}.${ext}`

        const command = new PutObjectCommand({
            Bucket: this.bucketName,
            Key: key,
            Body: file,
            ContentType: mimeType,
            CacheControl: "public, max-age=31536000, immutable",
            Metadata: {
                categoryName: sanitizedCategory,
                uploadedAt: new Date().toISOString(),
            },
        })

        await this.s3Client.send(command)

        const url = this.buildPublicUrl(key)
        return { url, key }
    }

    /**
     * Delete mega menu category banner from S3
     */
    async deleteCategoryMegaMenuBanner(key: string): Promise<void> {
        if (!key) return
        const command = new DeleteObjectCommand({
            Bucket: this.bucketName,
            Key: key,
        })
        await this.s3Client.send(command)
    }

    /** Upload a public image for a storefront blog post. */
    async uploadBlogImage(
        file: Buffer,
        fileName: string,
        mimeType: string
    ): Promise<{ url: string; key: string }> {
        const ext = this.extensionFromMime(mimeType, fileName)
        if (!["png", "jpg", "webp"].includes(ext)) {
            throw new Error("Unsupported blog image type")
        }
        const datePath = new Date().toISOString().slice(0, 10).replace(/-/g, "/")
        const key = `blog/${datePath}/${randomUUID()}.${ext}`
        await this.s3Client.send(new PutObjectCommand({
            Bucket: this.bucketName,
            Key: key,
            Body: file,
            ContentType: mimeType,
            CacheControl: "public, max-age=86400",
            Metadata: {
                purpose: "blog-image",
                original_name: this.sanitizeForPath(fileName),
            },
        }))
        return { url: this.buildPublicUrl(key), key }
    }

    async deleteBlogImage(key: string): Promise<void> {
        const cleanKey = String(key || "").replace(/^\/+/, "")
        if (!cleanKey.startsWith("blog/") || cleanKey.includes("..")) return
        await this.s3Client.send(new DeleteObjectCommand({
            Bucket: this.bucketName,
            Key: cleanKey,
        }))
    }

    private extensionFromMime(mimeType: string, fileName: string): string {
        if (mimeType.includes("png")) return "png"
        if (mimeType.includes("webp")) return "webp"
        if (mimeType.includes("jpeg") || mimeType.includes("jpg")) return "jpg"
        if (mimeType.includes("svg")) return "svg"
        const match = fileName.match(/\.([a-z0-9]+)$/i)
        return match?.[1]?.toLowerCase() || "png"
    }

    private buildPublicUrl(key: string): string {
        // Use the upload bucket when S3_FILE_URL still points at a retired bucket.
        return s3PublicObjectUrl(key)
    }

    /**
     * Delete brand authorization file from S3
     */
    async deleteBrandAuthorization(key: string): Promise<void> {
        const command = new DeleteObjectCommand({
            Bucket: this.bucketName,
            Key: key,
        })

        await this.s3Client.send(command)
    }

    /**
     * Get signed URL for accessing a private file
     */
    async getSignedUrl(key: string, expiresIn: number = 3600): Promise<string> {
        const command = new GetObjectCommand({
            Bucket: this.bucketName,
            Key: key,
        })

        return await getSignedUrl(this.s3Client, command, { expiresIn })
    }

    /**
     * Sanitize string for use in file paths
     */
    private sanitizeForPath(str: string): string {
        return str
            .toLowerCase()
            .replace(/[^a-z0-9.-]/g, "-")
            .replace(/-+/g, "-")
            .replace(/^-+|-+$/g, "")
    }
}

export default new S3Service()
