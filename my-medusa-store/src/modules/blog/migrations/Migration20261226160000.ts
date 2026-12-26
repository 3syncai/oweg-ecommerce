import { Migration } from "@medusajs/framework/mikro-orm/migrations"

export class Migration20261226160000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`alter table if exists "blog_post" add column if not exists "image_layout" text not null default 'grid';`)
    this.addSql(`alter table if exists "blog_post" add column if not exists "image_size" text not null default 'medium';`)
    this.addSql(`alter table if exists "blog_post" add column if not exists "text_size" text not null default 'medium';`)
  }

  override async down(): Promise<void> {
    this.addSql(`alter table if exists "blog_post" drop column if exists "text_size";`)
    this.addSql(`alter table if exists "blog_post" drop column if exists "image_size";`)
    this.addSql(`alter table if exists "blog_post" drop column if exists "image_layout";`)
  }
}
