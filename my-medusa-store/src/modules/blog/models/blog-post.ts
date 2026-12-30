import { model } from "@medusajs/framework/utils"

const BlogPost = model.define("blog_post", {
  id: model.id().primaryKey(),
  title: model.text(),
  slug: model.text().unique(),
  content: model.text(),
  published_by: model.text(),
  images: model.json().nullable(),
  image_layout: model.enum(["horizontal", "grid"]).default("grid"),
  image_size: model.enum(["small", "medium", "large"]).default("medium"),
  text_size: model.enum(["small", "medium", "large"]).default("medium"),
  status: model.enum(["published", "unpublished"]).default("published"),
  published_at: model.dateTime().nullable(),
})

export default BlogPost
